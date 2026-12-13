import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { handleClaudeHook } from "../src/claude.ts";
import { handoff, openStore } from "../src/handoff.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo, writeState } from "./helpers.ts";

const start = (session: string) => handleClaudeHook("SessionStart", { session_id: session, source: "startup" });
const context = (out: string | undefined) => JSON.parse(out!).hookSpecificOutput.additionalContext as string;

describe("Claude Code hooks", () => {
  test("SessionStart injects the handoff and takes the lock", () => {
    makeRepo({});
    const out = start("s1");
    const parsed = JSON.parse(out!);
    expect(parsed.hookSpecificOutput.hookEventName).toBe("SessionStart");
    expect(context(out)).toContain(`intent ${INTENT}`);
    expect(context(out)).toContain("Code Generation");
    expect(openStore(process.env.BEES_ROOT!).store.lock()?.session).toBe("s1");
  });

  test("PostToolUse logs edits and commands, skips reads, masks secrets", () => {
    const root = makeRepo({});
    writeFileSync(join(root, "app.ts"), "export const x = 1;\n");
    handleClaudeHook("PostToolUse", { session_id: "s1", tool_name: "Read", tool_input: { file_path: join(root, "app.ts") } });
    handleClaudeHook("PostToolUse", { session_id: "s1", tool_name: "Edit", tool_input: { file_path: join(root, "app.ts") } });
    handleClaudeHook("PostToolUse", {
      session_id: "s1",
      tool_name: "Bash",
      tool_input: { command: "curl -H 'Authorization: Bearer abcdef123456789' https://api" },
    });
    handleClaudeHook("PostToolUse", {
      session_id: "s1",
      tool_name: "Task",
      tool_input: { subagent_type: "aidlc-developer-agent", description: "Write handlers" },
    });
    const records = new Store(root, INTENT).records();
    expect(records.map((r) => r.kind)).toEqual(["file_edit", "command", "command"]);
    expect(records[0]!.files![0]!.path).toBe("app.ts");
    expect(records[0]!.files![0]!.after).toMatch(/^[0-9a-f]{8}$/);
    expect(records[0]!.stage).toBe("code-generation");
    expect(records[1]!.summary).not.toContain("abcdef123456789");
    expect(records[2]!.agent).toBe("aidlc-developer-agent");
  });

  test("a new AI-DLC stage is logged as a stage move", () => {
    const root = makeRepo({});
    handleClaudeHook("PostToolUse", { session_id: "s1", tool_name: "Bash", tool_input: { command: "ls" } });
    writeState(root, { stage: "Build and Test" });
    handleClaudeHook("PostToolUse", { session_id: "s1", tool_name: "Bash", tool_input: { command: "bun test" } });
    const kinds = new Store(root, INTENT).records().map((r) => `${r.kind}:${r.stage}`);
    expect(kinds).toEqual(["command:code-generation", "stage_move:build-and-test", "command:build-and-test"]);
  });

  test("Stop asks once for a brief when enough changes are unbriefed, never twice in a row", () => {
    makeRepo({});
    for (let i = 0; i < 5; i++) {
      handleClaudeHook("PostToolUse", { session_id: "s1", tool_name: "Bash", tool_input: { command: `step ${i}` } });
    }
    const out = handleClaudeHook("Stop", { session_id: "s1" });
    expect(JSON.parse(out!)).toMatchObject({ decision: "block" });
    expect(JSON.parse(out!).reason).toContain("bees_save_handoff");
    expect(handleClaudeHook("Stop", { session_id: "s1", stop_hook_active: true })).toBeUndefined();
  });

  test("Stop stays quiet below the threshold once a brief exists", () => {
    const root = makeRepo({});
    const store = new Store(root, INTENT);
    store.saveBrief({ where: "w", next: "n" }, { tool: "claude-code", session: "s1", source: "agent" });
    handleClaudeHook("PostToolUse", { session_id: "s1", tool_name: "Bash", tool_input: { command: "ls" } });
    expect(handleClaudeHook("Stop", { session_id: "s1" })).toBeUndefined();
  });

  test("SessionEnd releases the lock and rebuilds a brief when there is none", () => {
    const root = makeRepo({});
    start("s1");
    handleClaudeHook("PostToolUse", { session_id: "s1", tool_name: "Write", tool_input: { file_path: join(root, "a.ts") } });
    handleClaudeHook("SessionEnd", { session_id: "s1", reason: "exit" });
    const store = new Store(root, INTENT);
    expect(store.lock()).toBeNull();
    const brief = store.brief()!;
    expect(brief.meta.source).toBe("rebuilt");
    expect(brief.body).toContain("a.ts");
    expect(brief.body).toContain("Build and Test");
  });
});

