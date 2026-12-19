import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./aidlc.ts";
import { openStore, rebuildBrief } from "./handoff.ts";
import { base, editNote, fileRef, recordPrompt, recordReply, recordToolEvent, relPath, sessionStart, stop, type ToolEvent } from "./hooks.ts";
import { ensureDir, machineId, sha, truncate } from "./util.ts";
import { beesOn } from "./global.ts";
import { lastReply, turnText } from "./transcript.ts";
import { recordPlanTool } from "./plan.ts";
import { recordQuestionTool } from "./decisions.ts";
import { baselineFiles, recordShellChanges, recordStopped } from "./turnend.ts";

/**
 * Antigravity CLI (`agy`) adapter, from https://antigravity.google/docs/hooks/.
 * Differences from Gemini CLI and Claude Code that matter here:
 *   - events: SessionStart, PreToolUse, PostToolUse, PreInvocation, PostInvocation, Stop;
 *     there is no SessionEnd and no compression event;
 *   - payload fields are camelCase: conversationId, workspacePaths, cwd (the agent's working
 *     folder), hookEventName, continuationActive (Stop); tool calls arrive as
 *     toolCall {id, name, args} with PascalCase args (Path, CommandLine) and an `error` string;
 *   - tools: write_file, edit_file (Path), run_command (CommandLine), read_file, call_mcp_tool;
 *   - output: SessionStart adds context with {"injectSteps":[{"systemMessage":{"systemMessage"}}]};
 *     Stop keeps the agent going with {"decision":"continue","reason"}; PostToolUse returns {} or
 *     {"overwriteResult"} (replaces the tool output the agent sees; it can't add a separate message).
 * Hooks install in ~/.gemini/config/hooks.json under the "agentbees" key, so they run in every
 * repo and do nothing where AgentBees is not set up.
 */

export interface AgyHookInput {
  conversationId?: string;
  workspacePaths?: string[];
  cwd?: string;
  hookEventName?: string;
  continuationActive?: boolean;
  lastUserInput?: string;
  toolCall?: { id?: string; name?: string; args?: Record<string, unknown> };
  error?: string;
  result?: string; // PostToolUse: the tool output the agent will see
  transcriptPath?: string; // Stop: the conversation so far
  terminationReason?: string; // Stop: ERROR | MAX_TOKEN_BUDGET_EXCEEDED | USER_CANCELED | NO_TOOL_CALL | …
}

const TOOL = "antigravity";
const SKIP_TOOLS = new Set(["read_file", "list_dir", "list_directory", "find_by_name", "grep_search", "view_file", "search_web", "read_url_content"]);

export function handleAgyHook(event: string, input: AgyHookInput): string | undefined {
  const root = repoRoot(input.workspacePaths?.[0] || input.cwd);
  if (!beesOn(root)) return event === "PostToolUse" ? "{}" : undefined;
  const session = truncate(input.conversationId || "unknown", 64);
  notePrompt(root, session, input.lastUserInput);
  switch (event) {
    case "SessionStart": {
      closePreviousSession(root, session);
      baselineFiles(root, session);
      const text = sessionStart(root, TOOL, session, "startup", { record: true });
      return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
    }
    case "PostToolUse": {
      if (recordPlanTool(root, TOOL, session, input.toolCall?.name, input.toolCall?.args, input.result) || recordQuestionTool(root, TOOL, session, input.toolCall?.name, input.toolCall?.args, input.result)) return "{}";
      const toolEvent = agyToolEvent(root, input);
      recordToolEvent(root, TOOL, session, toolEvent);
      // agy's PostToolUse can't inject a message, only replace the tool output (overwriteResult): keep the output
      // and append the note, so the agent reads both.
      const note = editNote(root, TOOL, session, toolEvent);
      return note ? JSON.stringify({ overwriteResult: input.result ? `${input.result}\n\n${note}` : note }) : "{}";
    }
    case "Stop":
      if (!input.continuationActive) {
        recordReply(root, TOOL, session, lastReply(TOOL, input.transcriptPath), turnText(TOOL, input.transcriptPath));
        recordShellChanges(root, TOOL, session);
        if (input.terminationReason === "ERROR" || input.terminationReason === "MAX_TOKEN_BUDGET_EXCEEDED") recordStopped(root, TOOL, session, input.terminationReason, input.error);
      }
      return stop(root, input.continuationActive, "continue");
    default:
      return undefined;
  }
}

export function agyToolEvent(root: string, input: AgyHookInput): ToolEvent | null {
  const name = input.toolCall?.name ?? "";
  const args = input.toolCall?.args ?? {};
  if (!name || SKIP_TOOLS.has(name) || name.startsWith("mcp_bees_")) return null;
  if (name === "call_mcp_tool" && String(args.ServerName ?? "") === "bees") return null;
  const failed = input.error ? " (failed)" : "";
  if (name === "write_file" || name === "edit_file") {
    const path = String(args.Path ?? args.path ?? "");
    return {
      kind: "file_edit",
      summary: `${name} ${path ? relPath(root, path) : "(unknown file)"}${failed}`,
      files: path && !failed ? [fileRef(root, path)] : [],
    };
  }
  if (name === "run_command") {
    return { kind: "command", summary: `$ ${String(args.CommandLine ?? args.command ?? "")}${failed}` };
  }
  if (name === "call_mcp_tool") {
    return { kind: "command", summary: `MCP ${String(args.ServerName ?? "?")}/${String(args.ToolName ?? "?")}${failed}` };
  }
  return { kind: "command", summary: `Tool ${name}${failed}` };
}

/** agy sends no session end: a new agy conversation on this machine closes the previous one. */
function closePreviousSession(root: string, session: string): void {
  const { store, state } = openStore(root);
  const lock = store.lock();
  if (!lock || lock.tool !== TOOL || lock.session === session || lock.machine !== machineId()) return;
  store.append(base(TOOL, lock.session, "session_end", "Antigravity session ended (seen when the next one started)", state.stageSlug));
  store.releaseLock(lock.session);
  if (!store.brief()) rebuildBrief(store, state, { tool: TOOL, session: lock.session });
}

/** agy sends the latest user input with every event: record it once per new input. */
function notePrompt(root: string, session: string, input: string | undefined): void {
  const words = (input ?? "").trim();
  if (!words) return;
  const dir = join(root, ".bees", "agy-last-prompt");
  const marker = join(dir, sha(session, 16));
  const digest = sha(words, 24);
  try {
    if (existsSync(marker) && readFileSync(marker, "utf8") === digest) return;
    ensureDir(dir);
    writeFileSync(marker, digest);
  } catch {
    return;
  }
  recordPrompt(root, TOOL, session, words);
}
