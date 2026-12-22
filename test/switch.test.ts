// After a usage-limit stop: bees status suggests another installed tool, and bees resume shows
// where the work stopped and offers the other tools. Suggestions only: nothing switches by itself.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handleClaudeHook } from "../src/claude.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { continueIn, installedTargets, lastStop, parseTarget, switchHint } from "../src/switch.ts";
import { makeRepo } from "./helpers.ts";

function beesRepo(extra: Record<string, unknown> = {}): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify({ ...DEFAULT_CONFIG, stopBriefThreshold: 0, ...extra }));
  return root;
}
const installed = ["claude-code", "codex", "antigravity"] as const;

describe("where work stopped", () => {
  test("a usage-limit stop is found until someone prompts or starts a session again", () => {
    const root = beesRepo();
    handleClaudeHook("UserPromptSubmit", { session_id: "c1", cwd: root, prompt: "build the API" });
    expect(lastStop(root)).toBeNull();
    handleClaudeHook("StopFailure", { session_id: "c1", cwd: root, error: "rate_limit" });
    expect(lastStop(root)).toMatchObject({ tool: "claude-code", reason: "usage_limit", summary: "Stopped: Claude Code hit its usage limit" });
    expect(switchHint(root, [...installed])).toMatch(/^Claude Code stopped on a usage limit just now\. Continue in Codex: bees resume codex$/);
    handleClaudeHook("UserPromptSubmit", { session_id: "c2", cwd: root, prompt: "go on" });
    expect(lastStop(root)).toBeNull();
    expect(switchHint(root, [...installed])).toBeNull();
  });

  test("other stops don't suggest switching; the hint can be turned off; no other tool says so", () => {
    const root = beesRepo();
    handleClaudeHook("StopFailure", { session_id: "c1", cwd: root, error: "server_error" });
    expect(lastStop(root)?.reason).toBe("server_error");
    expect(switchHint(root, [...installed])).toBeNull();

    const off = beesRepo({ switchHint: false });
    handleClaudeHook("StopFailure", { session_id: "c1", cwd: off, error: "rate_limit" });
    expect(switchHint(off, [...installed])).toBeNull();

    const alone = beesRepo();
    handleClaudeHook("StopFailure", { session_id: "c1", cwd: alone, error: "rate_limit" });
    expect(switchHint(alone, ["claude-code"])).toEndWith("No other coding tool found on this machine.");
  });

  test("tools: installed ones in a fixed order, the stopped one left out, everyday names accepted", () => {
    expect(installedTargets({ claude: true, codex: false, gemini: true, agy: true, cursor: false, kiro: false })).toEqual(["claude-code", "antigravity", "gemini-cli"]);
    expect(continueIn("codex", [...installed])).toEqual(["claude-code", "antigravity"]);
    expect(parseTarget("Claude Code")).toBe("claude-code");
    expect(parseTarget("agy")).toBe("antigravity");
    expect(parseTarget("gemini")).toBe("gemini-cli");
    expect(parseTarget("vim")).toBeNull();
  });
});

describe("bees resume and bees config", () => {
  const bees = (root: string, ...args: string[]) =>
    spawnSync(process.execPath, [join(import.meta.dir, "..", "src", "bees.ts"), ...args], { cwd: root, env: { ...process.env, BEES_ROOT: root }, encoding: "utf8", input: "" });

  test("without a terminal, bees resume shows where it stopped and the commands to continue", () => {
    const root = beesRepo();
    handleClaudeHook("StopFailure", { session_id: "c1", cwd: root, error: "rate_limit" });
    const out = bees(root, "resume");
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("Where it stopped: Claude Code hit its usage limit (just now)");
    expect(out.stdout).not.toContain("bees resume claude-code"); // the tool that stopped isn't offered
    const unknown = bees(root, "resume", "vim");
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('Unknown tool "vim"');
  });

  test("bees config switch-hint off turns the hint off, and bees config shows it", () => {
    const root = beesRepo();
    expect(bees(root, "config").stdout).toContain("switch-hint     on");
    expect(bees(root, "config", "switch-hint", "off").status).toBe(0);
    expect(bees(root, "config").stdout).toContain("switch-hint     off");
    handleClaudeHook("StopFailure", { session_id: "c1", cwd: root, error: "rate_limit" });
    expect(switchHint(root, [...installed])).toBeNull();
  });
});
