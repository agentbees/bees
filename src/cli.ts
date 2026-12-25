import { importSessions, IMPORTABLE } from "./import.ts";
import { exportHandoff } from "./format.ts";
import { openInTool, previewHandoff } from "./open.ts";
import { continueIn, installedTargets, lastStop, parseTarget, switchHint, type Target } from "./switch.ts";
import { maybeSendUsage, sendUsage, setUsage, usageAnswered, usageOn } from "./usage.ts";
import { clearCredentials, DEFAULT_API, deviceLogin, type Credentials, hello, loadCredentials, tokenLogin } from "./account.ts";
import { statsReport } from "./stats.ts";
import { installDecisionSnippet } from "./decisions.ts";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { repoRoot } from "./aidlc.ts";
import { type AgyHookInput, handleAgyHook } from "./antigravity.ts";
import { type ClaudeHookInput, handleClaudeHook } from "./claude.ts";
import { type CodexHookInput, handleCodexHook } from "./codex.ts";
import { type CursorHookInput, cursorEventFor, handleCursorHook, isCursorPayload } from "./cursor.ts";
import { type GeminiHookInput, handleGeminiHook } from "./gemini.ts";
import { handleKiroHook, type KiroHookInput } from "./kiro.ts";
import { ago, buildContext, handoff, loadConfig, openStore, rebuildBrief, statusText, toolName } from "./handoff.ts";
import { beesLaunch, cursorHasBeesHooks, doctor, doctorLive, initGlobal, initRepo, initWorkspace, launchFor, pluginMarkerPath, projectHasBeesHooks, userHasBeesHooks } from "./init.ts";
import { serve, transcriptText } from "./mcp.ts";
import { asCategory, knowledgeText, remember, rememberFromBrief } from "./knowledge.ts";
import { formatHits, search } from "./search.ts";
import { captureFromHook } from "./transcript.ts";
import { startUi } from "./ui.ts";
import {
  type CommandContext,
  commerciallyLicensed,
  doctorLines,
  extensionCommand,
  extensionHelp,
  extensions,
  type HookContext,
  runAfterHook,
  runBeforeHook,
  statusLines,
} from "./extensions.ts";
import { agentSections, type BriefSections } from "./store.ts";
import { ensureDir, now, readJson, writeJsonAtomic } from "./util.ts";
import { beesOn, globalSettingsPath, ignoreForAutoEnable, loadGlobal, saveGlobal } from "./global.ts";
import type { GlobalTool } from "./init.ts";
import { parseTools, setupRepo } from "./setup.ts";
import { captureHook, noteHookSeen } from "./live.ts";

export const VERSION = "0.1.15";

/** Shown by bees init and bees doctor, unless a loaded extension (AgentBees Pro) includes a commercial license. */
export const COMMERCIAL_NOTICE =
  "bees is free for personal use, education and research. Using it at work? Commercial use needs a license, included with every paid AgentBees plan: https://agentbees.ai/#pricing";

function commercialNotice(): string {
  return commerciallyLicensed() ? "" : `\n${COMMERCIAL_NOTICE}\n`;
}

