import { spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { openStore, toolName } from "./handoff.ts";
import { base, fileRef } from "./hooks.ts";
import { isSecretFile, mask } from "./mask.ts";
import type { StopReason } from "./store.ts";
import { readJson, sha, writeJsonAtomic } from "./util.ts";

/**
 * Two things checked once per turn, so the handoff misses nothing:
 *   1. files changed by shell commands (sed, code generators, git checkout), which no edit tool reported:
 *      `git status` at the end of each turn is compared with the last turn's;
 *   2. the summary a tool writes when it condenses the chat (Claude Code's compact summary, Codex's
 *      compacted item), kept as a `summary` record.
 */

const MAX_FILES = 200;
const MAX_HASH_BYTES = 2 * 1024 * 1024;

type Snapshot = { seq: number; files: Record<string, string> };

function snapshotPath(dir: string, session: string): string {
  return join(dir, "turn-files", `${sha(session, 16)}.json`);
}

/** Changed and untracked files (repo-relative) with a short content hash; null outside git or on error. */
export function dirtyFiles(root: string): Record<string, string> | null {
  if (!existsSync(join(root, ".git"))) return null;
  const run = spawnSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: root, encoding: "utf8", timeout: 3000 });
  if (run.status !== 0 || typeof run.stdout !== "string") return null;
  const out: Record<string, string> = {};
  const parts = run.stdout.split("\0");
  for (let i = 0; i < parts.length && Object.keys(out).length < MAX_FILES; i++) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (code[0] === "R" || code[0] === "C") i++; // the original name follows a rename or copy
    if (path.startsWith(".bees/") || path.endsWith("/")) continue;
    let hash = "deleted";
    try {
      const full = join(root, path);
      if (existsSync(full)) {
        const size = statSync(full).size;
        hash = size > MAX_HASH_BYTES ? `size:${size}:${statSync(full).mtimeMs}` : sha(readFileSync(full), 12);
      }
    } catch {
      hash = "unreadable";
    }
    out[path] = hash;
  }
  return out;
}

/** Remember the working tree as it is (at session start), so the first turn compares against it. */
export function baselineFiles(root: string, session: string): void {
  try {
    const files = dirtyFiles(root);
    if (!files) return;
    const { store } = openStore(root);
    writeJsonAtomic(snapshotPath(store.dir, session), { seq: store.head().seq, files } satisfies Snapshot);
  } catch {
    /* never break a hook */
  }
}

/**
 * At the end of a turn: record files that changed since the last turn without an edit-tool record (changed by a
 * shell command or another program). Returns the paths recorded.
 */
export function recordShellChanges(root: string, tool: string, session: string): string[] {
  try {
    const files = dirtyFiles(root);
    if (!files) return [];
    const { store, state } = openStore(root);
    const path = snapshotPath(store.dir, session);
    const previous = readJson<Snapshot | null>(path, null);
    writeJsonAtomic(path, { seq: store.head().seq, files } satisfies Snapshot);
    if (!previous) return [];
    const reported = new Set(store.recordsSince(previous.seq).flatMap((r) => (r.kind === "file_edit" ? (r.files ?? []).map((f) => f.path) : [])));
    const changed = Object.keys(files).filter((p) => files[p] !== previous.files[p] && !reported.has(p));
    // Files committed or reverted since: they were dirty before and are clean now.
    const cleaned = Object.keys(previous.files).filter((p) => !(p in files) && !reported.has(p));
    const all = [...changed, ...cleaned];
    if (!all.length) return [];
    const shown = all.slice(0, 8).join(", ") + (all.length > 8 ? ` and ${all.length - 8} more` : "");
    store.append({
      ...base(tool, session, "file_edit", `Changed outside the edit tools (shell or another program): ${shown}`, state.stageSlug),
      files: changed.filter((p) => !isSecretFile(p) && files[p] !== "deleted").map((p) => fileRef(root, join(root, p))),
    });
    return all;
  } catch {
    return [];
  }
}

// ---------- compaction summaries ----------

