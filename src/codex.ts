import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { repoRoot } from "./aidlc.ts";
import { openStore, rebuildBrief } from "./handoff.ts";
import {
  base,
  fileRef,
  preCompact,
  recordPrompt,
  recordReply,
  recordToolEvent,
  relPath,
  sessionStart,
  sessionStartOutput,
  stop,
  type ToolEvent,
} from "./hooks.ts";
import { machineId, readJson, sha, truncate, writeJsonAtomic } from "./util.ts";
import { beesOn } from "./global.ts";
import { toolNotes } from "./extensions.ts";
import { lastReply, turnText } from "./transcript.ts";
import { recordPlanTool } from "./plan.ts";
import { recordQuestionTool } from "./decisions.ts";
import { baselineFiles, recordCompactSummary, recordShellChanges, recordStopped, recordSummaryText } from "./turnend.ts";

/**
 * Codex CLI adapter. Codex payloads are close to Claude Code's, with these differences
 * (documented by AI-DLC's own Codex harness, aidlc-codex-adapter.ts):
 *   - file edits arrive as tool_name "apply_patch" with the paths inside the patch text
 *     (`*** Add|Update|Delete File: <path>`, `*** Move to: <path>`), no file_path field;
 *   - the plan tool is update_plan, questions go through request_user_input, sub-agents
 *     through spawn_agent;
 *   - one event can be delivered twice, so deliveries are de-duplicated;
 *   - there is no SessionEnd event, so a new session closes the previous Codex session;
 *   - the payload cwd can be a shell call's own folder; Codex starts the hook in the
 *     session's folder, which is the project.
 * AgentBees installs these hooks in ~/.codex/hooks.json (the project .codex/hooks.json
 * belongs to AI-DLC), so they run in every repo: they do nothing where AgentBees is not set up.
 */

export interface CodexHookInput {
  session_id?: string;
  turn_id?: string;
  cwd?: string;
  source?: string;
  trigger?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  agent_id?: string;
  transcript_path?: string | null;
  stop_hook_active?: boolean;
  prompt?: string; // UserPromptSubmit
  last_assistant_message?: string | null; // Stop
  tool_response?: unknown;
}

const TOOL = "codex";
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;
const DEDUPE_MAX = 64;
const SKIP_TOOLS = new Set(["read_file", "list_dir", "grep_files", "view_image", "web_search"]);

export function handleCodexHook(event: string, input: CodexHookInput, raw: string): string | undefined {
  const root = repoRoot(process.cwd());
  if (!beesOn(root)) return undefined; // AgentBees is off in this repo
  const session = truncate(input.session_id || "unknown", 64);
  const duplicate = seenBefore(root, `${event}\n${raw}`);
  switch (event) {
    case "SessionStart": {
      if (!duplicate) {
        closePreviousSession(root, session);
        baselineFiles(root, session);
      }
      return sessionStartOutput(sessionStart(root, TOOL, session, input.source, { record: !duplicate }));
    }
    case "UserPromptSubmit":
      // Codex also fires this inside sub-agents with the agent's brief (agent_id set): only the person's prompts count.
      if (!duplicate && !input.agent_id) recordPrompt(root, TOOL, session, input.prompt);
      return undefined;
    case "PostToolUse": {
      if (duplicate) return undefined;
      if (recordPlanTool(root, TOOL, session, input.tool_name, input.tool_input) || recordQuestionTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_response)) return undefined;
      const toolEvent = codexToolEvent(root, input);
      recordToolEvent(root, TOOL, session, toolEvent);
      // A note from extensions for the agent (AgentBees Pro: someone else is changing the same file). Codex adds
      // hookSpecificOutput.additionalContext to the model's context, as Claude Code does.
      const note = toolEvent?.kind === "file_edit" && toolEvent.files?.length ? toolNotes({ root, session, tool: TOOL, files: toolEvent.files.map((f) => f.path) }) : null;
      return note ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: note } }) : undefined;
    }
    case "PreCompact":
      if (!duplicate) preCompact(root, TOOL, session, input.trigger);
      return undefined;
    case "PostCompact":
      // The summary is in the rollout file's newest "compacted" item.
      if (!duplicate) recordCompactSummary(root, TOOL, session, input.transcript_path);
      return undefined;
    case "Stop":
      if (!duplicate && !input.agent_id) {
        recordReply(root, TOOL, session, input.last_assistant_message ?? lastReply(TOOL, input.transcript_path), turnText(TOOL, input.transcript_path));
        if (!input.stop_hook_active) recordShellChanges(root, TOOL, session);
      }
      return stop(root, input.stop_hook_active);
    default:
      return undefined;
  }
}

