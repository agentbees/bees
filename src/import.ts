import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { openStore, toolName } from "./handoff.ts";
import { base, recordPrompt, recordReply } from "./hooks.ts";
import { claudeHome, codexHome, geminiHome } from "./init.ts";
import { captureTranscript, listSessions, readEntries, sessionKey } from "./transcript.ts";

/**
 * `bees import --from <tool> [--latest | --session <id>] [--dry-run]`: bring in sessions that ran before
 * AgentBees hooks were installed. Read-only on each tool's own files; the conversation goes into the archive,
 * and its last prompt and reply into the change log, so the next tool sees where it stopped.
 *
 * Supported: Claude Code, Codex, Gemini CLI. Not yet: Kiro (sessions in a zip or SQLite store that changed
 * between versions), Antigravity CLI (transcript format not documented), Cursor (chats in a SQLite blob graph).
 */

export interface FoundSession {
  tool: string;
  session: string;
  path: string;
  mtime: number;
  bytes: number;
}

export const IMPORTABLE = ["claude-code", "codex", "gemini-cli"] as const;

export const NOT_IMPORTABLE: Record<string, string> = {
  kiro: "Kiro keeps sessions in a version-specific store (a zip in Kiro CLI 3, SQLite before); not readable reliably yet.",
  antigravity: "Antigravity CLI's transcript format is not documented yet.",
  cursor: "Cursor keeps chats in a SQLite blob graph that changes between releases; not readable reliably yet.",
};

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function firstLine(path: string): string {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(Math.min(64 * 1024, statSync(path).size));
    readSync(fd, buf, 0, buf.length, 0);
    return buf.toString("utf8").split("\n")[0] ?? "";
  } finally {
    closeSync(fd);
  }
}

function walk(dir: string, match: (name: string) => boolean, out: string[] = [], depth = 0): string[] {
  if (depth > 5 || !existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, match, out, depth + 1);
    else if (match(entry.name)) out.push(full);
  }
  return out;
}

function info(tool: string, session: string, path: string): FoundSession {
  const st = statSync(path);
  return { tool, session, path, mtime: st.mtimeMs, bytes: st.size };
}

/** Sessions each tool kept for this repo, newest first. */
export function findSessions(root: string, tool: string): FoundSession[] {
  const here = real(root);
  if (tool === "claude-code") {
    // ~/.claude/projects/<the folder path with every non-alphanumeric character replaced by "-">/<session>.jsonl
    const dirs = [...new Set([root, here].map((p) => join(claudeHome(), "projects", p.replace(/[^A-Za-z0-9]/g, "-"))))];
    return dirs.flatMap((d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".jsonl")).map((f) => info(tool, f.slice(0, -6), join(d, f))) : [])).sort((a, b) => b.mtime - a.mtime);
  }
  if (tool === "codex") {
    // ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl; the first line (session_meta) names the folder it ran in.
    return walk(join(codexHome(), "sessions"), (n) => n.startsWith("rollout-") && n.endsWith(".jsonl"))
      .flatMap((path) => {
        try {
          const meta = JSON.parse(firstLine(path)) as { type?: string; payload?: { id?: string; session_id?: string; cwd?: string } };
          if (meta.type !== "session_meta" || !meta.payload?.cwd || real(meta.payload.cwd) !== here) return [];
          return [info(tool, meta.payload.session_id ?? meta.payload.id ?? basename(path, ".jsonl"), path)];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.mtime - a.mtime);
  }
  if (tool === "gemini-cli") {
    // ~/.gemini/tmp/<sha256 of the project folder>/chats/session-*.json(l); newer versions name the folder after
    // the project and keep the path in .project_root.
    const tmp = join(geminiHome(), "tmp");
    if (!existsSync(tmp)) return [];
    const hashes = new Set([root, here].map((p) => createHash("sha256").update(p).digest("hex")));
    const dirs = readdirSync(tmp).filter((d) => {
      if (hashes.has(d)) return true;
      try {
        return real(readFileSync(join(tmp, d, ".project_root"), "utf8").trim()) === here;
      } catch {
        return false;
      }
    });
    return dirs
      .flatMap((d) => walk(join(tmp, d, "chats"), (n) => n.startsWith("session-") && /\.jsonl?$/.test(n)).map((p) => info(tool, basename(p).replace(/\.jsonl?$/, ""), p)))
      .sort((a, b) => b.mtime - a.mtime);
  }
  return [];
}

export interface ImportResult {
  ok: boolean;
  message: string;
}

export function importSessions(root: string, tool: string, opts: { latest?: boolean; session?: string; dryRun?: boolean }): ImportResult {
  if (NOT_IMPORTABLE[tool]) return { ok: false, message: `${toolName(tool)}: ${NOT_IMPORTABLE[tool]}` };
  if (!(IMPORTABLE as readonly string[]).includes(tool)) return { ok: false, message: `Unknown tool "${tool}". Import from: ${IMPORTABLE.join(", ")}.` };
  const found = findSessions(root, tool);
  if (!found.length) return { ok: false, message: `No ${toolName(tool)} sessions found for ${root}.` };
  const chosen = opts.session ? found.filter((s) => s.session.startsWith(opts.session!)) : opts.latest ? found.slice(0, 1) : found;
  if (!chosen.length) return { ok: false, message: `No ${toolName(tool)} session starting with "${opts.session}". Found: ${found.slice(0, 5).map((s) => s.session).join(", ")}` };
  const known = new Map(listSessions(root).map((s) => [s.key, s.entries]));
  const lines: string[] = [];
  if (opts.dryRun) {
    lines.push(`${chosen.length} ${toolName(tool)} session${chosen.length === 1 ? "" : "s"} would be imported (nothing changed):`);
    for (const s of chosen) {
      const had = known.get(sessionKey(tool, s.session));
      lines.push(`- ${s.session} · ${new Date(s.mtime).toISOString().slice(0, 16).replace("T", " ")} · ${Math.round(s.bytes / 1024)} KB${had ? ` · already archived (${had} messages; only new ones are added)` : ""}`);
    }
    return { ok: true, message: lines.join("\n") };
  }
  const { store, state } = openStore(root);
  // Oldest first, so the change log ends with the newest session.
  for (const s of [...chosen].reverse()) {
    const added = captureTranscript(root, tool, s.session, s.path);
    const entries = readEntries(root, sessionKey(tool, s.session));
    const lastUser = [...entries].reverse().find((e) => e.role === "user");
    const lastReply = [...entries].reverse().find((e) => e.role === "assistant");
    if (added > 0) {
      store.append(base(tool, s.session, "audit", `Imported ${toolName(tool)} session ${s.session.slice(0, 12)} (${entries.length} messages)`, state.stageSlug));
      if (lastUser) recordPrompt(root, tool, s.session, lastUser.text);
      if (lastReply) recordReply(root, tool, s.session, lastReply.text);
    }
    lines.push(`- ${s.session}: ${added ? `${added} new messages archived` : "nothing new"}`);
  }
  lines.unshift(`Imported from ${toolName(tool)} (read-only on ${tool === "claude-code" ? "~/.claude" : tool === "codex" ? "~/.codex" : "~/.gemini"}):`);
  lines.push("Read one with `bees transcripts <session>`; the next session in any tool sees the last prompt and reply.");
  return { ok: true, message: lines.join("\n") };
}

