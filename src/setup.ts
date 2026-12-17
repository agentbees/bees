// `bees init` for a person at a terminal: ask before looking for coding tools, then ask
// before changing any file, and set up the ones that need it.
// Running it again leaves tools that are already set up exactly as they are and adds only the new ones. Every tool
// shares the repository's one .bees folder, so a tool added later starts with the handoff already saved there.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { openStore } from "./handoff.ts";
import {
  agyHome,
  agyHooksInstalled,
  AGY_EVENTS,
  claudeHome,
  CLAUDE_EVENTS,
  claudeHooksInstalled,
  CODEX_EVENTS,
  codexHome,
  codexHooksInstalled,
  CURSOR_EVENTS,
  cursorHome,
  cursorHooksInstalled,
  detectTools,
  enableRepo,
  GEMINI_EVENTS,
  geminiHome,
  geminiHooksInstalled,
  type GlobalTool,
  initRepo,
  installClaudeUser,
  KIRO_TRIGGERS,
  kiroHome,
  kiroHooksInstalled,
  launchFor,
  pluginMarkerPath,
  userHasBeesHooks,
} from "./init.ts";
import { readJson } from "./util.ts";

export const TOOL_LABELS: Record<GlobalTool, string> = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini CLI",
  agy: "Antigravity",
  cursor: "Cursor",
  kiro: "Kiro",
};
const ALL_TOOLS = Object.keys(TOOL_LABELS) as GlobalTool[];

/** Names people type for --only, including the ids `bees handoff` uses. */
const ALIASES: Record<string, GlobalTool> = { "claude-code": "claude", "gemini-cli": "gemini", antigravity: "agy" };

/** The tools named in --only, or the names that aren't tools. */
export function parseTools(value: string): { tools: GlobalTool[]; unknown: string[] } {
  const names = value.split(",").map((n) => n.trim().toLowerCase()).filter(Boolean);
  const tools: GlobalTool[] = [];
  const unknown: string[] = [];
  for (const name of names) {
    const tool = ALIASES[name] ?? (ALL_TOOLS.includes(name as GlobalTool) ? (name as GlobalTool) : undefined);
    if (!tool) unknown.push(name);
    else if (!tools.includes(tool)) tools.push(tool);
  }
  return { tools, unknown };
}

/**
 * Coding tools used in this repository or by this user. A project's own folder counts too (.kiro, .cursor, ...).
 * Antigravity has no project folder that is only its own, so it is found at user level.
 */
export function toolsFor(root: string): GlobalTool[] {
  const user = detectTools();
  const folders: Partial<Record<GlobalTool, string>> = { claude: ".claude", codex: ".codex", gemini: ".gemini", cursor: ".cursor", kiro: ".kiro" };
  return ALL_TOOLS.filter((tool) => user[tool] || (folders[tool] !== undefined && existsSync(join(root, folders[tool]!))));
}

/** Every hook command in a settings file that runs bees for this tool, whatever the file's layout. */
function beesCommands(path: string, tool: GlobalTool): string[] {
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      if (value.includes(` hook ${tool} `)) found.push(value);
    } else if (value && typeof value === "object") {
      for (const child of Object.values(value)) walk(child);
    }
  };
  walk(readJson<unknown>(path, {}));
  return found;
}

