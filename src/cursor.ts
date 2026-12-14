import { existsSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./aidlc.ts";
import { fileRef, preCompact, recordPrompt, recordToolEvent, relPath, sessionEnd, sessionStart, stop, type ToolEvent } from "./hooks.ts";
import { truncate } from "./util.ts";
import { beesOn } from "./global.ts";
import { toolNotes } from "./extensions.ts";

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
}

const TOOL = "cursor";
const SKIP_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "ListDir", "SemanticSearch", "WebSearch", "WebFetch", "TodoWrite", "ReadLints"]);
const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "StrReplace", "Delete"]);

export function handleCursorHook(event: string, input: CursorHookInput): string | undefined {
  const root = repoRoot(input.workspace_roots?.[0] || input.cwd || process.cwd());
  if (!beesOn(root)) return undefined;
  const session = truncate(input.conversation_id || input.session_id || "unknown", 64);
  switch (event) {
    case "sessionStart":
      return JSON.stringify({ additional_context: sessionStart(root, TOOL, session, input.source, { record: true }) });
    case "beforeSubmitPrompt":
      recordPrompt(root, TOOL, session, input.prompt ?? input.user_message);
      return JSON.stringify({ continue: true });
    case "postToolUse": {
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
    case "preCompact":
      preCompact(root, TOOL, session);
      return undefined;
    case "stop": {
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
