import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { repoRoot } from "./aidlc.ts";
import { loadConfig, openStore, rebuildBrief } from "./handoff.ts";
import { base, editNote, fileRef, holdNote, recordPrompt, recordReply, recordToolEvent, relPath, sessionStart, takeNotes, type ToolEvent } from "./hooks.ts";
import { ensureDir, machineId, sha, truncate } from "./util.ts";
import { recordPlanTool } from "./plan.ts";
import { recordQuestionTool } from "./decisions.ts";
import { baselineFiles, recordShellChanges, recordSummaryText } from "./turnend.ts";

/**
 * Kiro adapter: Kiro IDE 1.x and Kiro CLI on its v3 engine (both run `.kiro/hooks/*.json`
 * files in the v2 hook schema). Facts from AI-DLC's measured Kiro harness
 * (docs/reference/kiro-ide-hook-payload.md, harness/kiro-ide/):
 *   - payload: JSON on stdin, snake_case {session_id, hook_event_name, cwd, tool_name, tool_input, tool_response};
 *   - Kiro passes a hook's stdout to the agent only for SessionStart and UserPromptSubmit (plain text,
 *     exit 0); PostToolUse and Stop output never reaches the agent (so edit-time notes wait for the next prompt), and Stop cannot block a turn in the IDE;
 *   - Kiro IDE 1.1.14 runs no SessionStart when a chat starts, so the first UserPromptSubmit of an unseen
 *     session starts it;
 *   - PostToolUse write/shell inputs can be empty: the written path is in the result prose
 *     ("Created the <PATH> file.", "Replaced text in <PATH>", "Appended the text to the <PATH> file."),
 *     workspace-relative; the shell command may not be recoverable;
 *   - tools: fs_write, create_file, write, str_replace, fs_append, edit_file, apply_patch, delete_file;
 *     execute_bash, execute_pwsh, shell; subagent_<agent>, invoke_sub_agent, orchestrate_subagent;
 *   - there is no SessionEnd: the next session on this machine closes the previous one.
 */

export interface KiroHookInput {
  session_id?: string;
  hook_event_name?: string;
  cwd?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  last_assistant_message?: string; // Stop
  summary?: string; // PostCompact (Kiro CLI 3.1+)
}

const TOOL = "kiro";
const WRITES = new Set(["fs_write", "create_file", "write", "str_replace", "fs_append", "edit_file", "apply_patch", "delete_file"]);
const SHELLS = new Set(["execute_bash", "execute_pwsh", "shell"]);
const DELEGATES = new Set(["invoke_sub_agent", "orchestrate_subagent"]);
const READS = new Set([
  "read",
  "fs_read",
  "read_file",
  "read_files",
  "read_code",
  "list_directory",
  "file_search",
  "glob",
  "grep_search",
  "grep",
  "web_fetch",
  "web_search",
  "disclose_context",
  "tool_load",
  "thinking",
  "todo_list",
  "report_progress",
  "subagent_response",
]);

/** Matcher for the PostToolUse registration: everything but reads, so Kiro IDE shows no hook card for reads. */
export const KIRO_POST_TOOL_MATCHER = `^(?!(?:${[...READS].join("|")})$)`;