/** False when a hook command names a file that is gone (bees was moved, or an old Node version was removed). */
export function commandWorks(command: string): boolean {
  const launch = command.slice(0, command.lastIndexOf(" hook "));
  const words = [...launch.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(["\\$`])/g, "$1") : m[2]!));
  return words.every((word) => !isAbsolute(word) || existsSync(word));
}

/** True when this tool already has working AgentBees hooks for this repository: bees init then leaves it alone. */
export function toolReady(root: string, tool: GlobalTool): boolean {
  const ready = (installed: number, wanted: number, ...files: string[]) =>
    installed >= wanted && files.every((file) => beesCommands(file, tool).every(commandWorks));
  switch (tool) {
    case "claude":
      if (userHasBeesHooks()) return beesCommands(join(claudeHome(), "settings.json"), tool).every(commandWorks);
      if (readJson<{ lastSeen?: string } | null>(pluginMarkerPath(root), null)?.lastSeen) return true;
      return ready(claudeHooksInstalled(root).length, CLAUDE_EVENTS.length, join(root, ".claude", "settings.local.json"), join(root, ".claude", "settings.json"));
    case "codex":
      return ready(codexHooksInstalled().length, CODEX_EVENTS.length, join(codexHome(), "hooks.json"));
    case "gemini":
      return ready(geminiHooksInstalled().length, GEMINI_EVENTS.length, join(geminiHome(), "settings.json"));
    case "agy":
      return ready(agyHooksInstalled().length, AGY_EVENTS.length, join(agyHome(), "hooks.json"));
    case "cursor":
      return ready(cursorHooksInstalled().length, CURSOR_EVENTS.length, join(cursorHome(), "hooks.json"));
    case "kiro":
      return ready(kiroHooksInstalled(root).length, KIRO_TRIGGERS.length, join(root, ".kiro", "hooks", "agentbees.json"));
  }
}

function tilde(path: string): string {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/** The files setting up this tool changes, shown before asking. */
export function filesFor(root: string, tool: GlobalTool, mcp: boolean): string {
  switch (tool) {
    case "claude":
      if (userHasBeesHooks()) return tilde(join(claudeHome(), "settings.json"));
      return `.claude/settings.local.json${mcp ? ", .mcp.json" : ""} (this repo)`;
    case "codex":
      return `${tilde(join(codexHome(), "hooks.json"))}, config.toml (your user)`;
    case "gemini":
      return `${tilde(join(geminiHome(), "settings.json"))} (your user)`;
    case "agy":
      return `${tilde(join(agyHome(), "hooks.json"))}, mcp_config.json (your user)`;
    case "cursor":
      return `${tilde(join(cursorHome(), "hooks.json"))}, mcp.json (your user)`;
    case "kiro":
      return `.kiro/hooks/agentbees.json (this repo), ${tilde(join(kiroHome(), "settings", "mcp.json"))} (your user)`;
  }
}

export interface SetupOptions {
  /** Only these tools, found or not. */
  only?: GlobalTool[];
  claude: boolean;
  mcp: boolean;
  /** Set up without asking (--yes, or tools named with --only). */
  yes: boolean;
  /** Asks the person; returns false for no. */
  ask: (question: string) => Promise<boolean>;
}

export interface SetupResult {
  lines: string[];
  /** The person said no to looking or to the changes: nothing was changed. */
  declined: boolean;
  added: GlobalTool[];
  kept: GlobalTool[];
}

const list = (tools: GlobalTool[]) => tools.map((t) => TOOL_LABELS[t]).join(", ");

/** What a tool added to a repository that is already in use starts with. */
function contextLines(root: string, added: GlobalTool[], hadHistory: boolean): string[] {
  const lines: string[] = [];
  if (hadHistory) lines.push(`${list(added)} will start with the handoff already saved in this repo: the brief, changes, prompts and decisions from your other tools`);
  // Said, not looked up: finding a tool's earlier sessions would mean reading its session files, unasked.
  const ids: Partial<Record<GlobalTool, string>> = { claude: "claude-code", codex: "codex", gemini: "gemini-cli" };
  for (const tool of added) {
    if (ids[tool]) lines.push(`used ${TOOL_LABELS[tool]} in this repo before? Add its last session to the handoff: bees import --from ${ids[tool]} --latest`);
  }
  return lines;
}

const LOOK = `bees will look for your coding tools in this repo and your user folder.
It only checks whether their folders and commands exist and reads their hook settings. Nothing leaves this computer.
Look for coding tools? [Y/n] `;

/** Ask, find, ask, set up. Nothing is looked at before the first yes, and nothing is written before the second. */
export async function setupRepo(root: string, opts: SetupOptions): Promise<SetupResult> {
  if (!opts.yes && !(await opts.ask(LOOK))) return { lines: [], declined: true, added: [], kept: [] };
  const tools = (opts.only ?? toolsFor(root)).filter((t) => t !== "claude" || opts.claude);
  const kept = tools.filter((t) => toolReady(root, t));
  const added = tools.filter((t) => !kept.includes(t));

  if (added.length && !opts.yes) {
    const width = Math.max(...tools.map((t) => TOOL_LABELS[t].length));
    const rows = tools.map((t) => `  ${TOOL_LABELS[t].padEnd(width)}  ${kept.includes(t) ? "already set up, stays as it is" : filesFor(root, t, opts.mcp)}`);
    const found = `\nFound ${tools.length} coding tool${tools.length === 1 ? "" : "s"}:\n${rows.join("\n")}\n\n`;
    const note = "AgentBees adds its hooks and MCP server to these files and keeps everything else in them. The hooks do nothing in repos where AgentBees is off.\n";
    if (!(await opts.ask(`${found}${note}Set up ${list(added)}? [Y/n] `))) return { lines: [], declined: true, added: [], kept };
  }

  const store = existsSync(join(root, ".bees", "config.json")) ? openStore(root).store : null;
  const hadHistory = !!store && (store.head().seq > 0 || store.brief() !== null);
  const lines: string[] = [];
  if (kept.length) lines.push(`already set up, left as they are: ${list(kept)}`);
  if (added.length) {
    const has = (tool: GlobalTool) => added.includes(tool);
    // User-level Claude Code hooks that stopped working are repaired where they are, not doubled in this repo.
    if (has("claude") && userHasBeesHooks()) lines.push(...installClaudeUser(launchFor(), { mcp: opts.mcp }));
    lines.push(
      ...initRepo(root, {
        claude: has("claude"),
        mcp: has("claude") && opts.mcp,
        codex: has("codex"),
        gemini: has("gemini"),
        agy: has("agy"),
        cursor: has("cursor"),
        kiro: has("kiro"),
      }).lines,
      ...contextLines(root, added, hadHistory),
    );
  } else {
    lines.push(...enableRepo(root));
    if (!tools.length) lines.push("no coding tool found here or for your user: install one, then run bees init again");
  }
  return { lines, declined: false, added, kept };
}