const CORE_HELP = `bees ${VERSION}: local session handoff between AI coding tools (AgentBees)

Usage:
  bees init                             Set up AgentBees in this repo: asks before it looks for your coding
                                        tools (Claude Code, Codex, Gemini CLI, Antigravity, Cursor, Kiro), and
                                        again before it adds hooks and the MCP server to them. Run it again
                                        after installing another tool: it adds only the new one
    --yes                               Answer yes to both questions
    --only claude,codex,...             Only these tools, without asking
    --codex --gemini --agy --kiro --cursor
                                        Claude Code plus the named tools, writing their hooks again
    --no-claude, --no-mcp               Leave out Claude Code, or its MCP server
    --decisions                         Teach every tool to state DECISION(id) lines (a marked block in
                                        CLAUDE.md, AGENTS.md, GEMINI.md, .kiro/steering)
  bees init --global [--auto-enable] [--only claude,codex,...] [--no-mcp]
                                        Set up every installed coding tool once for your user (Claude Code
                                        hooks in ~/.claude/settings.json, plus Codex, Gemini CLI, Antigravity,
                                        Cursor, Kiro MCP). Repos stay off until turned on; --auto-enable turns
                                        on every git repo automatically the first time a tool runs there
  bees init --workspace [--name <name>] Make this folder a workspace: repos inside it share one handoff
  bees auto-enable on|off|status|ignore [<path>]
                                        Turn auto-enable on or off for every git repo, or leave one out
  bees status                           Show the work item, stage, changes since the brief, lock
  bees resume [tool]                    Show where the work stopped and continue it in another installed tool
  bees context [--tool <tool>] [--full] Print the handoff a new session would receive (--full: no size limit)
  bees handoff <tool> [--rebuild] [--dry-run] [--open]
                                        Prepare to continue in another tool
                                        (claude-code, codex, kiro, cursor, gemini-cli, antigravity);
                                        --dry-run prints exactly what it receives and what was left out,
                                        --open starts it here with the handoff loaded
  bees import --from <tool> [--latest | --session <id>] [--dry-run]
                                        Bring in sessions from before AgentBees was set up (read-only;
                                        claude-code, codex, gemini-cli)
  bees export                           Print the handoff as JSON (schema/handoff-v1.schema.json)
  bees stats [--json]                   How often work moved between tools and machines here (local only)
  bees brief --rebuild                  Write a brief from AI-DLC state and the change log
  bees brief --save                     Write a brief from JSON on stdin
                                        {"where","decisions","rejected","questions","next"}
  bees search <words>                   Search project knowledge, every archived conversation and the change log
  bees transcripts [<session>]          List archived conversations, or print one in full (--from N --limit N)
  bees remember <category> "<fact>"     Keep a lasting fact (decision, rejected, architecture, convention,
                                        gotcha, fact, question) for every later session in any tool
  bees knowledge                        Print the project knowledge (.bees/knowledge/KNOWLEDGE.md)
  bees ui [--port N] [--open]           Local dashboard: events from every tool, briefs, conversations,
                                        knowledge, search (127.0.0.1 only, read-only)
  bees config [prompt-sharing on|off]   Show this repo's settings, or set whether prompt text is shared (Pro sync)
  bees config switch-hint on|off        After a usage-limit stop, suggest another installed tool (default on)
  bees config telemetry on|off          Opt-in anonymous usage counts, once a week (default off)
  bees login [--api <url>] [--token <t>] Optional free AgentBees account (no credit card): sign in with a code in the browser
  bees logout                           Sign out on this computer
  bees whoami                           Who's signed in, and the plan
  bees doctor [--live]                  Check hooks, MCP registration and change-log integrity; --live also
                                        lists which hook events each tool has really sent in this repo
  bees hook claude|codex|gemini|agy|kiro|cursor <Event>
                                        Hook entry point (reads the event on stdin); --user / --plugin:
                                        only where AgentBees is on, and not where closer hooks exist
  bees mcp [--tool <tool>] [--plugin]   Run the local MCP server on stdio; --plugin: tools act only in
                                        repos set up with bees init
`;

