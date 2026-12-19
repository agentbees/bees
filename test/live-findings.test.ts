// Bugs found by running the coding tools for real (scripts/live), kept as tests so they stay fixed.
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CodexHookInput, handleCodexHook } from "../src/codex.ts";
import { handleKiroHook, kiroCliTurn } from "../src/kiro.ts";
import { parseDecisions } from "../src/decisions.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { Store } from "../src/store.ts";
import { makeRepo } from "./helpers.ts";

function codex(event: string, input: CodexHookInput): string | undefined {
  return handleCodexHook(event, input, JSON.stringify(input));
}

/** A git repo with AgentBees on and one committed file. */
function gitRepo(): string {
  const root = makeRepo();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.invalid");
  git("config", "user.name", "t");
  writeFileSync(join(root, "calc.js"), "module.exports = {};\n");
  git("add", "-A");
  git("commit", "-qm", "start");
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

describe("found in live Codex runs", () => {
  test("decision labels in backticks, bold or a numbered list are read", () => {
    const reply = [
      "- `DECISION(test-runner):` Node’s built-in `node:test` runner.",
      "**DECISION(db):** Postgres",
      "1. DECISION(api): REST",
      "STATUS(db): accepted",
    ].join("\n");
    expect(parseDecisions(reply).map((d) => [d.id, d.decision])).toEqual([
      ["test-runner", "Node’s built-in `node:test` runner."],
      ["db", "Postgres"],
      ["api", "REST"],
    ]);
  });

  test("a Codex reply with a backticked DECISION line records the decision", () => {
    const root = gitRepo();
    codex("SessionStart", { session_id: "d1", source: "startup" });
    codex("Stop", { session_id: "d1", turn_id: "t1", last_assistant_message: "Done.\n- `DECISION(test-runner):` node:test" });
    const decisions = new Store(root, "default").recordsSince(0).filter((r) => r.kind === "decision");
    expect(decisions.map((r) => r.summary)).toEqual(["Decision test-runner: node:test"]);
  });

  test("an edit is not logged again when the brief was saved mid-turn", () => {
    const root = gitRepo();
    codex("SessionStart", { session_id: "s1", source: "startup" });
    writeFileSync(join(root, "calc.js"), "module.exports = { subtract: (a, b) => a - b };\n");
    const patch = "*** Begin Patch\n*** Update File: calc.js\n@@\n-module.exports = {};\n+module.exports = { subtract };\n*** End Patch";
    codex("PostToolUse", { session_id: "s1", turn_id: "t1", tool_name: "apply_patch", tool_input: { command: patch } });
    // The agent saves its notes (bees brief --save): records so far move to the archive.
    new Store(root, "default").saveBrief({ where: "subtract added" }, { tool: "codex", session: "s1", source: "agent" });
    codex("Stop", { session_id: "s1", turn_id: "t1", last_assistant_message: "Added subtract." });
    const edits = new Store(root, "default").recordsSince(0).filter((r) => r.kind === "file_edit");
    expect(edits.length).toBe(1);
    expect(edits[0]!.summary).not.toContain("Changed outside the edit tools");
  });
});

describe("found in live Kiro CLI runs", () => {
  /** A Kiro home with one v3 session file, in the shape kiro-cli 2.35 writes. */
  function kiroHome(session: string): string {
    const home = mkdtempSync(join(tmpdir(), "kiro-home-"));
    const dir = join(home, "sessions", "5f511090a8fcc70e", session);
    mkdirSync(dir, { recursive: true });
    const line = (payload: Record<string, unknown>) => JSON.stringify({ id: Math.random().toString(36), payload });
    writeFileSync(
      join(dir, "messages.jsonl"),
      [
        line({ type: "user", content: "first request" }),
        line({ type: "assistant", operationType: "Say", content: "old answer" }),
        line({ type: "user", content: "add subtract" }),
        line({ type: "assistant", operationType: "Reasoning", content: "..." }),
        line({ type: "assistant", operationType: "Say", content: "DECISION(test-runner): node:test" }),
        line({ type: "tool_call", toolName: "fs_write" }),
        line({ type: "assistant", operationType: "Say", content: "I added subtract." }),
        line({ type: "turn_end", stopReason: "end_turn" }),
      ].join("\n"),
    );
    return home;
  }

  test("the reply and this turn's words are read from the session file", () => {
    const home = kiroHome("sess_abc");
    expect(kiroCliTurn("sess_abc", home)).toEqual({ reply: "I added subtract.", turn: "DECISION(test-runner): node:test\n\nI added subtract." });
    expect(kiroCliTurn("../etc", home)).toBeUndefined();
    expect(kiroCliTurn("sess_missing", home)).toBeUndefined();
  });

  test("a Kiro CLI Stop without last_assistant_message records the reply and decision", () => {
    const root = gitRepo();
    process.env.BEES_KIRO_HOME = kiroHome("sess_k1");
    try {
      handleKiroHook("SessionStart", { session_id: "sess_k1", cwd: root });
      handleKiroHook("Stop", { session_id: "sess_k1", cwd: root });
    } finally {
      delete process.env.BEES_KIRO_HOME;
    }
    const records = new Store(root, "default").recordsSince(0);
    expect(records.filter((r) => r.kind === "reply").map((r) => r.text)).toEqual(["I added subtract."]);
    expect(records.filter((r) => r.kind === "decision").map((r) => r.summary)).toEqual(["Decision test-runner: node:test"]);
  });
});
