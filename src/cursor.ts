import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./aidlc.ts";
import { fileRef, preCompact, recordPrompt, recordReply, recordToolEvent, relPath, sessionEnd, sessionStart, stop, type ToolEvent } from "./hooks.ts";
import { truncate } from "./util.ts";
import { beesOn } from "./global.ts";
import { toolNotes } from "./extensions.ts";
import { lastReply, turnText } from "./transcript.ts";
import { recordPlanTool } from "./plan.ts";
import { recordQuestionTool } from "./decisions.ts";
import { baselineFiles, recordShellChanges, recordStopped } from "./turnend.ts";

/**
 * Cursor adapter (Cursor IDE and the `agent` CLI share hooks.json). Facts from AI-DLC's measured
 * Cursor harness (harness/cursor/hooks/aidlc-cursor-adapter.ts, cursor-agent 2026.07.23):
 *   - events are camelCase: sessionStart, sessionEnd, beforeSubmitPrompt, preToolUse, postToolUse,
 *     postToolUseFailure, preCompact, stop; there is a real sessionEnd and no duplicate delivery;
 *   - payload: conversation_id (the chat), cwd, workspace_roots, tool_name, tool_input, reason, source;
 *   - tools: Shell (tool_input.command), Read, Write, Edit (file_path), StrReplace (path), Task;
 *   - output: sessionStart and postToolUse add context with {"additional_context"}; stop cannot block, it can only
 *     send {"followup_message"} (a follow-up prompt), so bees asks for the brief once (loop_limit 1).
 * AgentBees installs these hooks in ~/.cursor/hooks.json (the project file is AI-DLC's merge target and
 * must not carry this machine's path), so they do nothing in repos without AgentBees.
 */

export interface CursorHookInput {
  hook_event_name?: string;
  conversation_id?: string;
  session_id?: string;
  cwd?: string;
  workspace_roots?: string[];
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  reason?: string;
  source?: string;
  prompt?: string; // beforeSubmitPrompt
  user_message?: string;
  tool_output?: unknown;
  status?: string; // stop: completed | aborted | error
  text?: string; // afterAgentResponse: the agent's reply
  transcript_path?: string | null;
}

const TOOL = "cursor";

const FROM_CLAUDE: Record<string, string> = {
  SessionStart: "sessionStart",
  UserPromptSubmit: "beforeSubmitPrompt",
  PostToolUse: "postToolUse",
  PostToolUseFailure: "postToolUseFailure",
  PreCompact: "preCompact",
  Stop: "stop",
  SessionEnd: "sessionEnd",
};
const CURSOR_HOOK_EVENTS = new Set(Object.values(FROM_CLAUDE).concat("afterAgentResponse"));

/**
 * Cursor also runs Claude Code plugin hooks (Settings → Agents → Third-Party Imports), and hands them its own
 * payload, with cursor_version (seen live in cursor-agent 2026.12.15). Without this, a Cursor session was logged
 * twice: once as Cursor and once as Claude Code.
 */
export function isCursorPayload(input: Record<string, unknown>): boolean {
  return typeof input.cursor_version === "string" && input.cursor_version.length > 0;
}

/** The Cursor event for a Claude Code hook that Cursor ran; undefined when Cursor has no such event. */
export function cursorEventFor(claudeEvent: string, input: Record<string, unknown>): string | undefined {
  const named = typeof input.hook_event_name === "string" ? input.hook_event_name : "";
  if (CURSOR_HOOK_EVENTS.has(named)) return named;
  return FROM_CLAUDE[claudeEvent];
}
const SKIP_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "ListDir", "SemanticSearch", "WebSearch", "WebFetch", "TodoWrite", "ReadLints"]);
const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "StrReplace", "Delete"]);

