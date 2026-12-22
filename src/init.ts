import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, isAbsolute, join, relative, resolve, sep } from "node:path";
import { findIntent, installedHarnesses } from "./aidlc.ts";
import { KIRO_POST_TOOL_MATCHER } from "./kiro.ts";
import { DEFAULT_CONFIG } from "./handoff.ts";
import { Store } from "./store.ts";
import { ensureDir, readJson, writeJsonAtomic } from "./util.ts";
import { readHooksSeen } from "./live.ts";

export interface Launch {
  command: string;
  args: string[];
  shell: string;
  /** Set when bees runs from this project's node_modules: user-wide configs would point into one project. */
  projectLocal?: boolean;
}

/** The real path of the `bees` found on PATH, if any. */
function beesOnPath(): string | null {
  try {
    const found = execFileSync(process.platform === "win32" ? "where" : "which", ["bees"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split(/\r?\n/)[0]
      ?.trim();
    return found ? realpathSync(found) : null;
  } catch {
    return null;
  }
}

/**
 * How hooks and MCP should launch bees, as portably as possible:
 * - a global install that `bees` on PATH resolves to: plain `bees` (no Node or nvm paths written anywhere);
 * - an install in this project's node_modules, for files inside the project (pass `root`): the script's path
 *   relative to the project, `$CLAUDE_PROJECT_DIR` in hook commands, so it works for any teammate after
 *   `npm install`;
 * - otherwise (a source checkout, a compiled binary): absolute paths.
 */
export function launchFor(root?: string): Launch {
  const launch = beesLaunch();
  const script = launch.args[0];
  if (!script) return launch;
  if (beesOnPath() === script) return { command: "bees", args: [], shell: "bees" };
  let projectRoot = "";
  try {
    projectRoot = root ? realpathSync(root) : "";
  } catch {
    projectRoot = "";
  }
  const modules = join(projectRoot || process.cwd(), "node_modules") + sep;
  if (!script.startsWith(modules)) return launch;
  if (!root) return { ...launch, projectLocal: true };
  const rel = relative(projectRoot, script).split(sep).join("/");
  return { command: "node", args: [rel], shell: `node "$CLAUDE_PROJECT_DIR/${rel}"`, projectLocal: true };
}

/** How hooks and MCP should launch this same bees build (absolute paths). */
export function beesLaunch(): { command: string; args: string[]; shell: string } {
  const quote = (s: string) => (/[\s"'$]/.test(s) ? `"${s.replace(/(["\\$`])/g, "\\$1")}"` : s);
  // A compiled bees binary runs itself. Under node or bun (an npm install, or the source), run the real
  // script: npm's global "bees" is a link without an extension, so follow it to dist/bees.js.
  // A wrapper that starts bees (the pip package's `bees` command) names itself here, so hooks call the
  // stable wrapper rather than a binary path that changes when Python is upgraded.
  const wrapper = process.env.BEES_LAUNCHER?.trim();
  if (wrapper && isAbsolute(wrapper)) return { command: wrapper, args: [], shell: quote(wrapper) };
  const runtime = basename(process.execPath).toLowerCase().replace(/\.exe$/, "");
  const arg = process.argv[1] ?? "";
  if ((runtime === "node" || runtime === "bun") && arg) {
    let script = arg;
    try {
      script = realpathSync(arg);
    } catch {
      script = arg;
    }
    return { command: process.execPath, args: [script], shell: `${quote(process.execPath)} ${quote(script)}` };
  }
  const binary = stableBinaryPath(process.execPath);
  return { command: binary, args: [], shell: quote(binary) };
}

/**
 * A compiled binary installed by Scoop runs from scoop\apps\bees\<version>\, which `scoop update` deletes. Scoop
 * keeps a "current" link to the installed version beside it: hooks call that, so they survive updates.
 */
export function stableBinaryPath(path: string): string {
  const m = /^(.*[\\/]scoop[\\/]apps[\\/][^\\/]+[\\/])([^\\/]+)([\\/][^\\/]+)$/i.exec(path);
  if (!m || m[2]!.toLowerCase() === "current") return path;
  const current = `${m[1]}current${m[3]}`;
  return existsSync(current) ? current : path;
}

type HookSpec = { event: string; matcher?: string; timeout: number; name?: string };

const HOOK_EVENTS: HookSpec[] = [
  { event: "SessionStart", timeout: 10 },
  { event: "UserPromptSubmit", timeout: 5 },
  { event: "PostToolUse", matcher: "*", timeout: 5 },
  { event: "PreCompact", timeout: 5 },
  { event: "Stop", timeout: 5 },
  { event: "StopFailure", timeout: 5 },
  { event: "PostCompact", timeout: 5 },
  { event: "SessionEnd", timeout: 10 },
];

/** Codex has no SessionEnd; a PostToolUse group without a matcher runs for every tool. Timeouts are seconds. */
const CODEX_HOOK_EVENTS: HookSpec[] = [
  { event: "SessionStart", timeout: 10 },
  { event: "UserPromptSubmit", timeout: 5 },
  { event: "PostToolUse", timeout: 5 },
  { event: "PreCompact", timeout: 5 },
  { event: "PostCompact", timeout: 5 },
  { event: "Stop", timeout: 5 },
];

/** Gemini CLI: timeouts are milliseconds; names show in its /hooks panel. */
const GEMINI_HOOK_EVENTS: HookSpec[] = [
  { event: "SessionStart", timeout: 10000, name: "agentbees-session-start" },
  { event: "BeforeAgent", timeout: 5000, name: "agentbees-before-agent" },
  { event: "AfterTool", matcher: "*", timeout: 5000, name: "agentbees-after-tool" },
  { event: "PreCompress", timeout: 5000, name: "agentbees-pre-compress" },
  { event: "AfterAgent", timeout: 5000, name: "agentbees-after-agent" },
  { event: "SessionEnd", timeout: 10000, name: "agentbees-session-end" },
];

/** The events each tool needs a bees hook for. */
export const CLAUDE_EVENTS = HOOK_EVENTS.map((h) => h.event);
export const CODEX_EVENTS = CODEX_HOOK_EVENTS.map((h) => h.event);
export const GEMINI_EVENTS = GEMINI_HOOK_EVENTS.map((h) => h.event);

export function codexHome(): string {
  return process.env.CODEX_HOME || join(homedir(), ".codex");
}

export function geminiHome(): string {
  return process.env.BEES_GEMINI_HOME || join(homedir(), ".gemini");
}

/** Keep the file as it was before bees first changed it. Later runs leave that copy alone. */
function backupOnce(path: string): void {
  const backup = `${path}.bees-backup`;
  if (existsSync(path) && !existsSync(backup)) copyFileSync(path, backup);
}

/** Parse an existing JSON file; refuse (instead of overwriting) when it is not plain JSON. */
function readJsonFile<T>(path: string): { ok: true; value: T | null } | { ok: false } {
  if (!existsSync(path)) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) as T };
  } catch {
    return { ok: false };
  }
}

const GITIGNORE_BLOCK = [
  "# AgentBees local handoff (the brief latest.md is committed; the change log is not)",
  ".bees/handoffs/*/events.jsonl",
  ".bees/handoffs/*/head.json",
  ".bees/handoffs/*/lock.json",
  ".bees/handoffs/*/archive/events-*.jsonl",
  ".bees/bees.log",
  ".bees/codex-dedupe.json",
  ".bees/gemini-reinject/",
  ".bees/kiro-sessions/",
  ".kiro/hooks/agentbees.json",
  ".bees/agy-last-prompt/",
  ".bees/pending-notes/",
  ".bees/handoffs/*/aidlc-cursor.json",
  ".bees/handoffs/*/remote.jsonl",
  ".bees/handoffs/*/remote-brief.md",
  ".bees/handoffs/*/remote-lock.json",
  ".bees/handoffs/*/sync.json",
  ".bees/sync-spawned",
  ".bees/activity.json",
  ".bees/hooks-seen.json",
  ".bees/brief-draft.json",
  ".bees/open-sessions.json",
  ".bees/overlap-warned.json",
  ".bees/plugin.json",
  ".bees/handoffs/*/spec-tasks.json",
  "# Full conversations from every tool: local only (they can hold anything said in a session)",
  ".bees/transcripts/",
];

/** The project knowledge is committed; when two branches both add facts, git keeps both sides' lines. */
const GITATTRIBUTES_LINE = ".bees/knowledge/entries.jsonl merge=union";

type HookTool = "claude" | "codex" | "gemini" | "cursor";
type HookEntry = { matcher?: string; hooks: Array<{ type: string; command: string; timeout?: number; name?: string }> };
type Settings = { hooks?: Record<string, HookEntry[]>; [key: string]: unknown };

export function isBeesHook(command: string, tool: HookTool = "claude"): boolean {
  return new RegExp(` hook ${tool} [A-Za-z]+( --user| --plugin)?$`).test(command);
}

/** Claude Code's user settings folder (CLAUDE_CONFIG_DIR, else ~/.claude). */
export function claudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

/** True when `bees init --global` put bees hooks in Claude Code's user settings (they run in every project). */
export function userHasBeesHooks(): boolean {
  const settings = readJson<Settings>(join(claudeHome(), "settings.json"), {});
  return Object.values(settings.hooks ?? {})
    .flat()
    .some((entry) => entry.hooks.some((hook) => isBeesHook(hook.command, "claude")));
}

/** Commands of every Claude Code hook in the project's own settings files. */
function projectClaudeHookCommands(root: string): string[] {
  return [".claude/settings.local.json", ".claude/settings.json"]
    .map((file) => readJson<Settings>(join(root, file), {}))
    .flatMap((s) => Object.values(s.hooks ?? {}).flat())
    .flatMap((entry) => entry.hooks.map((hook) => hook.command));
}

/** Events with a bees hook in this project's Claude Code settings. */
export function claudeHooksInstalled(root: string): string[] {
  const commands = projectClaudeHookCommands(root);
  return CLAUDE_EVENTS.filter((event) => commands.some((cmd) => cmd.endsWith(` hook claude ${event}`)));
}

/** True when `bees init` put bees hooks in this project's Claude Code settings (the plugin then stands aside). */
export function projectHasBeesHooks(root: string): boolean {
  return projectClaudeHookCommands(root).some((cmd) => isBeesHook(cmd, "claude"));
}

/** Where plugin hooks note that they ran here, so `bees doctor` can tell the plugin provides the hooks. */
export function pluginMarkerPath(root: string): string {
  return join(root, ".bees", "plugin.json");
}

/** Add AgentBees hooks for one tool, replacing older AgentBees hooks for that tool and keeping everything else. */
function mergeHooks(settings: Settings, launch: string, tool: HookTool, specs: HookSpec[], suffix = ""): Settings {
  const hooks: Record<string, HookEntry[]> = { ...(settings.hooks ?? {}) };
  for (const { event, matcher, timeout, name } of specs) {
    const kept = (hooks[event] ?? [])
      .map((entry) => ({ ...entry, hooks: entry.hooks.filter((hook) => !isBeesHook(hook.command, tool)) }))
      .filter((entry) => entry.hooks.length > 0);
    const ours: HookEntry = {
      ...(matcher ? { matcher } : {}),
      hooks: [{ ...(name ? { name } : {}), type: "command", command: `${launch} hook ${tool} ${event}${suffix}`, timeout }],
    };
    hooks[event] = [...kept, ours];
  }
  return { ...settings, hooks };
}

export function mergeClaudeHooks(settings: Settings, launch: string, suffix = ""): Settings {
  return mergeHooks(settings, launch, "claude", HOOK_EVENTS, suffix);
}

/**
 * Claude Code hooks for this user (~/.claude/settings.json), marked --user: they run in every project, act only
 * where AgentBees is on, and stand aside where a project has its own bees hooks. The MCP server is added with
 * `claude mcp add --scope user` when the claude command is available.
 */
export function installClaudeUser(launch = beesLaunch(), opts: { mcp?: boolean } = {}): string[] {
  const settingsPath = join(claudeHome(), "settings.json");
  const current = readJsonFile<Settings>(settingsPath);
  if (!current.ok) return [`did not change ${settingsPath}: it is not valid JSON. Fix it, then run bees init --global again`];
  ensureDir(claudeHome());
  if (current.value) backupOnce(settingsPath);
  writeJsonAtomic(settingsPath, mergeClaudeHooks(current.value ?? {}, launch.shell, " --user"));
  const lines = [`installed Claude Code hooks for your user in ${settingsPath}; they do nothing in repos where AgentBees is off`];
  if (opts.mcp === false) return lines;
  const args = ["mcp", "add", "--scope", "user", "bees", "--", launch.command, ...launch.args, "mcp", "--tool", "claude-code", "--plugin"];
  const claude = findOnPath("claude");
  if (!claude) {
    lines.push(`to give Claude Code the bees tools everywhere, run: claude ${args.join(" ")}`);
    return lines;
  }
  try {
    execFileSync(claude, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    lines.push("registered the bees MCP server for your user in Claude Code (claude mcp add --scope user)");
  } catch (error) {
    const text = String((error as { stderr?: string }).stderr ?? error);
    lines.push(
      /already exists/i.test(text)
        ? "kept the bees MCP server already registered for your user in Claude Code"
        : `could not register the MCP server; run it yourself: claude ${args.join(" ")}`,
    );
  }
  return lines;
}

/** The first executable called `name` on PATH, or null. */
export function findOnPath(name: string): string | null {
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function mergeCodexHooks(settings: Settings, launch: string): Settings {
  return mergeHooks(settings, launch, "codex", CODEX_HOOK_EVENTS);
}

export function mergeGeminiHooks(settings: Settings, launch: string): Settings {
  return mergeHooks(settings, launch, "gemini", GEMINI_HOOK_EVENTS);
}

/**
 * Install the Gemini CLI hooks and MCP server for this user (~/.gemini/settings.json).
 * User level so no machine-specific path lands in the project's shared .gemini/settings.json;
 * the hooks do nothing in repos without AgentBees.
 */
export function installGemini(launch = beesLaunch()): string[] {
  const home = geminiHome();
  const settingsPath = join(home, "settings.json");
  const current = readJsonFile<Settings>(settingsPath);
  if (!current.ok) {
    return [
      `did not change ${settingsPath}: it is not plain JSON (comments?). Add the hooks from plugins/gemini-cli by hand, or install the AgentBees Gemini extension`,
    ];
  }
  ensureDir(home);
  if (current.value) backupOnce(settingsPath);
  const merged = mergeGeminiHooks(current.value ?? {}, launch.shell) as Settings & { mcpServers?: Record<string, unknown> };
  merged.mcpServers = {
    ...(merged.mcpServers ?? {}),
    bees: { command: launch.command, args: [...launch.args, "mcp", "--tool", "gemini-cli"] },
  };
  writeJsonAtomic(settingsPath, merged);
  return [
    `installed Gemini CLI hooks and the bees MCP server in ${settingsPath}${current.value ? " (backup: settings.json.bees-backup)" : ""}; they do nothing in repos without AgentBees`,
    "in Gemini CLI, type /hooks to check the AgentBees hooks are enabled",
  ];
}

export function agyHome(): string {
  return process.env.BEES_AGY_HOME || join(homedir(), ".gemini", "config");
}

const AGY_HOOK_KEY = "agentbees";
export const AGY_EVENTS = ["SessionStart", "PostToolUse", "Stop"] as const;

/** The "agentbees" entry for ~/.gemini/config/hooks.json (keyed by hook name; timeouts in seconds). */
export function agyHookEntry(launch: string): Record<string, unknown[]> {
  const handler = (event: string, timeout: number) => ({ type: "command", command: `${launch} hook agy ${event}`, timeout });
  return {
    SessionStart: [handler("SessionStart", 10)],
    PostToolUse: [{ matcher: "*", hooks: [handler("PostToolUse", 5)] }],
    Stop: [handler("Stop", 5)],
  };
}

/**
 * Install the Antigravity CLI hooks and MCP server for this user (~/.gemini/config/hooks.json and
 * mcp_config.json). agy does not load hooks from ~/.gemini/antigravity-cli/settings.json.
 */
export function installAgy(launch = beesLaunch()): string[] {
  const home = agyHome();
  const hooksPath = join(home, "hooks.json");
  const mcpPath = join(home, "mcp_config.json");
  const hooks = readJsonFile<Record<string, unknown>>(hooksPath);
  const mcp = readJsonFile<{ mcpServers?: Record<string, unknown> }>(mcpPath);
  if (!hooks.ok || !mcp.ok) {
    return [`did not change ${!hooks.ok ? hooksPath : mcpPath}: it is not valid JSON. Fix it, then run bees init --agy again`];
  }
  ensureDir(home);
  backupOnce(hooksPath);
  backupOnce(mcpPath);
  writeJsonAtomic(hooksPath, { ...(hooks.value ?? {}), [AGY_HOOK_KEY]: agyHookEntry(launch.shell) });
  writeJsonAtomic(mcpPath, {
    ...(mcp.value ?? {}),
    mcpServers: { ...(mcp.value?.mcpServers ?? {}), bees: { command: launch.command, args: [...launch.args, "mcp", "--tool", "antigravity"] } },
  });
  return [
    `installed Antigravity CLI hooks ("${AGY_HOOK_KEY}") in ${hooksPath} and the bees MCP server in ${mcpPath}; they do nothing in repos without AgentBees`,
    "in agy, type /hooks to check the agentbees hook is enabled",
  ];
}

export function agyHooksInstalled(): string[] {
  const entry = readJson<Record<string, unknown>>(join(agyHome(), "hooks.json"), {})[AGY_HOOK_KEY];
  const text = JSON.stringify(entry ?? {});
  return AGY_EVENTS.filter((event) => text.includes(` hook agy ${event}`));
}

export function kiroHome(): string {
  return process.env.BEES_KIRO_HOME || join(homedir(), ".kiro");
}

export const KIRO_TRIGGERS = ["SessionStart", "UserPromptSubmit", "PostToolUse", "Stop"] as const;

/** The project hook file Kiro IDE and Kiro CLI v3 run (v2 hook schema; timeouts in seconds). */
export function kiroHookFile(launch: string): object {
  const hook = (trigger: string, timeout: number, description: string, matcher?: string) => ({
    name: `agentbees-${trigger.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()}`,
    trigger,
    ...(matcher ? { matcher } : {}),
    description,
    action: { type: "command", command: `${launch} hook kiro ${trigger}` },
    timeout,
  });
  return {
    version: "v1",
    hooks: [
      hook("SessionStart", 30, "AgentBees: gives the assistant the handoff (brief + changes since) from the last session or tool."),
      hook("UserPromptSubmit", 30, "AgentBees: starts the handoff on a chat's first prompt; reminds the assistant to save the brief when it is due."),
      hook("PostToolUse", 15, "AgentBees: logs each file change, command and sub-agent to the handoff change log.", KIRO_POST_TOOL_MATCHER),
      hook("Stop", 15, "AgentBees: keeps a brief on disk so the next session can continue."),
    ],
  };
}

/**
 * Install the Kiro hooks for this repo (.kiro/hooks/agentbees.json, beside AI-DLC's own aidlc-*.json
 * files, git-ignored because it holds this machine's path to bees) and the MCP server for this user
 * (~/.kiro/settings/mcp.json).
 */
export function installKiro(root: string, launch = beesLaunch()): string[] {
  const lines: string[] = [];
  installKiroHooks(root, launch);
  lines.push("installed Kiro hooks in .kiro/hooks/agentbees.json (Kiro IDE and Kiro CLI v3: start Kiro CLI with kiro-cli --v3)");
  lines.push("Kiro runs hooks only in a trusted folder: in Kiro IDE trust it (Manage Workspace Trust), reload the window, start a new chat");
  lines.push(...installKiroMcp(launch));
  return lines;
}

/** Only the project's hook file: auto-enable uses it, so a Kiro repo that turns on by itself records Kiro too. */
export function installKiroHooks(root: string, launch = beesLaunch()): void {
  writeJsonAtomic(join(root, ".kiro", "hooks", "agentbees.json"), kiroHookFile(launch.shell));
}

/** The bees MCP server for Kiro, for this user (~/.kiro/settings/mcp.json). Kiro's hooks stay per project. */
export function installKiroMcp(launch = beesLaunch()): string[] {
  const lines: string[] = [];
  const mcpPath = join(kiroHome(), "settings", "mcp.json");
  const mcp = readJsonFile<{ mcpServers?: Record<string, unknown> }>(mcpPath);
  if (!mcp.ok) {
    lines.push(`did not change ${mcpPath}: it is not valid JSON. Add the bees MCP server by hand`);
    return lines;
  }
  if (mcp.value) backupOnce(mcpPath);
  writeJsonAtomic(mcpPath, {
    ...(mcp.value ?? {}),
    mcpServers: { ...(mcp.value?.mcpServers ?? {}), bees: { command: launch.command, args: [...launch.args, "mcp", "--tool", "kiro"] } },
  });
  lines.push(`registered the bees MCP server in ${mcpPath}`);
  return lines;
}

export function kiroHooksInstalled(root: string): string[] {
  const text = existsSync(join(root, ".kiro", "hooks", "agentbees.json")) ? readFileSync(join(root, ".kiro", "hooks", "agentbees.json"), "utf8") : "";
  return KIRO_TRIGGERS.filter((trigger) => text.includes(` hook kiro ${trigger}`));
}

export function cursorHome(): string {
  return process.env.BEES_CURSOR_HOME || join(homedir(), ".cursor");
}

export const CURSOR_EVENTS = ["sessionStart", "beforeSubmitPrompt", "postToolUse", "postToolUseFailure", "afterAgentResponse", "preCompact", "stop", "sessionEnd"] as const;

type CursorHooks = { version?: number; hooks?: Record<string, Array<{ command: string; [key: string]: unknown }>>; [key: string]: unknown };

/** Add AgentBees entries to a Cursor hooks.json object (flat {command} lists per camelCase event). */
export function mergeCursorHooks(file: CursorHooks, launch: string): CursorHooks {
  const hooks = { ...(file.hooks ?? {}) };
  for (const event of CURSOR_EVENTS) {
    const kept = (hooks[event] ?? []).filter((entry) => !isBeesHook(entry.command, "cursor"));
    const ours = { command: `${launch} hook cursor ${event}`, ...(event === "stop" ? { loop_limit: 1 } : {}) };
    hooks[event] = [...kept, ours];
  }
  return { ...file, version: file.version ?? 1, hooks };
}

/** Install the Cursor hooks (~/.cursor/hooks.json) and MCP server (~/.cursor/mcp.json) for this user. */
export function installCursor(launch = beesLaunch()): string[] {
  const home = cursorHome();
  const hooksPath = join(home, "hooks.json");
  const mcpPath = join(home, "mcp.json");
  const hooks = readJsonFile<CursorHooks>(hooksPath);
  const mcp = readJsonFile<{ mcpServers?: Record<string, unknown> }>(mcpPath);
  if (!hooks.ok || !mcp.ok) {
    return [`did not change ${!hooks.ok ? hooksPath : mcpPath}: it is not valid JSON. Fix it, then run bees init --cursor again`];
  }
  ensureDir(home);
  backupOnce(hooksPath);
  backupOnce(mcpPath);
  writeJsonAtomic(hooksPath, mergeCursorHooks(hooks.value ?? {}, launch.shell));
  writeJsonAtomic(mcpPath, {
    ...(mcp.value ?? {}),
    mcpServers: { ...(mcp.value?.mcpServers ?? {}), bees: { command: launch.command, args: [...launch.args, "mcp", "--tool", "cursor"] } },
  });
  return [
    `installed Cursor hooks in ${hooksPath} and the bees MCP server in ${mcpPath}; they do nothing in repos without AgentBees`,
    "restart Cursor (or the agent CLI) so it reads the new hooks",
  ];
}

/** True when Cursor has its own AgentBees hooks for this repo: in the project's .cursor/hooks.json or the user's. */
export function cursorHasBeesHooks(root: string): boolean {
  const project = join(root, ".cursor", "hooks.json");
  if (existsSync(project) && readFileSync(project, "utf8").includes(" hook cursor ")) return true;
  return cursorHooksInstalled().length > 0;
}

export function cursorHooksInstalled(): string[] {
  const text = existsSync(join(cursorHome(), "hooks.json")) ? readFileSync(join(cursorHome(), "hooks.json"), "utf8") : "";
  return CURSOR_EVENTS.filter((event) => text.includes(` hook cursor ${event}"`));
}

export function geminiHooksInstalled(): string[] {
  const settings = readJson<Settings>(join(geminiHome(), "settings.json"), {});
  const commands = Object.values(settings.hooks ?? {})
    .flat()
    .flatMap((entry) => entry.hooks.map((hook) => hook.command));
  return GEMINI_HOOK_EVENTS.map((h) => h.event).filter((event) => commands.some((cmd) => cmd.endsWith(` hook gemini ${event}`)));
}

const tomlString = (value: string) => JSON.stringify(value);

/**
 * Install the Codex hooks and MCP server for this user (~/.codex, or $CODEX_HOME).
 * The project's .codex/hooks.json belongs to AI-DLC and must stay as AI-DLC shipped it.
 */
export function installCodex(launch = beesLaunch()): string[] {
  const lines: string[] = [];
  const home = codexHome();
  ensureDir(home);
  const hooksPath = join(home, "hooks.json");
  const existing = readJsonFile<Settings>(hooksPath);
  if (!existing.ok) return [`did not change ${hooksPath}: it is not valid JSON. Fix it, then run bees init --codex again`];
  backupOnce(hooksPath);
  writeJsonAtomic(hooksPath, mergeCodexHooks(existing.value ?? {}, launch.shell));
  lines.push(`installed Codex hooks in ${hooksPath} (${CODEX_HOOK_EVENTS.map((h) => h.event).join(", ")}); they do nothing in repos without AgentBees`);

  const configPath = join(home, "config.toml");
  const config = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
  if (/^\[mcp_servers\.bees\]/m.test(config)) {
    lines.push(`kept the existing [mcp_servers.bees] entry in ${configPath}`);
  } else {
    if (config) backupOnce(configPath);
    const block = [
      "",
      "# AgentBees local handoff MCP server (added by bees init --codex)",
      "[mcp_servers.bees]",
      `command = ${tomlString(launch.command)}`,
      `args = [${[...launch.args, "mcp", "--tool", "codex"].map(tomlString).join(", ")}]`,
      "",
    ].join("\n");
    writeFileSync(configPath, `${config}${config && !config.endsWith("\n") ? "\n" : ""}${block}`);
    lines.push(`registered the bees MCP server in ${configPath}${config ? " (backup: config.toml.bees-backup)" : ""}`);
  }
  lines.push("in Codex, type /hooks, press t to trust all, then Esc: Codex runs new hooks only after you trust them");
  return lines;
}

export function codexHooksInstalled(): string[] {
  const settings = readJson<Settings>(join(codexHome(), "hooks.json"), {});
  const commands = Object.values(settings.hooks ?? {})
    .flat()
    .flatMap((entry) => entry.hooks.map((hook) => hook.command));
  return CODEX_HOOK_EVENTS.map((h) => h.event).filter((event) => commands.some((cmd) => cmd.endsWith(` hook codex ${event}`)));
}

export interface InitReport {
  lines: string[];
}

export function initRepo(
  root: string,
  opts: { claude: boolean; mcp: boolean; codex?: boolean; gemini?: boolean; agy?: boolean; kiro?: boolean; cursor?: boolean },
): InitReport {
  const lines: string[] = [];
  // Files inside the project get a project-relative launch; user-wide configs (Codex, Gemini, Cursor, Kiro MCP)
  // need one that works from any folder.
  const projectLaunch = launchFor(root);
  const launch = launchFor();
  if (launch.projectLocal && (opts.codex || opts.gemini || opts.agy || opts.kiro || opts.cursor)) {
    lines.push("bees runs from this project's node_modules: user-wide hooks will point into this project. Install it globally (npm install -g @agentbees-cli/bees) and run bees init again to avoid that");
  }

  lines.push(...enableRepo(root));

  if (opts.claude && userHasBeesHooks()) {
    lines.push("Claude Code hooks and tools come from your user settings (bees init --global): nothing added to this repo for Claude Code");
  } else {
    if (opts.claude) {
      const settingsPath = join(root, ".claude", "settings.local.json");
      const settings = readJson<Settings>(settingsPath, {});
      writeJsonAtomic(settingsPath, mergeClaudeHooks(settings, projectLaunch.shell));
      lines.push(`installed Claude Code hooks in .claude/settings.local.json (${HOOK_EVENTS.map((h) => h.event).join(", ")})`);
    }
    if (opts.mcp) {
      const mcpPath = join(root, ".mcp.json");
      const mcp = readJson<{ mcpServers?: Record<string, unknown> }>(mcpPath, {});
      mcp.mcpServers = {
        ...(mcp.mcpServers ?? {}),
        bees: { command: projectLaunch.command, args: [...projectLaunch.args, "mcp", "--tool", "claude-code"] },
      };
      writeJsonAtomic(mcpPath, mcp);
      lines.push("registered the bees MCP server in .mcp.json (Claude Code asks you to approve it once)");
    }
  }

  if (opts.codex) {
    lines.push(...installCodex(launch));
  } else if (existsSync(join(root, ".codex")) && codexHooksInstalled().length < CODEX_HOOK_EVENTS.length) {
    lines.push("this repo uses Codex: run `bees init --codex` (or `bees init --global`) once to install the Codex hooks for your user");
  }

  if (opts.gemini) {
    lines.push(...installGemini(launch));
  } else if (existsSync(join(root, ".gemini")) && geminiHooksInstalled().length < GEMINI_HOOK_EVENTS.length) {
    lines.push("this repo uses Gemini CLI: run `bees init --gemini` (or `bees init --global`) once to install the Gemini hooks for your user");
  }

  if (opts.agy) lines.push(...installAgy(launch));
  if (opts.cursor) {
    lines.push(...installCursor(launch));
  } else if (existsSync(join(root, ".cursor")) && cursorHooksInstalled().length < CURSOR_EVENTS.length) {
    lines.push("this repo uses Cursor: run `bees init --cursor` (or `bees init --global`) once to install the Cursor hooks for your user");
  }
  if (opts.kiro) {
    lines.push(...installKiro(root, launch));
  } else if (existsSync(join(root, ".kiro")) && kiroHooksInstalled(root).length < KIRO_TRIGGERS.length) {
    lines.push("this repo uses Kiro: run `bees init --kiro` to add the AgentBees Kiro hooks");
  }

  const intent = findIntent(root);
  lines.push(
    intent.statePath
      ? `found AI-DLC intent ${intent.id}`
      : "no AI-DLC intent found yet: handoffs go under 'default' until you run /aidlc",
  );
  const harnesses = installedHarnesses(root);
  if (harnesses.length) lines.push(`AI-DLC harnesses present: ${harnesses.join(", ")}`);
  return { lines };
}

/**
 * Turn AgentBees on in one repository, touching no tool settings: .bees/config.json (the "on" switch), the
 * .gitignore lines that keep local files out of git, and the .gitattributes line for project knowledge.
 * Used by `bees init` and by auto-enable.
 */
export function enableRepo(root: string): string[] {
  const lines: string[] = [];
  const configPath = join(root, ".bees", "config.json");
  ensureDir(join(root, ".bees", "handoffs"));
  if (!existsSync(configPath)) {
    writeJsonAtomic(configPath, DEFAULT_CONFIG);
    lines.push("created .bees/config.json (Free plan: local handoff only)");
  } else {
    lines.push("kept existing .bees/config.json");
  }

  const gitignore = join(root, ".gitignore");
  const current = existsSync(gitignore) ? readFileSync(gitignore, "utf8") : "";
  const missing = GITIGNORE_BLOCK.filter((line) => !current.split("\n").includes(line));
  if (missing.length) {
    const prefix = current && !current.endsWith("\n") ? "\n" : "";
    writeFileSync(gitignore, `${current}${prefix}${current ? "\n" : ""}${missing.join("\n")}\n`);
    lines.push("updated .gitignore (change log, lock, head and conversations stay out of git)");
  }
  const gitattributes = join(root, ".gitattributes");
  const attrs = existsSync(gitattributes) ? readFileSync(gitattributes, "utf8") : "";
  if (!attrs.split("\n").includes(GITATTRIBUTES_LINE)) {
    writeFileSync(gitattributes, `${attrs}${attrs && !attrs.endsWith("\n") ? "\n" : ""}${GITATTRIBUTES_LINE}\n`);
    lines.push("updated .gitattributes (project knowledge merges without conflicts)");
  }
  return lines;
}

export type GlobalTool = "claude" | "codex" | "gemini" | "agy" | "cursor" | "kiro";

/** Which coding tools look installed for this user: their command is on PATH or their settings folder exists. */
export function detectTools(): Record<GlobalTool, boolean> {
  const has = (...names: string[]) => names.some((n) => findOnPath(n) !== null);
  return {
    claude: has("claude") || existsSync(claudeHome()),
    codex: has("codex") || existsSync(codexHome()),
    gemini: has("gemini") || existsSync(join(geminiHome(), "settings.json")),
    agy: has("agy") || existsSync(agyHome()),
    cursor: has("cursor", "cursor-agent") || existsSync(cursorHome()),
    kiro: has("kiro", "kiro-cli") || existsSync(kiroHome()),
  };
}

/**
 * `bees init --global`: set AgentBees up once for this user in every coding tool that looks installed, without
 * touching the current folder. The hooks then do nothing until a repository is turned on (bees init there, a
 * workspace around it, or auto-enable). Kiro reads hooks only from each project, so it gets just its MCP server.
 */
export function initGlobal(opts: { claude?: boolean; mcp?: boolean; only?: GlobalTool[] } = {}): InitReport {
  const launch = launchFor();
  const lines: string[] = [];
  if (launch.projectLocal) {
    lines.push("bees runs from a project's node_modules: install it for your user first (see README, Install), then run bees init --global again");
    return { lines };
  }
  const found = detectTools();
  const want = (tool: GlobalTool) => (opts.only ? opts.only.includes(tool) : found[tool]);
  const skipped = (Object.keys(found) as GlobalTool[]).filter((t) => !want(t));
  if (want("claude") && opts.claude !== false) lines.push(...installClaudeUser(launch, { mcp: opts.mcp }));
  if (want("codex")) lines.push(...installCodex(launch));
  if (want("gemini")) lines.push(...installGemini(launch));
  if (want("agy")) lines.push(...installAgy(launch));
  if (want("cursor")) lines.push(...installCursor(launch));
  if (want("kiro")) {
    lines.push(...installKiroMcp(launch));
    lines.push("Kiro runs hooks only from each project: run `bees init --kiro` in each repository you use with Kiro");
  }
  if (skipped.length) {
    lines.push(
      opts.only
        ? `left out (not in --only): ${skipped.join(", ")}`
        : `not found, so skipped: ${skipped.join(", ")} (install the tool, then run bees init --global again)`,
    );
  }
  return { lines };
}

/**
 * `bees init --workspace`: make this folder a workspace. Every repository inside it that has no .bees of its own
 * then shares this folder's handoff, conversations and knowledge. `name` keys cloud sync, so use the same name on
 * every machine.
 */
export function initWorkspace(dir: string, name?: string): InitReport {
  const lines: string[] = [];
  const configPath = join(dir, ".bees", "config.json");
  ensureDir(join(dir, ".bees", "handoffs"));
  const current = readJson<Record<string, unknown>>(configPath, {});
  const workspaceName = name || (typeof current.repoKey === "string" && current.repoKey.startsWith("workspace:") ? current.repoKey.slice(10) : basename(resolve(dir)));
  writeJsonAtomic(configPath, { ...DEFAULT_CONFIG, ...current, workspace: true, repoKey: `workspace:${workspaceName}` });
  lines.push(`made ${dir} a workspace named "${workspaceName}" (.bees/config.json): repositories inside it without their own .bees share one handoff`);
  const inside = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, ".git")))
    .map((e) => e.name);
  if (inside.length) lines.push(`repositories found inside: ${inside.join(", ")}`);
  const own = inside.filter((r) => existsSync(join(dir, r, ".bees", "config.json")));
  if (own.length) lines.push(`these keep their own handoff because they have their own .bees: ${own.join(", ")}`);
  if (!userHasBeesHooks()) lines.push("the coding tools need hooks for your user: run `bees init --global` once if you haven't");
  return { lines };
}

export function doctor(root: string): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  const check = (pass: boolean, good: string, bad: string) => {
    lines.push(`${pass ? "ok  " : "FAIL"} ${pass ? good : bad}`);
    if (!pass) ok = false;
  };
  check(existsSync(join(root, ".bees", "config.json")), ".bees/config.json present", "no .bees/config.json: run bees init");
  const events = claudeHooksInstalled(root);
  const plugin = readJson<{ lastSeen?: string } | null>(pluginMarkerPath(root), null);
  const mcp = readJson<{ mcpServers?: Record<string, unknown> }>(join(root, ".mcp.json"), {});
  if (events.length === 0 && plugin?.lastSeen) {
    lines.push(`ok   Claude Code hooks come from the AgentBees plugin (last ran ${plugin.lastSeen})`);
    lines.push("ok   bees MCP server comes from the AgentBees plugin");
  } else if (events.length === 0 && userHasBeesHooks()) {
    lines.push(`ok   Claude Code hooks installed for your user in ${join(claudeHome(), "settings.json")}`);
  } else if (events.length === 0 && !existsSync(join(root, ".claude")) && !detectTools().claude) {
    lines.push("info Claude Code not found, so not set up (run bees init again after installing it)");
  } else {
    check(
      events.length === HOOK_EVENTS.length,
      "Claude Code hooks installed for all events",
      `Claude Code hooks missing for: ${CLAUDE_EVENTS.filter((e) => !events.includes(e)).join(", ")} (run bees init, or install the AgentBees plugin)`,
    );
    if (!mcp.mcpServers?.bees && plugin?.lastSeen) lines.push("ok   bees MCP server comes from the AgentBees plugin");
    else check(!!mcp.mcpServers?.bees, "bees MCP server registered", "bees MCP server not in .mcp.json (run bees init, or install the AgentBees plugin)");
  }
  const codexEvents = codexHooksInstalled();
  if (codexEvents.length === CODEX_HOOK_EVENTS.length) {
    lines.push(`ok   Codex hooks installed in ${join(codexHome(), "hooks.json")} (trust them once in Codex with /hooks)`);
  } else if (existsSync(join(root, ".codex"))) {
    check(false, "", "this repo uses Codex but the AgentBees Codex hooks are not installed: run bees init --codex");
  } else {
    lines.push("info Codex hooks not installed (run bees init --codex if you use Codex)");
  }
  const geminiEvents = geminiHooksInstalled();
  if (geminiEvents.length === GEMINI_HOOK_EVENTS.length) {
    lines.push(`ok   Gemini CLI hooks installed in ${join(geminiHome(), "settings.json")}`);
  } else if (existsSync(join(root, ".gemini"))) {
    check(false, "", "this repo uses Gemini CLI but the AgentBees Gemini hooks are not installed: run bees init --gemini");
  } else {
    lines.push("info Gemini CLI hooks not installed (run bees init --gemini if you use Gemini CLI)");
  }
  if (cursorHooksInstalled().length === CURSOR_EVENTS.length) {
    lines.push(`ok   Cursor hooks installed in ${join(cursorHome(), "hooks.json")}`);
  } else if (existsSync(join(root, ".cursor"))) {
    check(false, "", "this repo uses Cursor but the AgentBees Cursor hooks are not installed: run bees init --cursor");
  } else {
    lines.push("info Cursor hooks not installed (run bees init --cursor if you use Cursor)");
  }
  if (kiroHooksInstalled(root).length === KIRO_TRIGGERS.length) {
    lines.push("ok   Kiro hooks installed in .kiro/hooks/agentbees.json (Kiro CLI: start with kiro-cli --v3)");
  } else if (existsSync(join(root, ".kiro"))) {
    check(false, "", "this repo uses Kiro but .kiro/hooks/agentbees.json is missing or incomplete: run bees init --kiro");
  } else {
    lines.push("info Kiro hooks not installed (run bees init --kiro if you use Kiro)");
  }
  lines.push(
    agyHooksInstalled().length === AGY_EVENTS.length
      ? `ok   Antigravity CLI hooks installed in ${join(agyHome(), "hooks.json")}`
      : "info Antigravity CLI hooks not installed (run bees init --agy if you use agy)",
  );
  lines.push(`${existsSync(join(root, "aidlc")) ? "ok  " : "info"} ${existsSync(join(root, "aidlc")) ? "AI-DLC project found" : "no aidlc/ folder: handoff still works, without stage tracking"}`);
  const handoffs = join(root, ".bees", "handoffs");
  if (existsSync(handoffs)) {
    for (const intent of readdirSync(handoffs)) {
      const result = new Store(root, intent).verify();
      check(result.ok, `change log intact for ${intent} (${result.count} records)`, `change log for ${intent}: ${result.problems.join("; ")}`);
    }
  }
  return { ok, lines };
}

/** Events that fire only in some sessions (compaction, failures), so never having seen one is not a problem. */
const OCCASIONAL_EVENTS = new Set(["PreCompact", "PostCompact", "PreCompress", "preCompact", "StopFailure", "postToolUseFailure"]);

const fileHas = (path: string, text: string) => existsSync(path) && readFileSync(path, "utf8").includes(text);

/**
 * `bees doctor --live`: which hook events each tool has really sent in this repo (from .bees/hooks-seen.json), and
 * which it never has. It only reads; it changes no settings. Every line is "ok" or "info": a tool not used here yet,
 * or an event that only fires sometimes, is not a failure.
 */
export function doctorLive(root: string): string[] {
  const seen = readHooksSeen(root);
  const tools: { key: string; name: string; events: readonly string[]; installed: boolean }[] = [
    {
      key: "claude",
      name: "Claude Code",
      events: CLAUDE_EVENTS,
      installed: claudeHooksInstalled(root).length > 0 || userHasBeesHooks() || existsSync(pluginMarkerPath(root)),
    },
    { key: "codex", name: "Codex", events: CODEX_EVENTS, installed: codexHooksInstalled().length > 0 },
    { key: "gemini", name: "Gemini CLI", events: GEMINI_EVENTS, installed: geminiHooksInstalled().length > 0 || fileHas(join(root, ".gemini", "settings.json"), " hook gemini ") },
    { key: "cursor", name: "Cursor", events: CURSOR_EVENTS, installed: cursorHasBeesHooks(root) },
    { key: "kiro", name: "Kiro", events: KIRO_TRIGGERS, installed: kiroHooksInstalled(root).length > 0 },
    { key: "agy", name: "Antigravity CLI", events: AGY_EVENTS, installed: agyHooksInstalled().length > 0 || fileHas(join(root, ".agents", "hooks.json"), " hook agy ") },
  ];
  const lines = ["info Hook events this repo has received, per tool (from .bees/hooks-seen.json; read only):"];
  const when = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
  for (const tool of tools) {
    const got = seen[tool.key] ?? {};
    const received = tool.events.filter((e) => got[e]);
    if (received.length === 0) {
      if (tool.installed) lines.push(`info ${tool.name}: hooks installed, but no events received in this repo yet (start a session in ${tool.name} here)`);
      continue;
    }
    const last = received.map((e) => got[e]!).sort().at(-1)!;
    lines.push(`ok   ${tool.name}: received ${received.join(", ")} (last ${when(last)})`);
    const missing = tool.events.filter((e) => !got[e]);
    const usual = missing.filter((e) => !OCCASIONAL_EVENTS.has(e));
    const occasional = missing.filter((e) => OCCASIONAL_EVENTS.has(e));
    if (usual.length) lines.push(`info ${tool.name}: never received ${usual.join(", ")} (finish a turn and end a session there; if still missing, check the hooks with bees doctor)`);
    if (occasional.length) lines.push(`info ${tool.name}: not received yet ${occasional.join(", ")} (these only fire in some sessions, e.g. on compaction or a failed tool)`);
  }
  if (lines.length === 1) lines.push("info No hook events received in this repo yet, and no tool hooks found: run bees init");
  return lines;
}
