// Is a tool ready to open in this repo without stopping at a prompt (AgentBees Pro auto mode)? bees only reads each
// tool's own files: folder trust, sign-in, and whether its hooks were seen working here.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { noteHookSeen } from "../src/live.ts";
import { claudeSignedIn, claudeTrusted, codexTrusted, readiness, readinessLine, samePath, withParents } from "../src/readiness.ts";
import { makeRepo } from "./helpers.ts";

const saved: Record<string, string | undefined> = {};
let base = "";
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "bees-readiness-"));
  for (const name of ["CODEX_HOME", "CLAUDE_CONFIG_DIR", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) saved[name] = process.env[name];
  process.env.CODEX_HOME = join(base, "codex");
  process.env.CLAUDE_CONFIG_DIR = join(base, "claude");
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  mkdirSync(process.env.CODEX_HOME, { recursive: true });
  mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
});
afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("folder trust and sign-in, read from each tool's own files", () => {
  test("Claude Code: this folder or a parent trusted; signed in with an account", () => {
    const state = { projects: { "/work": { hasTrustDialogAccepted: true }, "/other": { hasTrustDialogAccepted: false } }, oauthAccount: { accountUuid: "x" } };
    expect(claudeTrusted("/work/api", state)).toBe(true);
    expect(claudeTrusted("/other/api", state)).toBe(false);
    expect(claudeTrusted("/work/api", null)).toBeNull();
    expect(claudeSignedIn(state)).toBe(true);
    expect(claudeSignedIn({ projects: {} })).toBe(false);
  });

  test("Codex: [projects.\"…\"] trust_level = \"trusted\", for the folder or a parent", () => {
    const toml = [
      'model = "gpt-5"',
      '[projects."/work"]',
      'trust_level = "trusted"',
      '[projects."/untrusted"]',
      'trust_level = "untrusted"',
      "[profiles.x]",
      'trust_level = "trusted"',
    ].join("\n");
    expect(codexTrusted("/work/api", toml)).toBe(true);
    expect(codexTrusted("/untrusted/api", toml)).toBe(false);
    expect(codexTrusted("/elsewhere", toml)).toBe(false);
    expect(codexTrusted("/work", null)).toBe(false);
  });
});

describe("paths on every OS", () => {
  test("Windows paths compare whatever their slashes or letter case; parents end at the drive", () => {
    expect(samePath("C:\\Work\\api\\", "win32")).toBe("c:/work/api");
    expect(samePath("c:/work/api", "win32")).toBe("c:/work/api");
    expect(samePath("/Work/api/", "darwin")).toBe("/Work/api");
    expect(withParents("C:\\Work\\api", "win32")).toEqual(["c:/work/api", "c:/work", "c:"]);
    expect(withParents("/work/api", "linux")).toEqual(["/work/api", "/work", "/"]);
  });

  test("a Windows Codex config with escaped backslashes trusts the folder", () => {
    const toml = '[projects."C:\\\\Users\\\\pat\\\\api"]\ntrust_level = "trusted"\n';
    expect(codexTrusted("C:\\Users\\pat\\api\\src", toml)).toBe(true);
  });
});

describe("readiness in a repo", () => {
  test("each missing step is named, and a tool is ready once all are done", () => {
    const root = makeRepo({});
    mkdirSync(join(root, ".bees"), { recursive: true });
    writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
    const codex = readiness(root, "codex");
    expect(codex.trusted).toBe(false);
    expect(codex.signedIn).toBe(false);
    expect(codex.hooksSeen).toBe(false);
    expect(codex.ready).toBe(false);
    expect(codex.problems).toContain("trust this folder in Codex");
    expect(codex.problems).toContain("sign in to Codex");

    // As TOML spells it: backslashes in a Windows path are escaped.
    writeFileSync(join(process.env.CODEX_HOME!, "config.toml"), `[projects."${root.replace(/\\/g, "\\\\")}"]\ntrust_level = "trusted"\n`);
    writeFileSync(join(process.env.CODEX_HOME!, "auth.json"), "{}");
    noteHookSeen(root, "codex", "SessionStart");
    const after = readiness(root, "codex");
    expect(after.trusted).toBe(true);
    expect(after.signedIn).toBe(true);
    expect(after.hooksSeen).toBe(true);
    expect(after.problems.filter((p) => !p.startsWith("install"))).toEqual([]);
    expect(readinessLine(after)).toContain("✓ folder trusted");

    // Tools bees can't read trust or sign-in for don't count against them.
    const kiro = readiness(root, "kiro");
    expect(kiro.trusted).toBeNull();
    expect(kiro.signedIn).toBeNull();
    expect(readinessLine(kiro)).toContain("? folder trust unknown");
  });
});
