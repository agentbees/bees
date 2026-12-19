import { repoRoot } from "./aidlc.ts";
import {
  fileRef,
  preCompact,
  recordPrompt,
  recordReply,
  recordToolEvent,
  relPath,
  sessionEnd,
  sessionStart,
  sessionStartOutput,
  stop,
  type ToolEvent,
} from "./hooks.ts";
import { truncate } from "./util.ts";
import { toolNotes } from "./extensions.ts";
import { lastClaudeReply, turnText } from "./transcript.ts";
import { recordPlanTool } from "./plan.ts";
import { recordQuestionTool } from "./decisions.ts";
import { baselineFiles, recordCompactSummary, recordShellChanges, recordStopped, recordSummaryText } from "./turnend.ts";

/** Fields Claude Code passes to command hooks on stdin (only the ones AgentBees reads). */
export interface ClaudeHookInput {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  source?: string; // SessionStart: startup | resume | clear | compact
  trigger?: string; // PreCompact: manual | auto
  reason?: string; // SessionEnd
  stop_hook_active?: boolean;
  prompt?: string; // UserPromptSubmit
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  transcript_path?: string;
  last_assistant_message?: string; // Stop, in newer Claude Code versions
  compact_summary?: string; // PostCompact
  error?: string; // StopFailure: rate_limit | billing_error | server_error | max_output_tokens | …
  error_details?: string;
}

/** What the hook process should print to stdout (nothing when undefined). */
export type HookOutput = string | undefined;

const TOOL = "claude-code";

/** Read-only tools: logging them would bury the real changes. */
const SKIP_TOOLS = new Set([
  "Read",
  "Glob",
  "Grep",
  "LS",
  "NotebookRead",
  "TodoWrite",
  "WebFetch",
  "WebSearch",
  "BashOutput",
  "ExitPlanMode",
  "ListMcpResourcesTool",
  "ReadMcpResourceTool",
  "ToolSearch",
  "TaskList",
  "TaskGet",
]);
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

export function handleClaudeHook(event: string, input: ClaudeHookInput): HookOutput {
  const root = repoRoot(input.cwd);
  const session = truncate(input.session_id || "unknown", 64);
  switch (event) {
    case "SessionStart":
      baselineFiles(root, session);
      if (input.source === "compact") recordCompactSummary(root, TOOL, session, input.transcript_path);
      return sessionStartOutput(sessionStart(root, TOOL, session, input.source, { record: true }));
    case "UserPromptSubmit":
      recordPrompt(root, TOOL, session, input.prompt);
      return undefined;
    case "PostToolUse": {
      if (recordPlanTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_response) || recordQuestionTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_response)) return undefined;
      const event = claudeToolEvent(root, input);
      recordToolEvent(root, TOOL, session, event);
      // A note from extensions for the agent (AgentBees Pro: someone else is changing the same file).
      const warning = event?.kind === "file_edit" && event.files?.length ? toolNotes({ root, session, tool: TOOL, files: event.files.map((f) => f.path) }) : null;
      return warning ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: warning } }) : undefined;
    }
    case "PreCompact":
      preCompact(root, TOOL, session, input.trigger);
      return undefined;
    case "Stop":
      recordReply(root, TOOL, session, input.last_assistant_message ?? (input.transcript_path ? lastClaudeReply(input.transcript_path) : undefined), turnText(TOOL, input.transcript_path));
      if (!input.stop_hook_active) recordShellChanges(root, TOOL, session);
      return stop(root, input.stop_hook_active);
    case "PostCompact":
      recordSummaryText(root, TOOL, session, input.compact_summary);
      return undefined;
    case "StopFailure":
      // The turn ended on an API error (usage limit, billing, server): the handoff is already on disk.
      recordShellChanges(root, TOOL, session);
      recordStopped(root, TOOL, session, input.error ?? "error", input.error_details);
      return undefined;
    case "SessionEnd":
      sessionEnd(root, TOOL, session, input.reason ?? "exit");
      return undefined;
    default:
      return undefined;
  }
}

export function claudeToolEvent(root: string, input: ClaudeHookInput): ToolEvent | null {
  const name = input.tool_name ?? "";
  if (!name || SKIP_TOOLS.has(name) || name.startsWith("mcp__bees__")) return null;
  const toolInput = input.tool_input ?? {};
  if (EDIT_TOOLS.has(name)) {
    const path = String(toolInput.file_path ?? toolInput.notebook_path ?? "");
    return {
      kind: "file_edit",
      summary: `${name} ${path ? relPath(root, path) : "(unknown file)"}`,
      files: path ? [fileRef(root, path)] : [],
    };
  }
  if (name === "Bash") {
    const description = toolInput.description ? ` (${String(toolInput.description)})` : "";
    return { kind: "command", summary: `$ ${String(toolInput.command ?? "")}${description}` };
  }
  if (name === "Task" || name === "Agent") {
    const agent = String(toolInput.subagent_type ?? "sub-agent");
    return { kind: "command", summary: `Sub-agent ${agent}: ${String(toolInput.description ?? "")}`, agent };
  }
  return { kind: "command", summary: `Tool ${name}` };
}
