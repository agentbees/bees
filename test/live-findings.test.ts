// Bugs found by running the coding tools for real (scripts/live), kept as tests so they stay fixed.
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CodexHookInput, handleCodexHook } from "../src/codex.ts";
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

