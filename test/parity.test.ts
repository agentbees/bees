import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleAgyHook } from "../src/antigravity.ts";
import { handleClaudeHook } from "../src/claude.ts";
import { handleCodexHook } from "../src/codex.ts";
import { handleCursorHook } from "../src/cursor.ts";
import { installDecisionSnippet, parseDecisions } from "../src/decisions.ts";
import { exportHandoff, HANDOFF_SCHEMA } from "../src/format.ts";
import { handleGeminiHook } from "../src/gemini.ts";
import { buildContext, DEFAULT_CONFIG, formatChange, openStore } from "../src/handoff.ts";
import { importSessions } from "../src/import.ts";
import { handleKiroHook } from "../src/kiro.ts";
import { mask } from "../src/mask.ts";
import { openCommand, previewHandoff } from "../src/open.ts";
import { nextPlan } from "../src/plan.ts";
import { handoffsIn } from "../src/stats.ts";
import type { ChangeRecord } from "../src/store.ts";
import { stopReason } from "../src/turnend.ts";
import { makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify({ ...DEFAULT_CONFIG, stopBriefThreshold: 0 }));
  return root;
}

const records = (root: string) => openStore(root).store.records();
const kinds = (root: string, kind: string) => records(root).filter((r) => r.kind === kind);
const jsonl = (...items: unknown[]) => items.map((i) => `${JSON.stringify(i)}\n`).join("");