describe("handoff across tools", () => {
  test("a second tool sees the first tool's brief and later changes", () => {
    const root = makeRepo({});
    const store = new Store(root, INTENT);
    store.append({ tool: "kiro", session: "k1", agent: "main", kind: "command", summary: "Planned Unit 2" });
    store.saveBrief(
      { where: "Unit 2 plan approved", decisions: "- Paginate with cursors", next: "Implement GET /items" },
      { tool: "kiro", session: "k1", source: "agent" },
    );
    store.append({ tool: "kiro", session: "k1", agent: "main", kind: "file_edit", summary: "Edit src/items.ts" });
    const ctx = context(start("claude-1"));
    expect(ctx).toContain("Brief written in Kiro");
    expect(ctx).toContain("Paginate with cursors");
    expect(ctx).toContain("Edit src/items.ts");
    expect(ctx).toContain("1 change since the brief");
  });

  test("the handoff hides session starts but keeps session ends", () => {
    const root = makeRepo({});
    const store = new Store(root, INTENT);
    store.saveBrief({ where: "w", next: "n" }, { tool: "kiro", session: "k1", source: "agent" });
    store.append({ tool: "kiro", session: "k1", agent: "main", kind: "session_start", summary: "Session first prompt in Kiro" });
    store.append({ tool: "kiro", session: "k1", agent: "main", kind: "command", summary: "$ bun test" });
    store.append({ tool: "kiro", session: "k1", agent: "main", kind: "session_end", summary: "Kiro session ended" });
    const ctx = context(start("claude-1"));
    expect(ctx).not.toContain("Session first prompt in Kiro");
    expect(ctx).not.toContain("Session startup in Claude Code");
    expect(ctx).toContain("$ bun test");
    expect(ctx).toContain("Kiro session ended");
    expect(ctx).toContain("2 changes since the brief");
  });

  test("warns when another live session still holds the lock", () => {
    const root = makeRepo({});
    new Store(root, INTENT).takeLock("kiro", "k1");
    expect(context(start("claude-1"))).toContain("still open in Kiro");
  });

  test("bees handoff refuses during a pending review", () => {
    const root = makeRepo({ status: "Awaiting review" });
    const result = handoff(root, "codex", { rebuild: false });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("review");
  });

  test("bees handoff releases the lock and keeps the agent's notes when rebuilding", () => {
    const root = makeRepo({});
    const store = new Store(root, INTENT);
    store.takeLock("claude-code", "c1");
    store.saveBrief({ where: "w", decisions: "- Keep REST", next: "n" }, { tool: "claude-code", session: "c1", source: "agent" });
    store.append({ tool: "claude-code", session: "c1", agent: "main", kind: "command", summary: "$ bun test" });
    const result = handoff(root, "codex", { rebuild: true });
    expect(result.ok).toBe(true);
    expect(store.lock()).toBeNull();
    expect(store.brief()!.body).toContain("Keep REST");
    expect(result.message).toContain("aidlc config --harness codex");
  });

  test("without AI-DLC, work goes under the default intent", () => {
    makeRepo();
    expect(context(start("s1"))).toContain("intent default");
  });

  test("session end refreshes an automatic brief when the session did work, and keeps an agent's brief", () => {
    const root = makeRepo({});
    const run = (session: string, prompt?: string) => {
      handleClaudeHook("SessionStart", { session_id: session, cwd: root, source: "startup" });
      if (prompt) handleClaudeHook("UserPromptSubmit", { session_id: session, cwd: root, prompt });
      handleClaudeHook("SessionEnd", { session_id: session, cwd: root, reason: "exit" });
    };
    const store = () => new Store(root, INTENT);
    run("s1", "first task");
    const first = store().brief()!;
    expect(first.meta.source).toBe("rebuilt");
    run("s2"); // nothing done: the brief stays
    expect(store().brief()!.meta.covers_seq).toBe(first.meta.covers_seq);
    run("s3", "second task");
    const second = store().brief()!;
    expect(second.meta.covers_seq).toBeGreaterThan(first.meta.covers_seq);
    expect(second.body).toContain("second task");
    store().saveBrief({ where: "Agent notes: halfway through", next: "Finish" }, { tool: "claude-code", session: "s3", source: "agent" });
    run("s4", "third task");
    expect(store().brief()!.meta.source).toBe("agent");
    expect(store().brief()!.body).toContain("Agent notes: halfway through");
  });
});
