// `bees init` at a terminal: find the coding tools, ask once, set them up; later runs add only new tools.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beesOn, saveGlobal } from "../src/global.ts";
import { doctor, enableRepo, installClaudeUser, kiroHooksInstalled } from "../src/init.ts";
import { commandWorks, parseTools, type SetupOptions, setupRepo, toolReady, toolsFor } from "../src/setup.ts";

const BEES = join(import.meta.dir, "..", "src", "bees.ts");
const HOMES = { CLAUDE_CONFIG_DIR: ".claude", BEES_CONFIG_DIR: ".config/bees", CODEX_HOME: ".codex", BEES_GEMINI_HOME: ".gemini", BEES_AGY_HOME: ".gemini/config", BEES_CURSOR_HOME: ".cursor", BEES_KIRO_HOME: ".kiro" };
const KEYS = [...Object.keys(HOMES), "BEES_ROOT", "BEES_INTENT", "CLAUDE_PROJECT_DIR", "GEMINI_PROJECT_DIR", "PATH"];
let saved: Record<string, string | undefined> = {};
let home = "";
let repo = "";
let gitPath = "";

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "bees-setup-")));
  home = join(base, "home");
  repo = join(base, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  for (const [key, dir] of Object.entries(HOMES)) process.env[key] = join(home, dir);
  for (const key of ["BEES_ROOT", "BEES_INTENT", "CLAUDE_PROJECT_DIR", "GEMINI_PROJECT_DIR"]) delete process.env[key];
  gitPath = process.env.PATH ?? "";
  process.env.PATH = join(base, "no-tools"); // only the folders made in a test count as installed
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const asked: string[] = [];
function opts(answer: boolean | "never", more: Partial<SetupOptions> = {}): SetupOptions {
  asked.length = 0;
  return {
    claude: true,
    mcp: true,
    yes: false,
    ask: async (q) => {
      if (q.includes("Look for coding tools?")) return true;
      if (answer === "never") throw new Error("asked, but nothing needed an answer");
      asked.push(q);
      return answer;
    },
    ...more,
  };
}

/** Every file under a folder with its content and time, to prove a run left it alone. */
function snapshot(dir: string, out: Record<string, string> = {}): Record<string, string> {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.name === ".git") continue;
    if (e.isDirectory()) snapshot(path, out);
    else out[path] = `${statSync(path).mtimeMs} ${readFileSync(path, "utf8")}`;
  }
  return out;
}

function hook(tool: string, event: string, input: Record<string, unknown>): string {
  const env = { ...process.env, PATH: gitPath } as Record<string, string>;
  return spawnSync(process.execPath, [BEES, "hook", tool, event], { cwd: repo, input: JSON.stringify({ cwd: repo, ...input }), env, encoding: "utf8" }).stdout;
}

describe("bees init finds the coding tools", () => {
  test("in the repo, for the user, or both", () => {
    mkdirSync(join(repo, ".kiro"));
    mkdirSync(join(home, ".codex"));
    mkdirSync(join(repo, ".claude"));
    mkdirSync(join(home, ".claude"));
    expect(toolsFor(repo)).toEqual(["claude", "codex", "kiro"]);
  });

  test("--only takes the names people use, and names what it doesn't know", () => {
    expect(parseTools("claude-code, Codex,antigravity,codex")).toEqual({ tools: ["claude", "codex", "agy"], unknown: [] });
    expect(parseTools("codex,vim")).toEqual({ tools: ["codex"], unknown: ["vim"] });
  });
});