function tailLines(path: string, bytes = 1024 * 1024): string[] {
  const size = statSync(path).size;
  const start = Math.max(0, size - bytes);
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n").filter((l) => l.trim());
    if (start > 0) lines.shift();
    return lines;
  } finally {
    closeSync(fd);
  }
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === "string" ? c : typeof (c as Record<string, unknown>)?.text === "string" ? String((c as Record<string, unknown>).text) : "")).join("\n");
  return "";
}

/** The newest compaction summary in a tool's transcript, or undefined. Exported for tests. */
export function lastCompactSummary(tool: string, path: string | null | undefined): string | undefined {
  if (!path || !existsSync(path)) return undefined;
  try {
    const lines = tailLines(path);
    for (let i = lines.length - 1; i >= 0; i--) {
      let item: Record<string, unknown>;
      try {
        item = JSON.parse(lines[i]!) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (tool === "claude-code" && item.isCompactSummary === true) {
        const text = contentText((item.message as Record<string, unknown> | undefined)?.content);
        if (text.trim()) return text.trim();
      }
      if (tool === "codex" && item.type === "compacted") {
        const p = (item.payload ?? {}) as Record<string, unknown>;
        const text = typeof p.message === "string" ? p.message : contentText(p.replacement_history ?? p.content);
        if (text.trim()) return text.trim();
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const MAX_SUMMARY = 8_000;

const LIMIT_WORDS: Record<string, string> = {
  rate_limit: "hit its usage limit",
  billing_error: "stopped on a billing error",
  max_output_tokens: "ran out of output tokens",
  MAX_TOKEN_BUDGET_EXCEEDED: "ran out of its token budget",
  authentication_failed: "lost its login",
  server_error: "stopped on a server error",
  ERROR: "stopped on an error",
  error: "stopped on an error",
};

const STOP_REASONS: Record<string, StopReason> = {
  rate_limit: "usage_limit",
  billing_error: "billing",
  authentication_failed: "auth",
  server_error: "server_error",
  max_output_tokens: "out_of_tokens",
  MAX_TOKEN_BUDGET_EXCEEDED: "out_of_tokens",
};

/** A tool's own stop reason, as one of the stable reasons records carry. */
export function stopReason(reason: string): StopReason {
  return STOP_REASONS[reason] ?? "other";
}

/**
 * The turn ended because the tool failed, not because the work was done (Claude Code StopFailure, Antigravity
 * Stop terminationReason, Cursor stop status "error"). The handoff and the Board show where it stopped.
 */
export function recordStopped(root: string, tool: string, session: string, reason: string | undefined, detail?: string): void {
  if (!reason) return;
  const { store, state } = openStore(root);
  const words = LIMIT_WORDS[reason] ?? `stopped (${reason})`;
  const name = toolName(tool);
  const extra = detail ? `: ${detail.replace(/\s+/g, " ").slice(0, 120)}` : "";
  store.append({ ...base(tool, session, "audit", `Stopped: ${name} ${words}${extra}`, state.stageSlug), stop: { reason: stopReason(reason) } });
}

/** Keep the tool's compaction summary as a `summary` record, once per distinct text. */
export function recordCompactSummary(root: string, tool: string, session: string, transcript: string | null | undefined): boolean {
  return recordSummaryText(root, tool, session, lastCompactSummary(tool, transcript));
}

/** Keep a summary the tool sent directly (Claude Code PostCompact compact_summary, Kiro PostCompact summary). */
export function recordSummaryText(root: string, tool: string, session: string, summary: string | null | undefined): boolean {
  const text = (summary ?? "").trim();
  if (!text) return false;
  const { store, state } = openStore(root);
  let masked = mask(text);
  if (masked.length > MAX_SUMMARY) masked = `${masked.slice(0, MAX_SUMMARY)}\n… (summary shortened)`;
  if (store.records().some((r) => r.kind === "summary" && r.text === masked)) return false;
  store.append({ ...base(tool, session, "summary", "Summary written when the chat history was condensed", state.stageSlug), text: masked });
  return true;
}