export function handleKiroHook(event: string, input: KiroHookInput): string | undefined {
  const root = repoRoot(input.cwd || process.cwd());
  if (!existsSync(join(root, ".bees", "config.json"))) return undefined;
  const session = truncate(input.session_id || process.env.KIRO_SESSION_ID || "unknown", 64);
  switch (event) {
    case "SessionStart":
      // Kiro IDE can fire SessionStart and the first UserPromptSubmit together (seen live on Kiro IDE):
      // whichever claims the session first injects the handoff, the other stays quiet.
      return claimSession(root, session) ? start(root, session, "startup") : undefined;
    case "UserPromptSubmit": {
      // Kiro IDE may skip SessionStart: the first prompt of a session we have not seen starts it.
      if (claimSession(root, session)) {
        const context = start(root, session, "first prompt");
        recordPrompt(root, TOOL, session, input.prompt);
        return withNotes(root, session, context);
      }
      recordPrompt(root, TOOL, session, input.prompt);
      return withNotes(root, session, briefNudge(root));
    }
    case "PostToolUse": {
      if (recordPlanTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_response) || recordQuestionTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_response)) return undefined;
      const toolEvent = kiroToolEvent(root, input);
      recordToolEvent(root, TOOL, session, toolEvent);
      // Kiro never shows PostToolUse output to the agent: keep the note for the next prompt, whose output it does show.
      holdNote(root, TOOL, session, editNote(root, TOOL, session, toolEvent));
      return undefined;
    }
    case "Stop": {
      // Kiro IDE sends the reply; Kiro CLI v3 doesn't, but has already saved it in its session file.
      const cli = input.last_assistant_message ? undefined : kiroCliTurn(input.session_id);
      recordReply(root, TOOL, session, input.last_assistant_message ?? cli?.reply, cli?.turn);
      recordShellChanges(root, TOOL, session);
      // Kiro IDE ignores Stop output; keep a brief on disk so nothing is lost if the chat is closed.
      const { store, state } = openStore(root);
      if (!store.brief() && store.head().seq >= 5) rebuildBrief(store, state, { tool: TOOL, session });
      return undefined;
    }
    case "PostCompact":
      // Kiro CLI 3.1+: the summary of the condensed chat.
      recordSummaryText(root, TOOL, session, input.summary);
      return undefined;
    default:
      return undefined;
  }
}

/** Notes held since the last prompt (overlap warnings from AgentBees Pro), added to what this prompt's hook says. */
function withNotes(root: string, session: string, text: string | undefined): string | undefined {
  const notes = takeNotes(root, TOOL, session);
  if (!notes) return text;
  return text ? `${text}\n\n${notes}` : notes;
}

function start(root: string, session: string, source: string): string {
  closePreviousSession(root, session);
  baselineFiles(root, session);
  return sessionStart(root, TOOL, session, source, { record: true });
}

/** On a later prompt, ask the agent (in plain text, which Kiro delivers) to save the brief when it is due. */
function briefNudge(root: string): string | undefined {
  const config = loadConfig(root);
  if (config.stopBriefThreshold <= 0) return undefined;
  const { store } = openStore(root);
  const brief = store.brief();
  const unbriefed = store
    .records(brief?.meta.covers_seq ?? 0)
    .filter((r) => r.kind !== "session_start" && r.kind !== "session_end").length;
  const due = brief ? unbriefed >= config.stopBriefThreshold : unbriefed >= Math.min(5, config.stopBriefThreshold);
  if (!due) return undefined;
  return (
    `[AgentBees] ${unbriefed} changes are not in the handoff brief yet. During this turn, call the ` +
    "bees_save_handoff tool with short sections: where, decisions, rejected, questions, next."
  );
}

export function kiroToolEvent(root: string, input: KiroHookInput): ToolEvent | null {
  const name = input.tool_name ?? "";
  if (!name || READS.has(name) || name.startsWith("bees_") || name.includes("mcp_bees")) return null;
  const toolInput = input.tool_input ?? {};
  const response = typeof input.tool_response === "string" ? input.tool_response : JSON.stringify(input.tool_response ?? "");

  if (WRITES.has(name)) {
    const path = String(toolInput.path ?? toolInput.file_path ?? toolInput.targetFile ?? "") || pathFromProse(response);
    const absolute = path ? (isAbsolute(path) ? path : resolve(root, path)) : "";
    const failed = !path && /error|failed|denied|could not/i.test(response) ? " (failed)" : "";
    return {
      kind: "file_edit",
      summary: `${name} ${absolute ? relPath(root, absolute) : "(path not reported by Kiro)"}${failed}`,
      files: absolute && name !== "delete_file" ? [fileRef(root, absolute)] : [],
    };
  }
  if (SHELLS.has(name)) {
    const command = String(toolInput.command ?? "");
    const exit = response.match(/Exit Code:\s*(-?\d+)/)?.[1];
    const status = exit && exit !== "0" ? ` (exit ${exit})` : "";
    return { kind: "command", summary: command ? `$ ${command}${status}` : `Shell command (not reported by Kiro)${status}` };
  }
  if (name.startsWith("subagent_") || DELEGATES.has(name)) {
    const agent = name.startsWith("subagent_") ? name.slice("subagent_".length) : String(toolInput.agent ?? toolInput.agent_name ?? "sub-agent");
    const task = String(toolInput.prompt ?? toolInput.message ?? toolInput.explanation ?? "");
    return { kind: "command", summary: `Sub-agent ${agent}${task ? `: ${task}` : ""}`, agent };
  }
  return { kind: "command", summary: `Tool ${name}` };
}

