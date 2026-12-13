// Install levels: user-level setup (bees init --global), auto-enable, and workspaces shared by several repos.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoRoot } from "../src/aidlc.ts";
import { handleClaudeHook } from "../src/claude.ts";
import { beesOn, ignoreForAutoEnable, saveGlobal } from "../src/global.ts";
import { enableRepo, initGlobal, initRepo, initWorkspace, userHasBeesHooks } from "../src/init.ts";

const BEES = join(import.meta.dir, "..", "src", "bees.ts");
const ENV_KEYS = [
  "BEES_ROOT",
  "CLAUDE_PROJECT_DIR",
  "GEMINI_PROJECT_DIR",
  "CLAUDE_CONFIG_DIR",
  "BEES_CONFIG_DIR",
  "CODEX_HOME",
  "BEES_GEMINI_HOME",
  "BEES_AGY_HOME",
  "BEES_CURSOR_HOME",
  "BEES_KIRO_HOME",
  "PATH",
];
let saved: Record<string, string | undefined> = {};
let base = "";

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "bees-levels-"))); // .native: long names on Windows, like git reports
  delete process.env.BEES_ROOT;
  delete process.env.CLAUDE_PROJECT_DIR;
  delete process.env.GEMINI_PROJECT_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(base, "home", ".claude");
  process.env.BEES_CONFIG_DIR = join(base, "home", ".config", "bees");
  process.env.CODEX_HOME = join(base, "home", ".codex");
  process.env.BEES_GEMINI_HOME = join(base, "home", ".gemini");
  process.env.BEES_AGY_HOME = join(base, "home", ".gemini", "config");
  process.env.BEES_CURSOR_HOME = join(base, "home", ".cursor");
  process.env.BEES_KIRO_HOME = join(base, "home", ".kiro");
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function gitRepo(path: string): string {
  mkdirSync(path, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: path });
  return path;
}

function events(root: string): string {
  const file = join(root, ".bees", "handoffs", "default", "events.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function runHook(cwd: string, flagArg: string | null, event: string, input: Record<string, unknown>) {
  const args = [BEES, "hook", "claude", event, ...(flagArg ? [flagArg] : [])];
  const env = { ...process.env } as Record<string, string>;
  delete env.BEES_ROOT;
  delete env.CLAUDE_PROJECT_DIR;
  return spawnSync(process.execPath, args, { cwd, input: JSON.stringify({ cwd, ...input }), env, encoding: "utf8" });
}

describe("bees init --global", () => {
  test("sets up every coding tool that looks installed, and skips the rest", () => {
    mkdirSync(process.env.CLAUDE_CONFIG_DIR!, { recursive: true });
    mkdirSync(process.env.CODEX_HOME!, { recursive: true });
    mkdirSync(process.env.BEES_CURSOR_HOME!, { recursive: true });
    process.env.PATH = join(base, "empty-path"); // no tool commands on PATH
    const report = initGlobal({ mcp: false });

    const claude = JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR!, "settings.json"), "utf8"));
    const start = claude.hooks.SessionStart.flatMap((e: { hooks: Array<{ command: string }> }) => e.hooks.map((h) => h.command));
    expect(start).toHaveLength(1);
    expect(start[0]).toEndWith(" hook claude SessionStart --user");
    expect(userHasBeesHooks()).toBe(true);
    expect(existsSync(join(process.env.CODEX_HOME!, "hooks.json"))).toBe(true);
    expect(existsSync(join(process.env.BEES_CURSOR_HOME!, "hooks.json"))).toBe(true);
    expect(existsSync(join(process.env.BEES_GEMINI_HOME!, "settings.json"))).toBe(false);
    expect(report.lines.join("\n")).toContain("not found, so skipped: gemini, agy, kiro");
  });

  test("running it again keeps one AgentBees hook per event and the user's own hooks", () => {
    mkdirSync(process.env.CLAUDE_CONFIG_DIR!, { recursive: true });
    const own = { type: "command", command: "echo mine" };
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR!, "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [own] }] } }));
    initGlobal({ mcp: false, only: ["claude"] });
    const again = initGlobal({ mcp: false, only: ["claude"] });
    expect(again.lines.join("\n")).toContain("left out (not in --only): codex");
    const claude = JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR!, "settings.json"), "utf8"));
    const stop = claude.hooks.Stop.flatMap((e: { hooks: Array<{ command: string }> }) => e.hooks.map((h) => h.command));
    expect(stop.filter((c: string) => c.endsWith(" hook claude Stop --user"))).toHaveLength(1);
    expect(stop).toContain("echo mine");
  });

  test("bees init in a repo then adds nothing for Claude Code (the user hooks cover it)", () => {
    initGlobal({ mcp: false, only: ["claude"] });
    const repo = gitRepo(join(base, "repo"));
    const report = initRepo(repo, { claude: true, mcp: true });
    expect(existsSync(join(repo, ".bees", "config.json"))).toBe(true);
    expect(existsSync(join(repo, ".claude", "settings.local.json"))).toBe(false);
    expect(existsSync(join(repo, ".mcp.json"))).toBe(false);
    expect(report.lines.join("\n")).toContain("come from your user settings");
  });
});

