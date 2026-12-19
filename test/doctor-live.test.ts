import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { doctorLive } from "../src/init.ts";
import { noteHookSeen } from "../src/live.ts";
import { makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

// User-level hooks of the person running the tests must not change what these tests see.
const HOMES = ["CODEX_HOME", "BEES_GEMINI_HOME", "BEES_CURSOR_HOME", "BEES_AGY_HOME"] as const;
const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  const base = mkdtempSync(join(tmpdir(), "bees-doctor-live-"));
  for (const name of HOMES) {
    saved[name] = process.env[name];
    process.env[name] = join(base, name);
  }
});
afterAll(() => {
  for (const name of HOMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

describe("bees doctor --live", () => {
  test("lists the events each tool sent, and which it never did", () => {
    const root = beesRepo();
    for (const event of ["SessionStart", "UserPromptSubmit", "PostToolUse"]) noteHookSeen(root, "codex", event);
    const lines = doctorLive(root);
    expect(lines.find((l) => l.startsWith("ok   Codex"))).toContain("received SessionStart, UserPromptSubmit, PostToolUse");
    // Stop fires every turn, so its absence is worth a look; compaction events only fire sometimes.
    expect(lines.find((l) => l.includes("Codex: never received"))).toContain("Stop");
    expect(lines.find((l) => l.includes("Codex: never received"))).not.toContain("PreCompact");
    expect(lines.find((l) => l.includes("Codex: not received yet"))).toContain("PreCompact, PostCompact");
  });

  test("never fails, and says when hooks are installed but silent", () => {
    const root = beesRepo();
    mkdirSync(join(root, ".agents"), { recursive: true });
    writeFileSync(join(root, ".agents", "hooks.json"), JSON.stringify({ agentbees: { SessionStart: [{ command: "bees hook agy SessionStart" }] } }));
    const lines = doctorLive(root);
    expect(lines.some((l) => l.startsWith("FAIL"))).toBe(false);
    expect(lines).toContain("info Antigravity CLI: hooks installed, but no events received in this repo yet (start a session in Antigravity CLI here)");
  });

  test("with nothing set up, points to bees init", () => {
    const lines = doctorLive(makeRepo({}));
    expect(lines.at(-1)).toContain("run bees init");
  });
});