/** The written path from Kiro's result text, when the tool input was empty. */
export function pathFromProse(text: string): string {
  const match =
    text.match(/Created the (.+?) file\./) ||
    text.match(/Appended the text to the (.+?) file\./) ||
    text.match(/Replaced text in (\S+)/);
  return match?.[1]?.trim().replace(/[.,;:]$/, "") ?? "";
}

function closePreviousSession(root: string, session: string): void {
  const { store, state } = openStore(root);
  const lock = store.lock();
  if (!lock || lock.tool !== TOOL || lock.session === session || lock.machine !== machineId()) return;
  store.append(base(TOOL, lock.session, "session_end", "Kiro session ended (seen when the next one started)", state.stageSlug));
  store.releaseLock(lock.session);
  if (!store.brief()) rebuildBrief(store, state, { tool: TOOL, session: lock.session });
}

function markerPath(root: string, session: string): string {
  return join(root, ".bees", "kiro-sessions", sha(session, 16));
}

/** Atomically claim a session (exclusive create): true for the first hook to see it, false after. */
function claimSession(root: string, session: string): boolean {
  ensureDir(join(root, ".bees", "kiro-sessions"));
  try {
    writeFileSync(markerPath(root, session), "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Kiro CLI v3 keeps each conversation in ~/.kiro/sessions/<workspace>/<session id>/messages.jsonl, one
 * {payload: {type, content, operationType}} per line (seen live in kiro-cli 2.35 on the v3 engine). The agent's
 * words are type "assistant" with operationType "Say" (its thinking is "Reasoning"); the person's are type "user".
 * The final reply is written before the Stop hook runs. Returns the last reply and everything said this turn.
 */
export function kiroCliTurn(sessionId: string | undefined, home = process.env.BEES_KIRO_HOME || join(homedir(), ".kiro")): { reply?: string; turn?: string } | undefined {
  if (!sessionId || !/^[\w-]{1,128}$/.test(sessionId)) return undefined;
  try {
    const sessions = join(home, "sessions");
    if (!existsSync(sessions)) return undefined;
    const dir = readdirSync(sessions).map((w) => join(sessions, w, sessionId, "messages.jsonl")).find((f) => existsSync(f));
    if (!dir) return undefined;
    const said: string[] = [];
    let afterTool = false;
    let reply: string[] = [];
    for (const line of readFileSync(dir, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let payload: Record<string, unknown> | undefined;
      try {
        payload = (JSON.parse(line) as { payload?: Record<string, unknown> }).payload;
      } catch {
        continue;
      }
      if (!payload) continue;
      if (payload.type === "user") {
        said.length = 0;
        reply = [];
        afterTool = false;
      } else if (payload.type === "tool_call") {
        afterTool = true;
      } else if (payload.type === "assistant" && payload.operationType === "Say" && typeof payload.content === "string" && payload.content.trim()) {
        said.push(payload.content.trim());
        if (afterTool) reply = [];
        afterTool = false;
        reply.push(payload.content.trim());
      }
    }
    return said.length ? { reply: reply.join("\n\n"), turn: said.join("\n\n") } : undefined;
  } catch {
    return undefined;
  }
}
