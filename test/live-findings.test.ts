// Bugs found by running the coding tools for real (scripts/live), kept as tests so they stay fixed.
import { describe, expect, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CodexHookInput, handleCodexHook } from "../src/codex.ts";
import { handleKiroHook, kiroCliTurn } from "../src/kiro.ts";
import { handleAgyHook } from "../src/antigravity.ts";
import { cursorTodoCalls } from "../src/cursor.ts";
import { nextPlan, type PlanStep } from "../src/plan.ts";
import { lastReply } from "../src/transcript.ts";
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

/** An agy transcript_full.jsonl in the shape agy 1.6 writes (trimmed from a live run). */
function agyTranscript(): string {
  const dir = mkdtempSync(join(tmpdir(), "bees-agy-"));
  const path = join(dir, "transcript_full.jsonl");
  const steps = [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", content: "<USER_REQUEST>\nAdd subtract\n</USER_REQUEST>" },
    { step_index: 1, source: "SYSTEM_SDK", type: "SYSTEM_MESSAGE", content: "system notes" },
    { step_index: 2, source: "MODEL", type: "PLANNER_RESPONSE", content: "Plan first.\n\nDECISION(test-runner): node:test", tool_calls: [{ name: "update_steps", args: { steps: [{ status: "in_progress", title: "Add it" }] } }] },
    { step_index: 3, source: "MODEL", type: "GENERIC", content: "OK" },
    { step_index: 4, source: "MODEL", type: "PLANNER_RESPONSE", tool_calls: [{ name: "run_command", args: { CommandLine: "node --test" } }] },
    { step_index: 5, source: "MODEL", type: "GENERIC", content: "Command exited with code 0." },
    { step_index: 6, source: "MODEL", type: "PLANNER_RESPONSE", content: "Done: subtract added." },
  ];
  writeFileSync(path, steps.map((s) => JSON.stringify(s)).join("\n") + "\n");
  return path;
}

describe("found in live Antigravity CLI runs", () => {
  test("the reply is read from agy's step transcript", () => {
    expect(lastReply("antigravity", agyTranscript())).toBe("Done: subtract added.");
  });

  test("update_steps is recorded as the plan, and the reply and an earlier decision are recorded at Stop", () => {
    const root = gitRepo();
    const base = { conversationId: "c1", workspacePaths: [root], cwd: root };
    handleAgyHook("SessionStart", base);
    handleAgyHook("PostToolUse", { ...base, toolCall: { name: "update_steps", args: { steps: [{ status: "done", title: "Inspect" }, { status: "pending", title: "Add subtract" }] } }, result: "OK" });
    handleAgyHook("Stop", { ...base, transcriptPath: agyTranscript() });
    const records = new Store(root, "default").recordsSince(0);
    expect(records.some((r) => r.kind === "plan")).toBe(true);
    expect(records.filter((r) => r.kind === "reply").map((r) => r.text)).toEqual(["Done: subtract added."]);
    expect(records.filter((r) => r.kind === "decision").map((r) => r.summary)).toEqual(["Decision test-runner: node:test"]);
  });
});

const BEES = join(import.meta.dir, "..", "src", "bees.ts");

/** Run `bees hook <tool> <event>` as its own process, as the coding tool does. */
function hookProcess(root: string, tool: string, event: string, input: Record<string, unknown>): Promise<void> {
  const env = { ...process.env, BEES_CURSOR_HOME: join(root, ".no-user-cursor") } as Record<string, string>;
  delete env.BEES_ROOT;
  delete env.CLAUDE_PROJECT_DIR;
  delete env.BEES_CAPTURE;
  return new Promise((done) => {
    const child = spawn(process.execPath, [BEES, "hook", tool, event], { cwd: root, env, stdio: ["pipe", "ignore", "ignore"] });
    child.on("close", () => done());
    child.stdin.end(JSON.stringify(input));
  });
}

function records(root: string) {
  return new Store(root, "default").recordsSince(0);
}