/** Ask which tool to open. Enter or closing the input (Ctrl+D, Ctrl+C) cancels. */
async function askChoice(options: Target[]): Promise<Target | null> {
  process.stdout.write(`Continue in:\n${options.map((t, i) => `  ${i + 1}. ${toolName(t)}`).join("\n")}\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const closed = new Promise<null>((done) => rl.once("close", () => done(null)));
    let question = `Open which? [1-${options.length}, Enter to cancel] `;
    for (;;) {
      const answer = await Promise.race([rl.question(question), closed]);
      if (answer === null || answer.trim() === "") return null;
      const n = Number(answer.trim());
      if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1]!;
      const named = parseTarget(answer);
      if (named && options.includes(named)) return named;
      question = `Type a number from 1 to ${options.length}, or press Enter to cancel: `;
    }
  } finally {
    rl.close();
  }
}

/** Sign this computer in, say who's signed in, and turn Pro sync on when the plan has it. False on failure. */
async function signIn(api: string, token: string | undefined): Promise<boolean> {
  try {
    const creds: Credentials = token ? await tokenLogin(api, token) : await deviceLogin(api, (t) => process.stdout.write(t));
    const me = await hello(creds);
    process.stdout.write(`Signed in as ${me.member} (${me.org}), ${me.planLabel ?? `${me.plan} plan`}.\n`);
    const sync = extensionCommand("sync");
    if (me.syncEnabled && sync) {
      await sync.run(["--quiet"], commandContext());
      process.stdout.write("AgentBees Pro sync uses this sign-in.\n");
    } else if (me.plan === "free") {
      process.stdout.write("Free plan: this computer, with handoff between all six coding tools. More computers, with your work synced between them, need a paid plan.\n");
    }
    return true;
  } catch (e) {
    process.stderr.write(`bees login: ${(e as Error).message}\n`);
    return false;
  }
}

/** Ask a yes/no question whose answer is No unless the person types yes. Closing the input means no. */
async function askNo(question: string): Promise<boolean> {
  const cut = question.lastIndexOf("\n") + 1;
  process.stdout.write(question.slice(0, cut));
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const closed = new Promise<null>((done) => rl.once("close", () => done(null)));
    const answer = await Promise.race([rl.question(question.slice(cut)), closed]);
    return answer !== null && /^(y|yes)$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** Ask a yes/no question at the terminal. Enter means yes; closing the input (Ctrl+D, Ctrl+C) means no. */
async function askYes(question: string): Promise<boolean> {
  // Only the last line belongs to the prompt: readline redraws all of it on every key.
  const cut = question.lastIndexOf("\n") + 1;
  process.stdout.write(question.slice(0, cut));
  question = question.slice(cut);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const closed = new Promise<null>((done) => rl.once("close", () => done(null)));
    for (;;) {
      const answer = await Promise.race([rl.question(question), closed]);
      if (answer === null) {
        process.stdout.write("\n");
        return false;
      }
      if (/^(y|yes)?$/i.test(answer.trim())) return true;
      if (/^(n|no)$/i.test(answer.trim())) return false;
      question = "Please answer y or n: ";
    }
  } catch {
    return false;
  } finally {
    rl.close();
  }
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function flag(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

function logError(root: string, error: unknown): void {
  try {
    ensureDir(join(root, ".bees"));
    appendFileSync(join(root, ".bees", "bees.log"), `${now()} ${(error as Error)?.stack ?? String(error)}\n`);
  } catch {
    /* never fail a hook because logging failed */
  }
}

/** Hook tool argument → tool id stored in records. */
const TOOL_IDS: Record<string, string> = {
  claude: "claude-code",
  codex: "codex",
  gemini: "gemini-cli",
  agy: "antigravity",
  kiro: "kiro",
  cursor: "cursor",
};
/** Events where the next agent's handoff is built (extensions download other machines' work first). */
const START_EVENTS = new Set([
  "claude:SessionStart",
  "codex:SessionStart",
  "gemini:SessionStart",
  "agy:SessionStart",
  "kiro:SessionStart",
  "kiro:UserPromptSubmit",
  "cursor:sessionStart",
]);
/** End of a turn or session. */
const END_EVENTS = new Set([
  "claude:Stop",
  "claude:StopFailure",
  "claude:SessionEnd",
  "codex:Stop",
  "gemini:AfterAgent",
  "gemini:SessionEnd",
  "agy:Stop",
  "kiro:Stop",
  "cursor:stop",
  "cursor:sessionEnd",
]);
const SESSION_END_EVENTS = new Set(["claude:SessionEnd", "gemini:SessionEnd", "cursor:sessionEnd"]);
const PROMPT_EVENTS = new Set(["UserPromptSubmit", "BeforeAgent", "beforeSubmitPrompt"]);
/** Events that add changes. */
const CHANGE_EVENTS = new Set(["PostToolUse", "AfterTool", "postToolUse", "postToolUseFailure"]);

/** What an event means, across tools. */
function phaseOf(tool: string, event: string): HookContext["phase"] {
  const key = `${tool}:${event}`;
  if (START_EVENTS.has(key)) return "start";
  if (SESSION_END_EVENTS.has(key)) return "session-end";
  if (END_EVENTS.has(key)) return "turn-end";
  if (PROMPT_EVENTS.has(event)) return "prompt";
  if (CHANGE_EVENTS.has(event)) return "change";
  return "other";
}

/** Commands AgentBees Pro adds; without it they explain where to get it. */
const PRO_COMMANDS = new Set(["sync", "board", "overlap", "encryption"]);

function help(): string {
  const more = extensionHelp();
  return more
    ? `${CORE_HELP}${more}`
    : `${CORE_HELP}\nAgentBees Pro adds: bees login, sync, board, overlap, encryption (several machines and teammates). https://agentbees.ai\n`;
}

function commandContext(): CommandContext {
  return {
    version: VERSION,
    root: () => repoRoot(),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  };
}

function hookRootFor(tool: string, input: Record<string, unknown>): string {
  if (tool === "codex") return repoRoot(process.cwd());
  if (tool === "agy") return repoRoot((input.workspacePaths as string[] | undefined)?.[0] ?? (input.cwd as string | undefined));
  if (tool === "cursor") return repoRoot((input.workspace_roots as string[] | undefined)?.[0] ?? (input.cwd as string | undefined));
  return repoRoot(input.cwd as string | undefined);
}

function sessionOf(input: Record<string, unknown>): string {
  return String(input.session_id ?? input.conversation_id ?? input.conversationId ?? "").slice(0, 64);
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  switch (command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(help());
      return 0;
    case "--version":
    case "version":
      process.stdout.write(`${VERSION}\n`);
      return 0;

    case "hook": {
      // Hooks must never break the coding tool: always exit 0, log problems to .bees/bees.log.
      let [tool, event] = args;
      const raw = await readStdin();
      let input: ClaudeHookInput = {};
      try {
        input = raw.trim() ? (JSON.parse(raw) as ClaudeHookInput) : {};
      } catch {
        input = {};
      }
      try {
        // A Claude Code hook that Cursor ran: record it as Cursor, once. When Cursor has its own bees hooks they
        // record the event, so this one stands aside.
        if (tool === "claude" && event && isCursorPayload(input as Record<string, unknown>)) {
          if (cursorHasBeesHooks(hookRootFor("cursor", input as Record<string, unknown>))) return 0;
          event = cursorEventFor(event, input as Record<string, unknown>);
          tool = "cursor";
        }
        if (!event) return 0;
        try {
          captureHook(tool ?? "unknown", event, raw);
        } catch {
          // live-test capture must never break a hook
        }
        const hookRoot = hookRootFor(tool!, input as Record<string, unknown>);
        if (args.includes("--plugin") || args.includes("--user")) {
          // Plugin hooks and user-level hooks (bees init --global) fire in every project: act only where AgentBees
          // is on, and stand aside for hooks closer to the project. Project hooks (bees init) win over user hooks,
          // which win over the plugin, so each event is recorded once.
          if (!beesOn(hookRoot) || projectHasBeesHooks(hookRoot)) return 0;
          if (args.includes("--plugin")) {
            if (userHasBeesHooks()) return 0;
            if (event === "SessionStart") writeJsonAtomic(pluginMarkerPath(hookRoot), { lastSeen: now() });
          }
        }
        try {
          noteHookSeen(hookRoot, tool!, event);
          // Opt-in usage counts: at most one report a week, sent from a background process.
          maybeSendUsage(hookRoot);
        } catch (error) {
          logError(hookRoot, error);
        }
        const session = sessionOf(input as Record<string, unknown>);
        const ctx: HookContext = { tool: tool!, event, phase: phaseOf(tool!, event), root: hookRoot, session, toolId: TOOL_IDS[tool!] ?? tool!, input: input as Record<string, unknown> };
        // Extensions (AgentBees Pro: download other machines' work) run first, briefly, never blocking the tool.
        if (extensions().length) await runBeforeHook(ctx);
        const out =
          tool === "claude"
            ? handleClaudeHook(event, input)
            : tool === "codex"
              ? handleCodexHook(event, input as CodexHookInput, raw)
              : tool === "gemini"
                ? handleGeminiHook(event, input as GeminiHookInput)
                : tool === "agy"
                  ? handleAgyHook(event, input as AgyHookInput)
                  : tool === "kiro"
                    ? handleKiroHook(event, input as KiroHookInput)
                    : tool === "cursor"
                      ? handleCursorHook(event, input as CursorHookInput)
                      : undefined;
        if (out) process.stdout.write(`${out}\n`);
        // Keep the full conversation (after the hook's own output, so the tool is never kept waiting on it).
        if (loadConfig(hookRoot).archiveTranscripts && existsSync(join(hookRoot, ".bees", "config.json"))) {
          try {
            captureFromHook(hookRoot, tool!, TOOL_IDS[tool!] ?? tool!, session, event, input as Record<string, unknown>);
          } catch (error) {
            logError(hookRoot, error);
          }
        }
        if (extensions().length) await runAfterHook(ctx);
      } catch (error) {
        logError(repoRoot(tool === "codex" ? process.cwd() : input.cwd), error);
      }
      return 0;
    }

    case "init": {
      if (args.includes("--global")) {
        const only = flag(args, "--only")?.split(",").map((t) => t.trim()).filter(Boolean) as GlobalTool[] | undefined;
        const report = initGlobal({ claude: !args.includes("--no-claude"), mcp: !args.includes("--no-mcp"), only });
        if (args.includes("--auto-enable")) {
          saveGlobal({ autoEnable: true });
          report.lines.push(`auto-enable is on (${globalSettingsPath()}): every git repo turns on the first time a coding tool runs there`);
        }
        process.stdout.write(`AgentBees set up for your user\n${report.lines.map((l) => `  - ${l}`).join("\n")}\n`);
        process.stdout.write(
          loadGlobal().autoEnable
            ? "Next: open any coding tool in a git repo. Leave one out with `bees auto-enable ignore` there.\n"
            : "Next: run `bees init` in each repo where you want handoff (or `bees auto-enable on` for all of them).\n",
        );
        process.stdout.write(commercialNotice());
        return 0;
      }
      if (args.includes("--workspace")) {
        const dir = process.cwd();
        const report = initWorkspace(dir, flag(args, "--name"));
        process.stdout.write(`AgentBees workspace in ${dir}\n${report.lines.map((l) => `  - ${l}`).join("\n")}\n`);
        process.stdout.write("Next: open any coding tool in a repository inside this folder. They all share one handoff.\n");
        process.stdout.write(commercialNotice());
        return 0;
      }
      const root = repoRoot();
      const named = ["--codex", "--gemini", "--agy", "--kiro", "--cursor"].some((f) => args.includes(f));
      const only = args.includes("--only") ? parseTools(flag(args, "--only") ?? "") : undefined;
      if (only && (only.unknown.length || !only.tools.length)) {
        process.stderr.write(`${only.unknown.length ? `Not a coding tool bees knows: ${only.unknown.join(", ")}\n` : ""}Use --only with: claude, codex, gemini, agy, cursor, kiro\n`);
        return 1;
      }
      // At a terminal: ask, find the coding tools, ask, set them up. --yes and --only answer in
      // advance. Scripts without either keep the old behavior: nothing outside this repo changes unasked.
      const yes = args.includes("--yes") || args.includes("-y") || !!only;
      const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY;
      if (!named && (yes || interactive)) {
        const result = await setupRepo(root, { only: only?.tools, claude: !args.includes("--no-claude"), mcp: !args.includes("--no-mcp"), yes, ask: askYes });
        if (result.declined) {
          process.stdout.write("Nothing was changed. To choose the tools yourself: bees init --only claude,codex\n");
          return 0;
        }
        if (args.includes("--decisions")) result.lines.push(...installDecisionSnippet(root));
        process.stdout.write(`AgentBees set up in ${root}\n${result.lines.map((l) => `  - ${l}`).join("\n")}\n`);
        process.stdout.write("Next: restart any coding tool that is open here. The handoff loads at session start.\nInstalled another coding tool later? Run bees init again: it adds only the new one.\n");
        // Asked once per person, at a terminal only, and No unless they type yes.
        if (interactive && !usageAnswered()) {
          const share = await askNo(
            "\nHelp improve bees: share anonymous usage counts once a week? Only the bees version, OS and which coding tools\n" +
              "are set up, with a random ID. Never code, prompts, file or repo names. Change it any time: bees config telemetry on|off\n" +
              "Share usage counts? [y/N] ",
          );
          setUsage(share);
          process.stdout.write(share ? "Thanks: usage counts are on.\n" : "Usage counts are off. Nothing is sent.\n");
        }
        // The optional free account, offered once per person, at a terminal only.
        if (interactive && !loadCredentials() && !loadGlobal().accountOffered) {
          saveGlobal({ accountOffered: new Date().toISOString() });
          const join = await askNo(
            "\nOptional: create a free AgentBees account (no credit card). It signs bees in on this computer, shows your\n" +
              "repos and tools on a dashboard, and lets you try Pro sync later. bees keeps working fully locally either way.\n" +
              "Create a free account now? [y/N] ",
          );
          if (join) await signIn(DEFAULT_API, undefined);
          else process.stdout.write("No account. Create one any time with: bees login\n");
        }
        process.stdout.write(commercialNotice());
        return 0;
      }
      const report = initRepo(root, {
        claude: !args.includes("--no-claude"),
        mcp: !args.includes("--no-mcp"),
        codex: args.includes("--codex"),
        gemini: args.includes("--gemini"),
        agy: args.includes("--agy"),
        kiro: args.includes("--kiro"),
        cursor: args.includes("--cursor"),
      });
      // Opt in: teach every tool to state decisions as DECISION(id) lines, in a marked block of its instruction file.
      if (args.includes("--decisions")) report.lines.push(...installDecisionSnippet(root));
      if (!named) report.lines.push("to set up every coding tool found here or for your user, run `bees init` in a terminal, or `bees init --yes`");
      process.stdout.write(`AgentBees set up in ${root}\n${report.lines.map((l) => `  - ${l}`).join("\n")}\n`);
      process.stdout.write("Next: open any supported coding tool here. The handoff loads at session start.\n");
      process.stdout.write(commercialNotice());
      return 0;
    }

    case "auto-enable": {
      const sub = args[0] ?? "status";
      if (sub === "on" || sub === "off") {
        saveGlobal({ autoEnable: sub === "on" });
        process.stdout.write(
          sub === "on"
            ? "Auto-enable is on: every git repo turns on the first time a coding tool runs there (tools need hooks for your user: bees init --global).\n"
            : "Auto-enable is off: repos already turned on stay on; others need bees init.\n",
        );
        return 0;
      }
      if (sub === "ignore") {
        const path = args[1] ? args[1] : repoRoot();
        const settings = ignoreForAutoEnable(path);
        process.stdout.write(`Auto-enable will leave ${path} alone (${settings.autoEnableIgnore?.length ?? 0} ignored). A .bees folder already there stays; delete it to turn AgentBees off.\n`);
        return 0;
      }
      const settings = loadGlobal();
      process.stdout.write(
        `Auto-enable: ${settings.autoEnable ? "on" : "off"} (${globalSettingsPath()})\n` +
          (settings.autoEnableIgnore?.length ? `Left alone:\n${settings.autoEnableIgnore.map((p) => `  ${p}`).join("\n")}\n` : ""),
      );
      return 0;
    }

    case "status": {
      const root = repoRoot();
      const where = readJson<{ workspace?: boolean; repoKey?: string }>(join(root, ".bees", "config.json"), {});
      if (where.workspace) process.stdout.write(`workspace: ${root} (shared by the repositories inside it)\n`);
      process.stdout.write(`${statusText(root)}\n`);
      for (const line of statusLines(root)) process.stdout.write(`${line}\n`);
      const hint = switchHint(root);
      if (hint) process.stdout.write(`${hint}\n`);
      return 0;
    }

    case "login": {
      // A free AgentBees account (no credit card): a short code confirmed in the browser, or --token for scripts.
      const api = flag(args, "--api") ?? process.env.BEES_API ?? DEFAULT_API;
      const token = flag(args, "--token");
      return (await signIn(api, token)) ? 0 : 1;
    }

    case "logout": {
      const had = clearCredentials();
      process.stdout.write(had ? "Signed out on this computer. bees keeps working locally.\n" : "Not signed in on this computer.\n");
      if (process.env.BEES_API) process.stdout.write("BEES_API is still set in this environment, so AgentBees Pro sync keeps using it.\n");
      return 0;
    }

    case "whoami": {
      const creds = loadCredentials();
      if (!creds) {
        process.stdout.write("Not signed in. bees works locally without an account. Create a free one (no credit card): bees login\n");
        return 0;
      }
      try {
        const me = await hello(creds);
        process.stdout.write(`${me.member}${me.email ? ` <${me.email}>` : ""}, ${me.org} · ${me.planLabel ?? `${me.plan} plan`} · ${creds.api}\n`);
        return 0;
      } catch (e) {
        process.stderr.write(`${(e as Error).message}\n`);
        return 1;
      }
    }

    case "usage-report": {
      // Started in the background by a hook when an opt-in usage report is due (usage.ts).
      await sendUsage(VERSION, args[0]);
      return 0;
    }

    case "resume": {
      const root = repoRoot();
      if (!existsSync(join(root, ".bees", "config.json"))) {
        process.stderr.write("AgentBees is not set up in this repo. Run: bees init\n");
        return 1;
      }
      const installed = installedTargets();
      const stop = lastStop(root);
      const { store } = openStore(root);
      const last = store.recordsSince(Math.max(0, store.head().seq - 1)).at(-1);
      process.stdout.write(`Work item: ${store.intent}\n`);
      if (stop) process.stdout.write(`Where it stopped: ${stop.summary.replace(/^Stopped: /, "")} (${ago(stop.ts)})\n`);
      else if (last) process.stdout.write(`Last change: ${last.summary} (${toolName(last.tool)}, ${ago(last.ts)})\n`);
      else process.stdout.write("Nothing logged yet.\n");
      const options: Target[] = stop ? continueIn(stop.tool, installed) : installed;
      const named = args.find((a) => !a.startsWith("--"));
      let target: Target | null = null;
      if (named) {
        target = parseTarget(named);
        if (!target) {
          process.stderr.write(`Unknown tool "${named}". Use one of: ${installed.join(", ") || "claude-code, codex, cursor, antigravity, kiro, gemini-cli"}\n`);
          return 1;
        }
        if (!installed.includes(target)) process.stderr.write(`${toolName(target)} doesn't look installed here; trying anyway.\n`);
      } else {
        if (!options.length) {
          process.stdout.write("No other coding tool found on this machine.\n");
          return 0;
        }
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
          process.stdout.write(`Continue with one of:\n${options.map((t) => `  bees resume ${t}`).join("\n")}\n`);
          return 0;
        }
        target = await askChoice(options);
        if (!target) return 0;
      }
      const prepared = handoff(root, target, { rebuild: false });
      if (!prepared.ok) {
        process.stderr.write(`${prepared.message}\n`);
        return 2;
      }
      const opened = openInTool(root, target);
      if (opened.message) (opened.ok ? process.stdout : process.stderr).write(`${opened.message}\n`);
      return opened.ok ? 0 : (opened.status ?? 2);
    }

    case "context": {
      const root = repoRoot();
      const { store, state } = openStore(root);
      const text = buildContext(store, state, {
        tool: flag(args, "--tool") ?? "cli",
        session: "cli",
        budget: args.includes("--full") ? Number.POSITIVE_INFINITY : loadConfig(root).contextBudgetChars,
      });
      process.stdout.write(`${text}\n`);
      return 0;
    }

    case "handoff": {
      const target = args.find((a) => !a.startsWith("--"));
      if (!target) {
        process.stderr.write("Usage: bees handoff <tool> [--rebuild] [--dry-run] [--open]\n");
        return 1;
      }
      if (args.includes("--dry-run")) {
        process.stdout.write(`${previewHandoff(repoRoot(), target)}\n`);
        return 0;
      }
      const result = handoff(repoRoot(), target, { rebuild: args.includes("--rebuild") });
      (result.ok ? process.stdout : process.stderr).write(`${result.message}\n`);
      if (!result.ok) return 2;
      if (args.includes("--open") || args.includes("--print-command")) {
        const opened = openInTool(repoRoot(), target, { print: args.includes("--print-command") });
        if (opened.message) (opened.ok ? process.stdout : process.stderr).write(`${opened.message}\n`);
        return opened.ok ? 0 : (opened.status ?? 2);
      }
      return 0;
    }

    case "stats": {
      const report = statsReport(repoRoot());
      process.stdout.write(args.includes("--json") ? `${JSON.stringify(report.json, null, 2)}\n` : `${report.text}\n`);
      return 0;
    }

    case "brief": {
      const root = repoRoot();
      const { store, state } = openStore(root);
      if (args.includes("--rebuild")) {
        const brief = rebuildBrief(store, state, { tool: "bees", session: "cli" });
        process.stdout.write(`Brief rebuilt at ${store.briefPath} (covers ${brief.meta.covers_seq} changes)\n`);
        return 0;
      }
      if (args.includes("--save")) {
        let sections: BriefSections;
        try {
          sections = agentSections(JSON.parse(await readStdin()));
        } catch {
          process.stderr.write("bees brief --save expects JSON on stdin\n");
          return 1;
        }
        if (!sections.where || !sections.next) {
          process.stderr.write("'where' and 'next' are required\n");
          return 1;
        }
        // Whoever worked last is writing this: a waiting session in another tool logs nothing.
        const last = store.recordsSince(0).filter((r) => r.tool !== "aidlc").at(-1);
        const by = { tool: flag(args, "--tool") ?? last?.tool ?? "claude-code", session: flag(args, "--session") ?? last?.session ?? "cli" };
        const brief = store.saveBrief(sections, { ...by, source: "agent", stage: state.stageSlug });
        const kept = rememberFromBrief(root, sections, by);
        process.stdout.write(`Brief saved (covers ${brief.meta.covers_seq} changes)${kept ? `; ${kept} new facts in the project knowledge` : ""}\n`);
        return 0;
      }
      process.stderr.write("Usage: bees brief --rebuild | --save\n");
      return 1;
    }

    case "search": {
      const query = args.filter((a) => !a.startsWith("--")).join(" ");
      if (!query) {
        process.stderr.write("Usage: bees search <words>\n");
        return 1;
      }
      process.stdout.write(`${formatHits(query, search(repoRoot(), query, Number(flag(args, "--limit")) || 20))}\n`);
      return 0;
    }

    case "import": {
      const from = flag(args, "--from");
      if (!from) {
        process.stderr.write(`Usage: bees import --from <tool> [--latest | --session <id>] [--dry-run]\nTools: ${IMPORTABLE.join(", ")}\n`);
        return 1;
      }
      const result = importSessions(repoRoot(), from, { latest: args.includes("--latest"), session: flag(args, "--session"), dryRun: args.includes("--dry-run") });
      (result.ok ? process.stdout : process.stderr).write(`${result.message}\n`);
      return result.ok ? 0 : 2;
    }

    case "export": {
      process.stdout.write(`${JSON.stringify(exportHandoff(repoRoot()), null, 2)}\n`);
      return 0;
    }

    case "transcripts": {
      // bees transcripts            list archived conversations
      // bees transcripts <session>  print one (--from N, --limit N)
      const root = repoRoot();
      const session = args[0] && !args[0].startsWith("--") ? args[0] : undefined;
      const from = flag(args, "--from");
      const limit = flag(args, "--limit");
      process.stdout.write(
        `${transcriptText(root, "cli", session ? { session, ...(from ? { from: Number(from) } : {}), limit: Number(limit) || 100000 } : { list: true })}\n`,
      );
      return 0;
    }

    case "remember": {
      // bees remember <category> "<fact>" ["<detail>"]
      const [category, title, text] = args;
      if (!category || !title) {
        process.stderr.write("Usage: bees remember <decision|rejected|architecture|convention|gotcha|fact|question> \"<fact>\" [\"<detail>\"]\n");
        return 1;
      }
      const entry = remember(repoRoot(), { category: asCategory(category), title, text }, { tool: "bees", session: "cli", source: "cli" });
      process.stdout.write(entry ? `Kept as ${entry.category}: ${entry.title}\n` : "Already in the project knowledge.\n");
      return 0;
    }

    case "knowledge":
      process.stdout.write(knowledgeText(repoRoot()));
      return 0;

    case "ui": {
      // A local, read-only dashboard; runs until Ctrl-C.
      const root = repoRoot();
      const ui = await startUi(root, { port: Number(flag(args, "--port")) || 0 });
      process.stdout.write(`AgentBees local dashboard for ${root}\n  ${ui.url}\n(local only, read-only; the link includes a one-time access token. Ctrl-C to stop.)\n`);
      if (args.includes("--open")) {
        const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
        try {
          (await import("node:child_process")).spawn(opener, [ui.url], { detached: true, stdio: "ignore" }).unref();
        } catch {
          /* print-only is fine */
        }
      }
      await new Promise<void>((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
      });
      await ui.close();
      return 0;
    }

    case "doctor": {
      const root = repoRoot();
      const result = doctor(root);
      const more = [...doctorLines(root), ...(args.includes("--live") ? doctorLive(root) : [])];
      const license = commerciallyLicensed() ? [] : [`info ${COMMERCIAL_NOTICE}`];
      process.stdout.write(`${[...result.lines, ...more, ...license].join("\n")}\n`);
      return result.ok && !more.some((l) => l.startsWith("FAIL")) ? 0 : 1;
    }

    case "config": {
      // Usage counts are a setting for this user, not for one repo.
      if (args[0] === "telemetry") {
        if (args[1] === "on" || args[1] === "off") {
          setUsage(args[1] === "on");
          process.stdout.write(args[1] === "on" ? "Usage counts are on: one anonymous report a week (bees version, OS, which tools; never code or prompts).\n" : "Usage counts are off. Nothing is sent.\n");
          return 0;
        }
        process.stdout.write(`telemetry       ${usageOn() ? "on" : "off"}\n`);
        return 0;
      }
      const root = repoRoot();
      if (!existsSync(join(root, ".bees", "config.json"))) {
        process.stderr.write("AgentBees is not set up in this repo. Run: bees init\n");
        return 1;
      }
      const [setting, value] = args;
      if (setting === "prompt-sharing" && (value === "on" || value === "off")) {
        writeJsonAtomic(join(root, ".bees", "config.json"), { ...readJson<Record<string, unknown>>(join(root, ".bees", "config.json"), {}), syncPromptText: value === "on" });
        process.stdout.write(
          value === "on"
            ? "Prompt text will sync for this repo, where your organization also allows it (Organization page, Business and up).\nCommit .bees/config.json so teammates get the same setting.\n"
            : "Prompt text stays on this machine for this repo; other machines see that a prompt was sent, not what it said.\n",
        );
        return 0;
      }
      if (setting === "switch-hint" && (value === "on" || value === "off")) {
        writeJsonAtomic(join(root, ".bees", "config.json"), { ...readJson<Record<string, unknown>>(join(root, ".bees", "config.json"), {}), switchHint: value === "on" });
        process.stdout.write(value === "on" ? "After a usage-limit stop, bees status suggests another installed tool.\n" : "bees status won't suggest another tool after a usage-limit stop.\n");
        return 0;
      }
      if (setting === undefined) {
        const config = loadConfig(root);
        process.stdout.write(`prompt-sharing  ${config.syncPromptText ? "on" : "off"}\nswitch-hint     ${config.switchHint === false ? "off" : "on"}\ntelemetry       ${usageOn() ? "on" : "off"} (this user, all repos)\n${statusLines(root).map((l) => `${l}\n`).join("")}`);
        return 0;
      }
      process.stderr.write("Usage: bees config [prompt-sharing on|off | switch-hint on|off]\n");
      return 1;
    }

    case "mcp":
      await serve({ root: repoRoot(), tool: flag(args, "--tool") ?? "claude-code", session: "mcp", plugin: args.includes("--plugin"), version: VERSION });
      return 0;

    default:
      {
        const ext = extensionCommand(command);
        if (ext) return await ext.run(args, commandContext());
        if (PRO_COMMANDS.has(command)) {
          process.stderr.write(
            `bees ${command} is part of AgentBees Pro (sync across machines and teammates, team board, overlap warnings).\n` +
              "The free bees core works on one machine. Get AgentBees Pro: https://agentbees.ai\n",
          );
          return 2;
        }
      }
      process.stderr.write(`Unknown command: ${command}\n\n${help()}`);
      return 1;
  }
}