/** Normalise one Codex tool call. */
export function codexToolEvent(root: string, input: CodexHookInput): ToolEvent | null {
  const name = input.tool_name ?? "";
  const toolInput = input.tool_input ?? {};
  if (!name || SKIP_TOOLS.has(name) || name.startsWith("mcp__bees__") || name.startsWith("bees_")) return null;
  const agent = typeof input.agent_id === "string" && input.agent_id ? "sub-agent" : undefined;

  if (name === "apply_patch") {
    const patch = String(toolInput.command ?? toolInput.input ?? toolInput.patch ?? "");
    const targets = patchTargets(patch);
    const paths = [...new Set(targets.filter((t) => t.kind !== "Delete").map((t) => t.path))];
    const label = targets.map((t) => `${t.kind === "Update" ? "" : `${t.kind.toLowerCase()} `}${relPath(root, resolve(root, t.path))}`);
    return {
      kind: "file_edit",
      summary: `apply_patch ${label.join(", ") || "(no files)"}`,
      files: paths.map((p) => fileRef(root, resolve(root, p))),
      ...(agent ? { agent } : {}),
    };
  }
  if (name === "Bash" || name === "shell" || name === "exec_command" || name === "local_shell") {
    const command = Array.isArray(toolInput.command) ? (toolInput.command as unknown[]).map(String).join(" ") : String(toolInput.command ?? toolInput.cmd ?? "");
    // A shell call that only applies a patch is already covered by the apply_patch event.
    if (/^\s*(apply_patch|applypatch)\b/.test(command)) return null;
    return { kind: "command", summary: `$ ${command}`, ...(agent ? { agent } : {}) };
  }
  if (name === "update_plan") {
    const plan = Array.isArray(toolInput.plan) ? (toolInput.plan as Array<{ step?: string; status?: string }>) : [];
    const current = plan.find((s) => s.status === "in_progress")?.step;
    return current ? { kind: "audit", summary: `Plan step: ${current}` } : null;
  }
  if (name === "request_user_input") {
    return { kind: "question", summary: "Asked the person a question" };
  }
  if (name === "spawn_agent") {
    const role = String(toolInput.agent_type ?? toolInput.agent ?? toolInput.name ?? "sub-agent");
    const task = String(toolInput.message ?? toolInput.prompt ?? toolInput.description ?? "");
    return { kind: "command", summary: `Sub-agent ${role}: ${task}`, agent: role };
  }
  return { kind: "command", summary: `Tool ${name}`, ...(agent ? { agent } : {}) };
}

/** Paths named in a Codex patch envelope. */
export function patchTargets(patch: string): Array<{ kind: "Add" | "Update" | "Delete" | "Move"; path: string }> {
  const text = patch.replace(/^[ \t]+(?=\*\*\* )/gm, "");
  const out: Array<{ kind: "Add" | "Update" | "Delete" | "Move"; path: string; at: number }> = [];
  for (const m of text.matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$/gm)) {
    out.push({ kind: m[1] as "Add" | "Update" | "Delete", path: m[2]!.trim(), at: m.index ?? 0 });
  }
  for (const m of text.matchAll(/^\*\*\* Move to: (.+)$/gm)) out.push({ kind: "Move", path: m[1]!.trim(), at: m.index ?? 0 });
  return out.sort((a, b) => a.at - b.at).map(({ kind, path }) => ({ kind, path }));
}

/**
 * Codex sends no SessionEnd. When a new Codex session starts on this machine while the
 * lock still names an earlier Codex session from this machine, that session has ended:
 * log its end, release its lock, and make sure a brief exists.
 */
function closePreviousSession(root: string, session: string): void {
  const { store, state } = openStore(root);
  const lock = store.lock();
  if (!lock || lock.tool !== TOOL || lock.session === session || lock.machine !== machineId()) return;
  store.append(base(TOOL, lock.session, "session_end", "Codex session ended (seen when the next one started)", state.stageSlug));
  store.releaseLock(lock.session);
  if (!store.brief()) rebuildBrief(store, state, { tool: TOOL, session: lock.session });
}

/** True when this exact delivery was handled in the last few minutes. Fails open. */
function seenBefore(root: string, key: string): boolean {
  const path = join(root, ".bees", "codex-dedupe.json");
  try {
    const at = Date.now();
    const seen = readJson<Record<string, number>>(path, {});
    const id = sha(key, 24);
    const fresh = Object.entries(seen)
      .filter(([, ts]) => at - ts < DEDUPE_WINDOW_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, DEDUPE_MAX - 1);
    const duplicate = fresh.some(([k]) => k === id);
    writeJsonAtomic(path, Object.fromEntries([[id, duplicate ? (seen[id] ?? at) : at], ...fresh.filter(([k]) => k !== id)]));
    return duplicate;
  } catch {
    return false;
  }
}