export function handleCursorHook(event: string, input: CursorHookInput): string | undefined {
  const root = repoRoot(input.workspace_roots?.[0] || input.cwd || process.cwd());
  if (!beesOn(root)) return undefined;
  const session = truncate(input.conversation_id || input.session_id || "unknown", 64);
  switch (event) {
    case "sessionStart":
      baselineFiles(root, session);
      return JSON.stringify({ additional_context: sessionStart(root, TOOL, session, input.source, { record: true }) });
    case "beforeSubmitPrompt":
      recordPrompt(root, TOOL, session, input.prompt ?? input.user_message);
      return JSON.stringify({ continue: true });
    case "postToolUse": {
      if (recordPlanTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_output) || recordQuestionTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_output)) return undefined;
      const toolEvent = cursorToolEvent(root, input);
      recordToolEvent(root, TOOL, session, toolEvent);
      // A note from extensions for the agent (AgentBees Pro: someone else is changing the same file). Cursor injects
      // {"additional_context"} from postToolUse into the conversation after the tool result.
      const note = toolEvent?.kind === "file_edit" && toolEvent.files?.length ? toolNotes({ root, session, tool: TOOL, files: toolEvent.files.map((f) => f.path) }) : null;
      return note ? JSON.stringify({ additional_context: note }) : undefined;
    }
    case "postToolUseFailure": {
      const event = cursorToolEvent(root, input);
      recordToolEvent(root, TOOL, session, event ? { ...event, summary: `${event.summary} (failed)`, files: [] } : null);
      return undefined;
    }
    case "afterAgentResponse":
      recordReply(root, TOOL, session, input.text);
      return undefined;
    case "preCompact":
      preCompact(root, TOOL, session);
      return undefined;
    case "stop": {
      // Cursor sends no hook for its to-do tool: replay this turn's to-do calls from the transcript.
      for (const args of cursorTodoCalls(input.transcript_path)) recordPlanTool(root, TOOL, session, "TodoWrite", args);
      // afterAgentResponse normally carries the reply; the transcript is the fallback (an identical reply is skipped).
      recordReply(root, TOOL, session, lastReply(TOOL, input.transcript_path), turnText(TOOL, input.transcript_path));
      recordShellChanges(root, TOOL, session);
      if (input.status === "error") recordStopped(root, TOOL, session, "error");
      const answer = stop(root, false);
      return answer ? JSON.stringify({ followup_message: JSON.parse(answer).reason }) : undefined;
    }
    case "sessionEnd":
      sessionEnd(root, TOOL, session, input.reason ?? "exit");
      return undefined;
    default:
      return undefined;
  }
}

export function cursorToolEvent(root: string, input: CursorHookInput): ToolEvent | null {
  const name = input.tool_name ?? "";
  if (!name || SKIP_TOOLS.has(name) || /bees/i.test(name)) return null;
  const toolInput = input.tool_input ?? {};
  if (EDIT_TOOLS.has(name)) {
    const path = String(toolInput.file_path ?? toolInput.path ?? toolInput.target_file ?? "");
    return {
      kind: "file_edit",
      summary: `${name} ${path ? relPath(root, path) : "(unknown file)"}`,
      files: path && name !== "Delete" ? [fileRef(root, path)] : [],
    };
  }
  if (name === "Shell" || name === "Bash") {
    return { kind: "command", summary: `$ ${String(toolInput.command ?? "")}` };
  }
  if (name === "Task") {
    const agent = String(toolInput.subagent_type ?? toolInput.agent ?? "sub-agent");
    return { kind: "command", summary: `Sub-agent ${agent}: ${String(toolInput.description ?? toolInput.prompt ?? "")}`, agent };
  }
  return { kind: "command", summary: `Tool ${name}` };
}

/**
 * This turn's to-do list calls, oldest first, from Cursor's transcript (agent-transcripts/<id>/<id>.jsonl). Cursor runs
 * TodoWrite through CallDynamicTool {namespace: "cursor", toolName: "TodoWrite", arguments} and fires no postToolUse
 * for it (seen live in cursor-agent 2026.12.15). Exported for tests.
 */
export function cursorTodoCalls(path: string | null | undefined): Record<string, unknown>[] {
  if (!path) return [];
  try {
    if (!existsSync(path) || statSync(path).size > 32 * 1024 * 1024) return [];
    let calls: Record<string, unknown>[] = [];
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let item: { role?: string; message?: { content?: unknown } };
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }
      if (item.role === "user") {
        calls = []; // a new turn
        continue;
      }
      const content = item.message?.content;
      if (item.role !== "assistant" || !Array.isArray(content)) continue;
      for (const part of content as Array<Record<string, unknown>>) {
        if (part?.type !== "tool_use") continue;
        const input = (part.input ?? {}) as Record<string, unknown>;
        const name = String(part.name ?? "");
        const dynamic = name === "CallDynamicTool" && /^todo_?write$/i.test(String(input.toolName ?? ""));
        const args = dynamic ? input.arguments : /^todo_?write$/i.test(name) ? input : undefined;
        if (args && typeof args === "object") calls.push(args as Record<string, unknown>);
      }
    }
    return calls;
  } catch {
    return [];
  }
}