describe("found in live Cursor runs", () => {
  const cursorPayload = (root: string, extra: Record<string, unknown> = {}) => ({ conversation_id: "cu1", session_id: "cu1", cursor_version: "2026.12.15", workspace_roots: [root], ...extra });

  test("a Claude Code hook that Cursor runs is recorded once, as Cursor", async () => {
    const root = gitRepo();
    await hookProcess(root, "claude", "SessionStart", cursorPayload(root, { hook_event_name: "sessionStart" }));
    await hookProcess(root, "claude", "UserPromptSubmit", cursorPayload(root, { hook_event_name: "beforeSubmitPrompt", prompt: "Add subtract" }));
    expect(records(root).map((r) => `${r.tool} ${r.kind}`)).toEqual(["cursor session_start", "cursor prompt"]);
  });

  test("a Claude Code hook that Cursor runs stands aside when Cursor has its own bees hooks", async () => {
    const root = gitRepo();
    mkdirSync(join(root, ".cursor"), { recursive: true });
    writeFileSync(join(root, ".cursor", "hooks.json"), JSON.stringify({ version: 1, hooks: { sessionStart: [{ command: "bees hook cursor sessionStart" }] } }));
    await hookProcess(root, "claude", "SessionStart", cursorPayload(root, { hook_event_name: "sessionStart" }));
    await hookProcess(root, "cursor", "sessionStart", cursorPayload(root, { hook_event_name: "sessionStart" }));
    expect(records(root).map((r) => `${r.tool} ${r.kind}`)).toEqual(["cursor session_start"]);
  });

  test("stop and afterAgentResponse arriving together record the reply and decision once", async () => {
    const root = gitRepo();
    const reply = "Done.\n\nDECISION(test-runner): node:test";
    await hookProcess(root, "cursor", "sessionStart", cursorPayload(root));
    await Promise.all([
      hookProcess(root, "cursor", "stop", cursorPayload(root, { status: "completed", transcript_path: agentTranscript(reply) })),
      hookProcess(root, "cursor", "afterAgentResponse", cursorPayload(root, { text: reply })),
    ]);
    const all = records(root);
    expect(all.filter((r) => r.kind === "reply")).toHaveLength(1);
    expect(all.filter((r) => r.kind === "decision")).toHaveLength(1);
    expect(new Set(all.map((r) => r.seq)).size).toBe(all.length); // no two records share a number
  });

  test("this turn's to-do calls are read from the transcript, and {id, status} merges update the list", () => {
    const path = agentTranscript("Done.", [
      { merge: false, todos: [{ id: "1", content: "Inspect", status: "in_progress" }, { id: "2", content: "Add subtract", status: "pending" }] },
      { merge: true, todos: [{ id: "1", status: "completed" }, { id: "2", status: "in_progress" }] },
    ]);
    let plan: PlanStep[] = [];
    for (const call of cursorTodoCalls(path)) plan = nextPlan("TodoWrite", call, undefined, plan) ?? plan;
    expect(plan.map((s) => `${s.status} ${s.text}`)).toEqual(["done Inspect", "in_progress Add subtract"]);
  });
});

/** A Cursor agent transcript: an earlier turn, then this turn's to-do calls and the final reply. */
function agentTranscript(reply: string, todos: Record<string, unknown>[] = []): string {
  const path = join(mkdtempSync(join(tmpdir(), "bees-cursor-")), "t.jsonl");
  const lines = [
    { role: "user", message: { content: [{ type: "text", text: "earlier" }] } },
    { role: "assistant", message: { content: [{ type: "tool_use", name: "CallDynamicTool", input: { namespace: "cursor", toolName: "TodoWrite", arguments: { merge: false, todos: [{ id: "9", content: "Old", status: "pending" }] } } }] } },
    { role: "user", message: { content: [{ type: "text", text: "Add subtract" }] } },
    ...todos.map((args) => ({ role: "assistant", message: { content: [{ type: "tool_use", name: "CallDynamicTool", input: { namespace: "cursor", toolName: "TodoWrite", arguments: args } }] } })),
    { role: "assistant", message: { content: [{ type: "text", text: reply }] } },
  ];
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return path;
}