describe("phase 1: agent replies in every tool", () => {
  test("Codex: last_assistant_message at Stop, else the rollout transcript", () => {
    const root = beesRepo();
    process.chdir(root);
    handleCodexHook("Stop", { session_id: "c1", last_assistant_message: "Done: tests pass." }, "a");
    const rollout = join(root, "rollout.jsonl");
    writeFileSync(
      rollout,
      jsonl(
        { type: "event_msg", payload: { type: "user_message", message: "and the docs?" } },
        { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Docs updated too." }] } },
      ),
    );
    handleCodexHook("Stop", { session_id: "c1", transcript_path: rollout }, "b");
    const replies = kinds(root, "reply");
    expect(replies.map((r) => r.text)).toEqual(["Done: tests pass.", "Docs updated too."]);
    expect(formatChange(replies[0]!)).toContain("Codex → You");
  });

  test("Gemini CLI (prompt_response), Cursor (afterAgentResponse), Kiro (last_assistant_message), Antigravity (transcript)", () => {
    const root = beesRepo();
    handleGeminiHook("AfterAgent", { session_id: "g1", cwd: root, prompt_response: "Gemini answer" });
    handleCursorHook("afterAgentResponse", { conversation_id: "u1", cwd: root, text: "Cursor answer" });
    handleCursorHook("stop", { conversation_id: "u1", cwd: root }); // no transcript: nothing doubled
    handleKiroHook("Stop", { session_id: "k1", cwd: root, last_assistant_message: "Kiro answer" });
    const t = join(root, "transcript.jsonl");
    writeFileSync(t, jsonl({ role: "user", content: "go" }, { role: "assistant", content: "Antigravity answer" }));
    handleAgyHook("Stop", { conversationId: "a1", cwd: root, transcriptPath: t });
    expect(kinds(root, "reply").map((r) => `${r.tool}:${r.text}`)).toEqual([
      "gemini-cli:Gemini answer",
      "cursor:Cursor answer",
      "kiro:Kiro answer",
      "antigravity:Antigravity answer",
    ]);
  });
});

describe("phase 2: task plans", () => {
  test("whole lists, Claude's incremental task tools, Cursor merge and Kiro indices", () => {
    expect(nextPlan("TodoWrite", { todos: [{ content: "A", status: "completed" }, { content: "B", status: "in_progress" }] }, undefined, [])).toEqual([
      { id: "1", text: "A", status: "done" },
      { id: "2", text: "B", status: "in_progress" },
    ]);
    let plan = nextPlan("TaskCreate", { subject: "Write tests" }, { task: { id: "7" } }, []) ?? [];
    plan = nextPlan("TaskUpdate", { taskId: "7", status: "completed" }, undefined, plan) ?? [];
    expect(plan).toEqual([{ id: "7", text: "Write tests", status: "done" }]);
    const merged = nextPlan("TodoWrite", { merge: true, todos: [{ id: "2", content: "B", status: "completed" }, { id: "3", content: "C", status: "pending" }] }, undefined, [
      { id: "1", text: "A", status: "done" },
      { id: "2", text: "B", status: "in_progress" },
    ]);
    expect(merged?.map((s) => s.status)).toEqual(["done", "done", "open"]);
    const kiro = nextPlan("todo_list", { command: "complete", completed_indices: [0] }, undefined, [
      { id: "1", text: "A", status: "open" },
      { id: "2", text: "B", status: "open" },
    ]);
    expect(kiro?.map((s) => s.status)).toEqual(["done", "open"]);
  });

  test("the plan is recorded once per change and opens the handoff", () => {
    const root = beesRepo();
    const todos = { todos: [{ description: "Design", status: "completed" }, { description: "Build", status: "in_progress" }, { description: "Ship", status: "pending" }] };
    handleGeminiHook("AfterTool", { session_id: "g1", cwd: root, tool_name: "write_todos", tool_input: todos });
    handleGeminiHook("AfterTool", { session_id: "g1", cwd: root, tool_name: "write_todos", tool_input: todos });
    expect(kinds(root, "plan")).toHaveLength(1);
    const { store, state } = openStore(root);
    const ctx = buildContext(store, state, { tool: "claude-code", session: "x", budget: 20_000 });
    expect(ctx).toContain("## Plan (1 of 3 done, from Gemini CLI");
    expect(ctx).toContain("[-] Build");
  });
});

describe("phase 3: decisions", () => {
  test("DECISION lines in a reply become decisions, each once", () => {
    const root = beesRepo();
    const reply = "Summary.\nDECISION(db): Use Postgres\nRATIONALE(db): Team knows it; SQLite rejected for concurrency\nSTATUS(db): accepted";
    expect(parseDecisions(reply)).toEqual([{ id: "db", decision: "Use Postgres", rationale: "Team knows it; SQLite rejected for concurrency", status: "accepted" }]);
    handleClaudeHook("Stop", { session_id: "s1", cwd: root, last_assistant_message: reply });
    handleCodexHook("Stop", { session_id: "s2", last_assistant_message: `again\n${reply}` }, "z");
    const decisions = kinds(root, "decision");
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.summary).toBe("Decision db: Use Postgres (accepted)");
  });

  test("answers to the agent's questions, and what a short reply answers", () => {
    const root = beesRepo();
    handleClaudeHook("PostToolUse", {
      session_id: "s1",
      cwd: root,
      tool_name: "AskUserQuestion",
      tool_input: { questions: [{ question: "Which database?" }], answers: { "Which database?": "Postgres" } },
    });
    expect(kinds(root, "decision")[0]!.summary).toBe("Answered: Which database? → Postgres");
    handleClaudeHook("Stop", { session_id: "s1", cwd: root, last_assistant_message: "Plan ready.\nShall I migrate the users table now?" });
    handleClaudeHook("UserPromptSubmit", { session_id: "s1", cwd: root, prompt: "yes, do it" });
    expect(kinds(root, "prompt").at(-1)!.text).toContain("(in answer to:\nPlan ready.\nShall I migrate the users table now?)");
  });

  test("bees init --decisions adds one marked block per instruction file and keeps the rest", () => {
    const root = beesRepo();
    writeFileSync(join(root, "CLAUDE.md"), "# My rules\n");
    installDecisionSnippet(root);
    installDecisionSnippet(root);
    const claude = readFileSync(join(root, "CLAUDE.md"), "utf8");
    expect(claude.startsWith("# My rules\n")).toBe(true);
    expect(claude.match(/agentbees:decisions:start/g)).toHaveLength(1);
    expect(readFileSync(join(root, ".kiro", "steering", "agentbees.md"), "utf8")).toContain("DECISION(<short-id>)");
  });
});

