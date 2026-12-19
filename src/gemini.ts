import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./aidlc.ts";
import { buildContext, loadConfig, openStore } from "./handoff.ts";
import {
  editNote,
  fileRef,
  preCompact,
  recordPrompt,
  recordReply,
  recordToolEvent,
  relPath,
  sessionEnd,
  sessionStart,
  stop,
  type ToolEvent,
} from "./hooks.ts";
import { ensureDir, sha, truncate } from "./util.ts";
import { beesOn } from "./global.ts";
import { lastReply, turnText } from "./transcript.ts";
import { recordPlanTool } from "./plan.ts";
import { recordQuestionTool } from "./decisions.ts";
import { baselineFiles, recordShellChanges } from "./turnend.ts";

/**
 * Gemini CLI adapter (hooks from v0.26.0). Differences from Claude Code that matter here:
 *   - events: SessionStart, AfterTool, PreCompress, AfterAgent (end of turn), SessionEnd, BeforeAgent;
 *   - tools: write_file and replace (file_path), run_shell_command (command), write_todos, ask_user;
 *     MCP tools appear as mcp_<server>_<tool>;
 *   - stdout must be JSON only; AfterAgent retries with {"decision":"deny","reason"};
 *   - SessionStart has no "compact" source, so after PreCompress the handoff is injected again
 *     with the next prompt (BeforeAgent additionalContext).
 * AgentBees installs these hooks in ~/.gemini/settings.json, so they run in every repo and do
 * nothing where AgentBees is not set up.
 */

export interface GeminiHookInput {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  source?: string; // SessionStart: startup | resume | clear
  reason?: string; // SessionEnd
  trigger?: string; // PreCompress: auto | manual
  stop_hook_active?: boolean; // AfterAgent
  prompt?: string; // BeforeAgent
  prompt_response?: string; // AfterAgent: the agent's final answer for the turn
  transcript_path?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: { error?: unknown } & Record<string, unknown>;
}

const TOOL = "gemini-cli";
const SKIP_TOOLS = new Set([
  "read_file",
  "read_many_files",
  "list_directory",
  "glob",
  "grep_search",
  "search_file_content",
  "google_web_search",
  "web_fetch",
  "list_mcp_resources",
  "read_mcp_resource",
  "activate_skill",
  "enter_plan_mode",
  "exit_plan_mode",
]);

export function handleGeminiHook(event: string, input: GeminiHookInput): string | undefined {
  const root = repoRoot(input.cwd);
  if (!beesOn(root)) return undefined; // AgentBees is off in this repo
  const session = truncate(input.session_id || process.env.GEMINI_SESSION_ID || "unknown", 64);
  switch (event) {
    case "SessionStart":
      clearReinject(root, session);
      baselineFiles(root, session);
      return additionalContext("SessionStart", sessionStart(root, TOOL, session, input.source, { record: true }));
    case "BeforeAgent": {
      recordPrompt(root, TOOL, session, input.prompt);
      if (!takeReinject(root, session)) return undefined;
      const { store, state } = openStore(root);
      const ctx = buildContext(store, state, { tool: TOOL, session, budget: loadConfig(root).contextBudgetChars });
      return additionalContext("BeforeAgent", `The chat history was condensed. ${ctx}`);
    }
    case "AfterTool": {
      if (recordPlanTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_response) || recordQuestionTool(root, TOOL, session, input.tool_name, input.tool_input, input.tool_response)) return undefined;
      const toolEvent = geminiToolEvent(root, input);
      recordToolEvent(root, TOOL, session, toolEvent);
      // Gemini CLI appends AfterTool additionalContext to the tool result the agent sees.
      const note = editNote(root, TOOL, session, toolEvent);
      return note ? additionalContext("AfterTool", note) : undefined;
    }
    case "PreCompress":
      preCompact(root, TOOL, session, input.trigger);
      markReinject(root, session);
      return undefined;
    case "AfterAgent":
      recordReply(root, TOOL, session, input.prompt_response ?? lastReply(TOOL, input.transcript_path), turnText(TOOL, input.transcript_path));
      if (!input.stop_hook_active) recordShellChanges(root, TOOL, session);
      return stop(root, input.stop_hook_active, "deny");
    case "SessionEnd":
      sessionEnd(root, TOOL, session, input.reason ?? "exit");
      clearReinject(root, session);
      return undefined;
    default:
      return undefined;
  }
}

export function geminiToolEvent(root: string, input: GeminiHookInput): ToolEvent | null {
  const name = input.tool_name ?? "";
  if (!name || SKIP_TOOLS.has(name) || name.startsWith("mcp_bees_")) return null;
  const toolInput = input.tool_input ?? {};
  const failed = input.tool_response?.error ? " (failed)" : "";
  if (name === "write_file" || name === "replace") {
    const path = String(toolInput.file_path ?? "");
    return {
      kind: "file_edit",
      summary: `${name} ${path ? relPath(root, path) : "(unknown file)"}${failed}`,
      files: path && !failed ? [fileRef(root, path)] : [],
    };
  }
  if (name === "run_shell_command") {
    const description = toolInput.description ? ` (${String(toolInput.description)})` : "";
    return { kind: "command", summary: `$ ${String(toolInput.command ?? "")}${description}${failed}` };
  }
  if (name === "write_todos") {
    const todos = Array.isArray(toolInput.todos) ? (toolInput.todos as Array<{ description?: string; status?: string }>) : [];
    const current = todos.find((t) => t.status === "in_progress")?.description;
    return current ? { kind: "audit", summary: `Plan step: ${current}` } : null;
  }
  if (name === "ask_user") return { kind: "question", summary: "Asked the person a question" };
  return { kind: "command", summary: `Tool ${name}${failed}` };
}

function additionalContext(hookEventName: string, text: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: text } });
}

// --- re-inject after PreCompress: one marker file per session ---

function markerPath(root: string, session: string): string {
  return join(root, ".bees", "gemini-reinject", sha(session, 16));
}

function markReinject(root: string, session: string): void {
  ensureDir(join(root, ".bees", "gemini-reinject"));
  writeFileSync(markerPath(root, session), "");
}

function takeReinject(root: string, session: string): boolean {
  const path = markerPath(root, session);
  if (!existsSync(path)) return false;
  clearReinject(root, session);
  return true;
}

function clearReinject(root: string, session: string): void {
  try {
    unlinkSync(markerPath(root, session));
  } catch {
    /* no marker */
  }
}