describe("bees init asks before it changes anything", () => {
  test("the first question comes before any look; no to it changes nothing and lists nothing", async () => {
    mkdirSync(join(repo, ".claude"));
    const questions: string[] = [];
    const before = snapshot(repo);
    const result = await setupRepo(repo, opts(true, {
      ask: async (q) => {
        questions.push(q);
        mkdirSync(join(repo, ".kiro"), { recursive: true }); // seen only if the look happens after this question
        return questions.length > 1;
      },
    }));
    expect(result.declined).toBe(true);
    expect(questions).toHaveLength(1);
    expect(questions[0]).not.toContain("Claude Code");
    expect(snapshot(repo)).toEqual(before);

    const seen: string[] = [];
    rmSync(join(repo, ".kiro"), { recursive: true });
    const second = await setupRepo(repo, opts(true, {
      ask: async (q) => {
        if (!seen.length) mkdirSync(join(repo, ".kiro"));
        seen.push(q);
        return true;
      },
    }));
    expect(seen).toHaveLength(2);
    expect(second.added).toEqual(["claude", "kiro"]);
  });

  test("earlier sessions are never looked up: only the import command is mentioned", async () => {
    mkdirSync(join(home, ".codex"));
    const result = await setupRepo(repo, opts(true));
    expect(result.lines.join("\n")).toContain("bees import --from codex --latest");
    expect(readFileSync(join(import.meta.dir, "..", "src", "setup.ts"), "utf8")).not.toContain("findSessions");
  });

  test("no: nothing is written, not even .bees", async () => {
    mkdirSync(join(repo, ".claude"));
    mkdirSync(join(home, ".codex"));
    const before = [snapshot(repo), snapshot(home)];
    const result = await setupRepo(repo, opts(false));
    expect(result.declined).toBe(true);
    expect([snapshot(repo), snapshot(home)]).toEqual(before);
    expect(asked[0]).toContain("Found 2 coding tools");
    expect(asked[0]).toContain("Set up Claude Code, Codex? [Y/n]");
    expect(asked[0]).toContain("hooks.json, config.toml (your user)");
  });

  test("yes: all six, and only the tools found", async () => {
    for (const dir of [".claude", ".codex", ".gemini/config", ".cursor", ".kiro"]) mkdirSync(join(home, dir), { recursive: true });
    writeFileSync(join(home, ".gemini", "settings.json"), "{}");
    const result = await setupRepo(repo, opts(true));
    expect(result.added).toEqual(["claude", "codex", "gemini", "agy", "cursor", "kiro"]);
    expect(result.added.every((t) => toolReady(repo, t))).toBe(true);
    expect(doctor(repo).ok).toBe(true);
  });

  test("a tool that isn't used is left out, Claude Code included, and doctor is fine with that", async () => {
    mkdirSync(join(repo, ".kiro"));
    const result = await setupRepo(repo, opts(true));
    expect(result.added).toEqual(["kiro"]);
    expect(existsSync(join(repo, ".claude"))).toBe(false);
    expect(existsSync(join(repo, ".mcp.json"))).toBe(false);
    expect(existsSync(join(home, ".codex"))).toBe(false);
    expect(doctor(repo).ok).toBe(true);
  });

  test("no tool at all: the repo turns on and it says to run again", async () => {
    const result = await setupRepo(repo, opts("never"));
    expect(existsSync(join(repo, ".bees", "config.json"))).toBe(true);
    expect(result.lines.join("\n")).toContain("no coding tool found");
  });
});