describe("phase 4: redaction, completeness, preview", () => {
  test("secret assignments are masked and secret files stay out of file lists", () => {
    expect(mask("STRIPE_SECRET_KEY=abcdef123456")).toBe("STRIPE_SECRET_KEY=****");
    const root = beesRepo();
    writeFileSync(join(root, ".env"), "A=1");
    handleClaudeHook("PostToolUse", { session_id: "s1", cwd: root, tool_name: "Write", tool_input: { file_path: join(root, ".env") } });
    expect(kinds(root, "file_edit")[0]!.files).toBeUndefined();
  });

  test("files changed by a shell command are recorded at the end of the turn", () => {
    const root = beesRepo();
    spawnSync("git", ["init", "-q"], { cwd: root });
    handleClaudeHook("SessionStart", { session_id: "s1", cwd: root, source: "startup" });
    writeFileSync(join(root, "generated.ts"), "export {}");
    writeFileSync(join(root, "edited.ts"), "x");
    handleClaudeHook("PostToolUse", { session_id: "s1", cwd: root, tool_name: "Write", tool_input: { file_path: join(root, "edited.ts") } });
    handleClaudeHook("Stop", { session_id: "s1", cwd: root });
    const outside = kinds(root, "file_edit").find((r) => r.summary.startsWith("Changed outside"));
    expect(outside?.summary).toContain("generated.ts");
    expect(outside?.summary).not.toContain("edited.ts");
    handleClaudeHook("Stop", { session_id: "s1", cwd: root });
    expect(kinds(root, "file_edit").filter((r) => r.summary.startsWith("Changed outside"))).toHaveLength(1);
  });

  test("compaction summaries and usage-limit stops are kept", () => {
    const root = beesRepo();
    handleClaudeHook("PostCompact", { session_id: "s1", cwd: root, compact_summary: "We built the API; tests remain." });
    handleClaudeHook("StopFailure", { session_id: "s1", cwd: root, error: "rate_limit" });
    const rollout = join(root, "r.jsonl");
    writeFileSync(rollout, jsonl({ type: "compacted", payload: { message: "Codex summary of the work." } }));
    process.chdir(root);
    handleCodexHook("PostCompact", { session_id: "c1", transcript_path: rollout }, "pc");
    expect(kinds(root, "summary").map((r) => r.text)).toEqual(["We built the API; tests remain.", "Codex summary of the work."]);
    expect(kinds(root, "audit").map((r) => r.summary)).toContain("Stopped: Claude Code hit its usage limit");
    // A stable reason beside the words, so the Board and Pro don't parse English.
    expect(kinds(root, "audit").find((r) => r.summary.startsWith("Stopped:"))!.stop).toEqual({ reason: "usage_limit" });
  });

  test("each tool's stop reason maps to one of the stable reasons", () => {
    expect(stopReason("rate_limit")).toBe("usage_limit");
    expect(stopReason("billing_error")).toBe("billing");
    expect(stopReason("authentication_failed")).toBe("auth");
    expect(stopReason("server_error")).toBe("server_error");
    expect(stopReason("max_output_tokens")).toBe("out_of_tokens");
    expect(stopReason("MAX_TOKEN_BUDGET_EXCEEDED")).toBe("out_of_tokens");
    expect(stopReason("ERROR")).toBe("other");
    expect(stopReason("error")).toBe("other");
    expect(stopReason("something new")).toBe("other");
  });

  test("bees handoff --dry-run shows the text and what was left out", () => {
    const root = beesRepo();
    handleClaudeHook("UserPromptSubmit", { session_id: "s1", cwd: root, prompt: "use token ghp_abcdefghijklmnopqrstuvwxyz123456" });
    const out = previewHandoff(root, "codex");
    expect(out).toContain("What Codex would receive");
    expect(out).toContain("values masked in this text: 1");
    expect(out).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz123456");
  });
});