describe("which Claude Code hooks act, so each event is recorded once", () => {
  test("user hooks act in a repo that is on, and do nothing where it is off", () => {
    initGlobal({ mcp: false, only: ["claude"] });
    const on = gitRepo(join(base, "on"));
    enableRepo(on);
    const off = gitRepo(join(base, "off"));
    runHook(on, "--user", "UserPromptSubmit", { session_id: "s1", prompt: "hello from user hooks" });
    runHook(off, "--user", "UserPromptSubmit", { session_id: "s1", prompt: "should not be kept" });
    expect(events(on)).toContain("hello from user hooks");
    expect(existsSync(join(off, ".bees"))).toBe(false);
  });

  test("the plugin stands aside for user hooks, and user hooks stand aside for project hooks", () => {
    initGlobal({ mcp: false, only: ["claude"] });
    const repo = gitRepo(join(base, "repo"));
    enableRepo(repo);
    runHook(repo, "--plugin", "UserPromptSubmit", { session_id: "s1", prompt: "plugin copy" });
    expect(events(repo)).not.toContain("plugin copy");

    mkdirSync(join(repo, ".claude"), { recursive: true });
    const project = { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "bees hook claude UserPromptSubmit" }] }] } };
    writeFileSync(join(repo, ".claude", "settings.local.json"), JSON.stringify(project));
    runHook(repo, "--user", "UserPromptSubmit", { session_id: "s1", prompt: "user copy" });
    expect(events(repo)).not.toContain("user copy");
  });
});

describe("auto-enable", () => {
  test("off by default: a repo stays off and nothing is written", () => {
    const repo = gitRepo(join(base, "repo"));
    expect(beesOn(repo)).toBe(false);
    expect(existsSync(join(repo, ".bees"))).toBe(false);
  });

  test("on: a git repo turns on the first time, with its .gitignore lines", () => {
    saveGlobal({ autoEnable: true });
    const repo = gitRepo(join(base, "repo"));
    expect(beesOn(repo)).toBe(true);
    expect(existsSync(join(repo, ".bees", "config.json"))).toBe(true);
    expect(readFileSync(join(repo, ".gitignore"), "utf8")).toContain(".bees/transcripts/");
  });

  test("on: folders that aren't git repos, and ignored repos, stay off", () => {
    saveGlobal({ autoEnable: true });
    const plain = join(base, "plain");
    mkdirSync(plain);
    expect(beesOn(plain)).toBe(false);
    const repo = gitRepo(join(base, "private-repo"));
    ignoreForAutoEnable(repo);
    expect(beesOn(repo)).toBe(false);
    expect(existsSync(join(repo, ".bees"))).toBe(false);
  });

  test("a user hook turns on a new repo by itself and records the prompt", () => {
    initGlobal({ mcp: false, only: ["claude"] });
    saveGlobal({ autoEnable: true });
    const repo = gitRepo(join(base, "fresh"));
    runHook(repo, "--user", "UserPromptSubmit", { session_id: "s1", prompt: "first prompt here" });
    expect(existsSync(join(repo, ".bees", "config.json"))).toBe(true);
    expect(events(repo)).toContain("first prompt here");
  });
});

describe("workspaces", () => {
  test("repos inside a workspace share its handoff; a repo with its own .bees keeps its own", () => {
    const ws = join(base, "product");
    mkdirSync(ws);
    const api = gitRepo(join(ws, "api"));
    const web = gitRepo(join(ws, "web"));
    const own = gitRepo(join(ws, "own"));
    enableRepo(own);
    const report = initWorkspace(ws, "acme");

    expect(repoRoot(api)).toBe(ws);
    mkdirSync(join(api, "src"));
    expect(repoRoot(join(api, "src"))).toBe(ws);
    expect(repoRoot(web)).toBe(ws);
    expect(repoRoot(own)).toBe(own);
    const config = JSON.parse(readFileSync(join(ws, ".bees", "config.json"), "utf8"));
    expect(config.workspace).toBe(true);
    expect(config.repoKey).toBe("workspace:acme");
    expect(report.lines.join("\n")).toContain("own");
  });

  test("a prompt in one repo shows up in the next session in another", () => {
    const ws = join(base, "product");
    mkdirSync(ws);
    const api = gitRepo(join(ws, "api"));
    const web = gitRepo(join(ws, "web"));
    initWorkspace(ws);
    handleClaudeHook("UserPromptSubmit", { cwd: api, session_id: "s-api", prompt: "Add rate limiting to the API" });
    const out = JSON.stringify(handleClaudeHook("SessionStart", { cwd: web, session_id: "s-web", source: "startup" }));
    expect(out).toContain("Add rate limiting to the API");
    expect(existsSync(join(api, ".bees"))).toBe(false);
    expect(existsSync(join(web, ".bees"))).toBe(false);
  });

  test("CLAUDE_PROJECT_DIR inside a workspace still resolves to the workspace; BEES_ROOT always wins", () => {
    const ws = join(base, "product");
    mkdirSync(ws);
    const api = gitRepo(join(ws, "api"));
    initWorkspace(ws);
    process.env.CLAUDE_PROJECT_DIR = api;
    expect(repoRoot()).toBe(ws);
    process.env.BEES_ROOT = api;
    expect(repoRoot()).toBe(api);
  });
});
