import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildContext, type ContextReport, loadConfig, openStore, toolName } from "./handoff.ts";
import { agyHooksInstalled, claudeHome, codexHooksInstalled, cursorHooksInstalled, findOnPath, geminiHooksInstalled, kiroHooksInstalled, projectHasBeesHooks, userHasBeesHooks } from "./init.ts";
import { maskedCount } from "./mask.ts";
import { secretFilesSkipped } from "./stats.ts";

/**
 * `bees handoff <tool> --dry-run`: exactly what the next tool receives, and what was left out.
 * `bees handoff <tool> --open`: start that tool with the handoff loaded, using only its documented command line.
 */

export function previewHandoff(root: string, target: string): string {
  const { store, state } = openStore(root);
  const budget = loadConfig(root).contextBudgetChars;
  const report: ContextReport = {};
  const text = buildContext(store, state, { tool: target, session: "preview", budget, report });
  const lines = [
    `What ${toolName(target)} would receive at session start (${text.length.toLocaleString("en-US")} characters, budget ${Number.isFinite(budget) ? budget.toLocaleString("en-US") : "none"}):`,
    "",
    text,
    "",
    "--- report ---",
    `changes since the brief: ${report.changes ?? 0}, shown: ${report.shown ?? 0}`,
    `shortened to one line: ${report.shortened ?? 0} older prompts, replies or decisions`,
    `left out (oldest first): ${report.dropped ?? 0} changes${report.dropped ? " (bees context --full shows everything)" : ""}`,
    `brief trimmed: ${report.briefTrimmed ? "yes" : "no"}; plan included: ${report.plan ? "yes" : "no (no plan recorded)"}`,
    `values masked in this text: ${maskedCount(text)} (secrets are masked before anything is written)`,
    `secret files kept out of file lists: ${secretFilesSkipped(store)}`,
    `hooks for ${toolName(target)} here: ${hooksReady(root, target) ? "installed (the handoff loads by itself)" : "not found (bees handoff --open passes the handoff as the first message)"}`,
  ];
  return lines.join("\n");
}

/** True when AgentBees hooks for `target` will fire in this repo, so the tool loads the handoff by itself. */
export function hooksReady(root: string, target: string): boolean {
  try {
    switch (target) {
      case "claude-code":
        return projectHasBeesHooks(root) || userHasBeesHooks() || existsSync(join(claudeHome(), "plugins", "installed_plugins.json")) && readFileSync(join(claudeHome(), "plugins", "installed_plugins.json"), "utf8").includes("agentbees");
      case "codex":
        return codexHooksInstalled().includes("SessionStart");
      case "gemini-cli":
        return geminiHooksInstalled().includes("SessionStart");
      case "antigravity":
        return agyHooksInstalled().includes("SessionStart");
      case "cursor":
        return cursorHooksInstalled().includes("sessionStart");
      case "kiro":
        return kiroHooksInstalled(root).length > 0;
      default:
        return false;
    }
  } catch {
    return false;
  }
}

const SHORT_MESSAGE =
  "Continue the work from the AgentBees handoff loaded at the start of this session: pick up at the plan's current step " +
  "(or the brief's next step), and check the last prompt and reply before changing anything.";

/** The documented command that starts each tool with a first message. Exported for tests. */
export function openCommand(target: string, message: string): { cmd: string; args: string[]; note?: string } | null {
  switch (target) {
    case "claude-code":
      return { cmd: "claude", args: [message] };
    case "codex":
      return { cmd: "codex", args: [message] };
    case "gemini-cli":
      return { cmd: "gemini", args: ["-i", message] };
    case "antigravity":
      return { cmd: "agy", args: ["-i", message] };
    case "kiro":
      return { cmd: "kiro-cli", args: ["chat", message] };
    case "cursor":
      return { cmd: "cursor-agent", args: [message], note: "Cursor's agent CLI is no longer documented; if it is missing, open Cursor and paste the message." };
    default:
      return null;
  }
}

export interface OpenResult {
  ok: boolean;
  message: string;
  status?: number;
}

/**
 * The first message for a tool opened with the handoff: a short "continue" when its hooks load the handoff by
 * themselves, else the handoff itself followed by that line.
 */
export function openMessage(root: string, target: string): string {
  if (hooksReady(root, target)) return SHORT_MESSAGE;
  const { store, state } = openStore(root);
  return `${buildContext(store, state, { tool: target, session: "open", budget: loadConfig(root).contextBudgetChars })}\n\n${SHORT_MESSAGE.replace(" loaded at the start of this session", " above")}`;
}

/** The binary to run for a tool's documented command, or null when it isn't on PATH. */
export function toolBinary(target: string, cmd: string): string | null {
  return findOnPath(cmd) ?? (target === "cursor" ? findOnPath("agent") : null);
}

/** Start the target tool here with the handoff loaded. Waits until the person closes it. */
export function openInTool(root: string, target: string, opts: { print?: boolean } = {}): OpenResult {
  const message = openMessage(root, target);
  const command = openCommand(target, message);
  if (!command) return { ok: false, message: `Unknown tool "${target}".` };
  const binary = toolBinary(target, command.cmd);
  if (opts.print || !binary) {
    const shown = [command.cmd, ...command.args.map((a) => (a.length > 120 ? `"${a.slice(0, 117)}…"` : JSON.stringify(a)))].join(" ");
    return {
      ok: !!binary || !!opts.print,
      message: `${binary ? "" : `${command.cmd} was not found on PATH. `}Run in this repo: ${shown}${command.note ? `\n${command.note}` : ""}`,
    };
  }
  const run = spawnSync(binary, command.args, { cwd: root, stdio: "inherit" });
  return { ok: run.status === 0, status: run.status ?? 1, message: run.error ? `Could not start ${command.cmd}: ${run.error.message}` : "" };
}