describe("phase 5: format and open", () => {
  test("the published schema matches the code, and bees export follows it", () => {
    const root = beesRepo();
    const file = JSON.parse(readFileSync(join(import.meta.dir, "..", "schema", "handoff-v1.schema.json"), "utf8"));
    expect(file).toEqual(JSON.parse(JSON.stringify(HANDOFF_SCHEMA)));
    handleClaudeHook("UserPromptSubmit", { session_id: "s1", cwd: root, prompt: "hello" });
    const out = exportHandoff(root);
    expect(out.format).toBe("agentbees-handoff");
    expect(out.records[0]!.kind).toBe("prompt");
  });

  test("each tool opens with its documented command line", () => {
    expect(openCommand("codex", "m")).toEqual({ cmd: "codex", args: ["m"] });
    expect(openCommand("gemini-cli", "m")).toEqual({ cmd: "gemini", args: ["-i", "m"] });
    expect(openCommand("antigravity", "m")).toEqual({ cmd: "agy", args: ["-i", "m"] });
    expect(openCommand("kiro", "m")).toEqual({ cmd: "kiro-cli", args: ["chat", "m"] });
    expect(openCommand("nope", "m")).toBeNull();
  });
});

describe("phase 0 and 8: stats and import", () => {
  test("handoffs are counted when a session starts after another tool or machine", () => {
    const r = (seq: number, tool: string, session: string, machine = "m1") =>
      ({ v: 1, seq, ts: `2026-12-1${seq}T10:00:00Z`, tool, session, machine, agent: "main", kind: "session_start", summary: "", prev: "" }) as ChangeRecord;
    const h = handoffsIn([r(1, "claude-code", "a"), r(2, "codex", "b"), r(3, "codex", "c", "m2"), r(4, "codex", "d", "m2")]);
    expect(h.map((x) => `${x.from}>${x.to}${x.machineSwitch ? "*" : ""}`)).toEqual(["claude-code>codex", "codex>codex*"]);
  });

  test("past Claude Code and Codex sessions are imported read-only", () => {
    const root = beesRepo();
    const home = mkdtempSync(join(tmpdir(), "bees-home-"));
    process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
    process.env.CODEX_HOME = join(home, ".codex");
    const claudeDir = join(home, ".claude", "projects", root.replace(/[^A-Za-z0-9]/g, "-"));
    mkdirSync(claudeDir, { recursive: true });
    writeFileSync(
      join(claudeDir, "sess-1.jsonl"),
      jsonl({ type: "user", message: { role: "user", content: "add login" } }, { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Login added." }] } }),
    );
    const codexDir = join(home, ".codex", "sessions", "2026", "12", "14");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, "rollout-x.jsonl"),
      jsonl(
        { type: "session_meta", payload: { id: "cx-1", cwd: root } },
        { type: "event_msg", payload: { type: "user_message", message: "add logout" } },
        { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Logout added." }] } },
      ),
    );
    try {
      expect(importSessions(root, "claude-code", { dryRun: true }).message).toContain("sess-1");
      expect(records(root)).toHaveLength(0);
      expect(importSessions(root, "claude-code", { latest: true }).ok).toBe(true);
      expect(importSessions(root, "codex", {}).ok).toBe(true);
      expect(kinds(root, "reply").map((r) => r.text)).toEqual(["Login added.", "Logout added."]);
      expect(importSessions(root, "cursor", {}).ok).toBe(false);
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
      delete process.env.CODEX_HOME;
    }
  });
});

describe("Claude Code task tools", () => {
  test("each session's TaskCreate list starts fresh, uses the short subject, and ToolSearch is not logged", () => {
    const root = beesRepo();
    const create = (session: string, id: string, subject: string) =>
      handleClaudeHook("PostToolUse", { session_id: session, cwd: root, tool_name: "TaskCreate", tool_input: { subject, description: `A long description of ${subject}` }, tool_response: { task: { id } } });
    create("s1", "1", "Write tests");
    create("s1", "2", "Update docs");
    handleClaudeHook("PostToolUse", { session_id: "s1", cwd: root, tool_name: "ToolSearch", tool_input: { query: "select:TaskCreate" } });
    create("s2", "1", "Check rounding");
    handleClaudeHook("PostToolUse", { session_id: "s2", cwd: root, tool_name: "TaskUpdate", tool_input: { taskId: "1", status: "completed" } });
    const plans = kinds(root, "plan");
    expect(plans.at(-1)!.text).toBe("[x] Check rounding");
    expect(plans[1]!.text).toBe("[ ] Write tests\n[ ] Update docs");
    expect(records(root).some((r) => r.summary.includes("ToolSearch"))).toBe(false);
  });
});

describe("AI-DLC plan", () => {
  const STATE = `# AI-DLC State Tracking
## Current Status
- **Current Stage**: Code Generation

## Stage Progress
<!-- Checkbox states -->

### INCEPTION PHASE
- [x] requirements-analysis — EXECUTE
- [ ] reverse-engineering — SKIP
- [?] units-generation — EXECUTE

### CONSTRUCTION PHASE
- [-] code-generation — EXECUTE
- [ ] build-and-test — EXECUTE
`;

  function aidlcRepo(): { root: string; dir: string } {
    const root = beesRepo();
    const dir = join(root, "aidlc", "spaces", "default", "intents", "251210-inventory-api");
    mkdirSync(join(dir, "construction", "u1-core", "code-generation"), { recursive: true });
    mkdirSync(join(dir, "construction", "u2-api", "code-generation"), { recursive: true });
    mkdirSync(join(dir, "inception", "requirements-analysis"), { recursive: true });
    writeFileSync(join(dir, "aidlc-state.md"), STATE);
    writeFileSync(join(dir, "inception", "requirements-analysis", "requirements.md"), "# Requirements");
    writeFileSync(join(dir, "inception", "requirements-analysis", "requirements-analysis-questions.md"), "# Q");
    writeFileSync(join(dir, "construction", "u1-core", "code-generation", "code-generation-plan.md"), "- [x] Old step\n");
    writeFileSync(join(dir, "construction", "u2-api", "code-generation", "code-generation-plan.md"), "- [x] Scaffold\n- [ ] Write handlers\n  - [ ] GET /items\n- [ ] Tests\n");
    return { root, dir };
  }

  test("stage checklist, the open step plan of the active unit, and documents travel in the handoff", () => {
    const { root } = aidlcRepo();
    const { store, state } = openStore(root);
    const ctx = buildContext(store, state, { tool: "codex", session: "x", budget: 20_000 });
    expect(ctx).toContain("## AI-DLC plan (1 of 4 stages done, unit u2-api)");
    expect(ctx).toContain("Done: requirements-analysis");
    expect(ctx).toContain("[?] units-generation (waiting for the person's approval)");
    expect(ctx).toContain("[-] code-generation (in progress)");
    expect(ctx).toContain("construction/u2-api/code-generation/code-generation-plan.md (1 of 4 done)");
    expect(ctx).toContain("- [ ] Write handlers  ← next");
    expect(ctx).toContain("  - [ ] GET /items");
    expect(ctx).toContain("inception/requirements-analysis/requirements.md");
    expect(ctx).not.toContain("requirements-analysis-questions.md");
    expect(ctx).not.toContain("Old step");
  });

  test("steps checked in the plan are logged once, and AI-DLC progress is a plan record for the board", () => {
    const { root, dir } = aidlcRepo();
    handleClaudeHook("SessionStart", { session_id: "s1", cwd: root, source: "startup" });
    writeFileSync(join(dir, "construction", "u2-api", "code-generation", "code-generation-plan.md"), "- [x] Scaffold\n- [x] Write handlers\n  - [ ] GET /items\n- [ ] Tests\n");
    handleClaudeHook("PostToolUse", { session_id: "s1", cwd: root, tool_name: "Bash", tool_input: { command: "bun test" } });
    handleClaudeHook("PostToolUse", { session_id: "s1", cwd: root, tool_name: "Bash", tool_input: { command: "bun test" } });
    const steps = kinds(root, "audit").filter((r) => r.summary.startsWith("Step done"));
    expect(steps.map((r) => r.summary)).toEqual(["Step done (u2-api code-generation): Write handlers"]);
    const plan = kinds(root, "plan").at(-1)!;
    expect(plan.tool).toBe("aidlc");
    expect(plan.summary).toBe("AI-DLC: 1 of 4 stages · now units-generation (awaiting approval) · u2-api code-generation: 2 of 4 steps");
    expect(plan.progress).toEqual({ spec: "251210-inventory-api", done: 1, total: 4 });
    // The agent's own task list section ignores AI-DLC's record.
    const { store, state } = openStore(root);
    expect(buildContext(store, state, { tool: "codex", session: "x", budget: 20_000 })).not.toContain("## Plan (");
  });
});