describe("running bees init again after installing another tool", () => {
  test("the first three stay exactly as they are, and the fourth gets the saved handoff", async () => {
    mkdirSync(join(repo, ".claude"));
    mkdirSync(join(home, ".codex"));
    mkdirSync(join(home, ".cursor"));
    expect((await setupRepo(repo, opts(true))).added).toEqual(["claude", "codex", "cursor"]);

    hook("claude", "SessionStart", { session_id: "s1", source: "startup" });
    hook("claude", "UserPromptSubmit", { session_id: "s1", prompt: "Add discount codes to the checkout" });
    const before = [snapshot(repo), snapshot(home)];

    mkdirSync(join(repo, ".kiro"));
    const result = await setupRepo(repo, opts(true));
    expect(asked[0]).toContain("Set up Kiro? [Y/n]");
    expect(asked[0]!.match(/already set up, stays as it is/g)).toHaveLength(3);
    expect(result.added).toEqual(["kiro"]);
    expect(result.kept).toEqual(["claude", "codex", "cursor"]);
    expect(result.lines.join("\n")).toContain("Kiro will start with the handoff already saved in this repo");
    const after = [snapshot(repo), snapshot(home)];
    expect(after[0]).toMatchObject(before[0]!);
    expect(after[1]).toMatchObject(before[1]!);

    expect(hook("kiro", "SessionStart", { session_id: "k1" })).toContain("Add discount codes to the checkout");
  });

  test("nothing new: no question, and no file changes", async () => {
    mkdirSync(join(repo, ".claude"));
    mkdirSync(join(home, ".codex"));
    await setupRepo(repo, opts(true));
    const before = [snapshot(repo), snapshot(home)];
    expect((await setupRepo(repo, opts("never"))).added).toEqual([]);
    expect([snapshot(repo), snapshot(home)]).toEqual(before);
  });

  test("hooks that point to a bees that is gone are set up again", async () => {
    mkdirSync(join(home, ".codex"));
    await setupRepo(repo, opts(true));
    const path = join(home, ".codex", "hooks.json");
    const gone = JSON.parse(readFileSync(path, "utf8").replaceAll(/"command": ".* hook codex /g, `"command": "${join(home, "gone", "bees").replaceAll("\\", "/")} hook codex `));
    writeFileSync(path, JSON.stringify(gone));
    expect(toolReady(repo, "codex")).toBe(false);
    expect((await setupRepo(repo, opts(true))).added).toEqual(["codex"]);
    expect(toolReady(repo, "codex")).toBe(true);
  });

  test("broken user-level Claude Code hooks are repaired there, not doubled in the repo", async () => {
    installClaudeUser({ command: "x", args: [], shell: join(home, "gone", "bees") } as never, { mcp: false });
    expect(toolReady(repo, "claude")).toBe(false);
    await setupRepo(repo, opts(true, { mcp: false }));
    expect(toolReady(repo, "claude")).toBe(true);
    expect(existsSync(join(repo, ".claude", "settings.local.json"))).toBe(false);
  });

  test("the backup stays the file from before bees", async () => {
    mkdirSync(join(home, ".cursor"));
    const own = JSON.stringify({ version: 1, hooks: { stop: [{ command: "echo mine" }] } });
    writeFileSync(join(home, ".cursor", "hooks.json"), own);
    await setupRepo(repo, opts(true));
    rmSync(join(home, ".cursor", "mcp.json"));
    const broken = JSON.parse(readFileSync(join(home, ".cursor", "hooks.json"), "utf8"));
    delete broken.hooks.sessionStart;
    writeFileSync(join(home, ".cursor", "hooks.json"), JSON.stringify(broken));
    await setupRepo(repo, opts(true));
    expect(readFileSync(join(home, ".cursor", "hooks.json.bees-backup"), "utf8")).toBe(own);
    expect(readFileSync(join(home, ".cursor", "hooks.json"), "utf8")).toContain("echo mine");
  });
});

describe("without a terminal", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [BEES, "init", ...args], { cwd: repo, input: "", env: { ...process.env } as Record<string, string>, encoding: "utf8" });

  test("plain bees init changes nothing outside the repo, and says how to set up the rest", () => {
    mkdirSync(join(home, ".codex"));
    const before = snapshot(home);
    const out = run();
    expect(out.stdout).toContain("bees init --yes");
    expect(existsSync(join(repo, ".claude", "settings.local.json"))).toBe(true);
    expect(snapshot(home)).toEqual(before);
  });

  test("--yes sets up what it finds; --only sets up exactly those; a wrong name changes nothing", () => {
    mkdirSync(join(home, ".codex"));
    expect(run("--only", "vim").status).toBe(1);
    expect(existsSync(join(repo, ".bees"))).toBe(false);
    run("--yes");
    expect(toolReady(repo, "codex")).toBe(true);
    expect(existsSync(join(repo, ".claude"))).toBe(false);
    run("--only", "cursor");
    expect(toolReady(repo, "cursor")).toBe(true);
    expect(toolReady(repo, "gemini")).toBe(false);
  });
});

test("auto-enable adds the Kiro hooks in a repo that uses Kiro, and no .kiro where there is none", () => {
  saveGlobal({ autoEnable: true });
  mkdirSync(join(repo, ".kiro"));
  expect(beesOn(repo)).toBe(true);
  expect(kiroHooksInstalled(repo)).toHaveLength(4);
  const other = join(repo, "..", "other");
  mkdirSync(join(other, ".git"), { recursive: true });
  expect(beesOn(other)).toBe(true);
  expect(existsSync(join(other, ".kiro"))).toBe(false);
});

test("a hook command works while every file it names exists", () => {
  enableRepo(repo);
  expect(commandWorks("bees hook codex Stop")).toBe(true);
  expect(commandWorks('node "$CLAUDE_PROJECT_DIR/node_modules/x/bees.js" hook claude Stop')).toBe(true);
  expect(commandWorks(`"${process.execPath.replaceAll("\\", "\\\\")}" hook codex Stop`)).toBe(true);
  expect(commandWorks(`${join(repo, "gone")} hook codex Stop`)).toBe(false);
});
