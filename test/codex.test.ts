import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleClaudeHook } from "../src/claude.ts";
import { type CodexHookInput, handleCodexHook, patchTargets } from "../src/codex.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { codexHooksInstalled, doctor, initRepo, installCodex } from "../src/init.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

/** A repo where AgentBees is set up (Codex hooks are user-level and need .bees/config.json to act). */
function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

function codex(event: string, input: CodexHookInput): string | undefined {
  return handleCodexHook(event, input, JSON.stringify(input));
}

const PATCH = [
  "*** Begin Patch",
  "*** Add File: src/items/new.ts",
  "+export const a = 1;",
  "*** Update File: src/items/handler.ts",
  "@@",
  "-old",
  "+new",
  "*** Delete File: src/old.ts",
  "*** Update File: src/a.ts",
  "*** Move to: src/b.ts",
  "*** End Patch",
].join("\n");

describe("Codex hooks", () => {
  test("do nothing in a repo without AgentBees", () => {
    const root = makeRepo({});
    expect(codex("SessionStart", { session_id: "x1", source: "startup" })).toBeUndefined();
    codex("PostToolUse", { session_id: "x1", tool_name: "Bash", tool_input: { command: ["ls"] } });
    expect(existsSync(join(root, ".bees"))).toBe(false);
  });

  test("read file paths out of apply_patch", () => {
    expect(patchTargets(PATCH)).toEqual([
      { kind: "Add", path: "src/items/new.ts" },
      { kind: "Update", path: "src/items/handler.ts" },
      { kind: "Delete", path: "src/old.ts" },
      { kind: "Update", path: "src/a.ts" },
      { kind: "Move", path: "src/b.ts" },
    ]);
    const root = beesRepo();
    mkdirSync(join(root, "src", "items"), { recursive: true });
    writeFileSync(join(root, "src", "items", "handler.ts"), "new\n");
    codex("PostToolUse", { session_id: "x1", turn_id: "t1", tool_name: "apply_patch", tool_input: { command: PATCH } });
    const [record] = new Store(root, INTENT).records();
    expect(record!.kind).toBe("file_edit");
    expect(record!.summary).toContain("add src/items/new.ts");
    expect(record!.summary).toContain("delete src/old.ts");
    expect(record!.files!.map((f) => f.path)).toEqual(["src/items/new.ts", "src/items/handler.ts", "src/a.ts", "src/b.ts"]);
    expect(record!.files![1]!.after).toMatch(/^[0-9a-f]{8}$/);
  });

  test("log shell commands, plan steps, questions and sub-agents; skip shell-applied patches", () => {
    const root = beesRepo();
    codex("PostToolUse", { session_id: "x1", turn_id: "t1", tool_name: "Bash", tool_input: { command: ["bun", "test"] } });
    codex("PostToolUse", { session_id: "x1", turn_id: "t2", tool_name: "Bash", tool_input: { command: "apply_patch <<'EOF'\n..." } });
    codex("PostToolUse", {
      session_id: "x1",
      turn_id: "t3",
      tool_name: "update_plan",
      tool_input: { plan: [{ step: "Design", status: "completed" }, { step: "Write handlers", status: "in_progress" }] },
    });
    codex("PostToolUse", { session_id: "x1", turn_id: "t4", tool_name: "request_user_input", tool_input: {} });
    codex("PostToolUse", {
      session_id: "x1",
      turn_id: "t5",
      tool_name: "spawn_agent",
      tool_input: { agent_type: "aidlc-developer-agent", message: "Build Unit 2" },
    });
    const records = new Store(root, INTENT).records();
    expect(records.map((r) => `${r.kind}|${r.summary}`)).toEqual([
      "command|$ bun test",
      "plan|Plan: 1 of 2 done · now: Write handlers",
      "question|Asked the person a question",
      "command|Sub-agent aidlc-developer-agent: Build Unit 2",
    ]);
    expect(records.every((r) => r.tool === "codex")).toBe(true);
    expect(records[3]!.agent).toBe("aidlc-developer-agent");
  });

  test("a delivery Codex sends twice is logged once", () => {
    const root = beesRepo();
    const call = { session_id: "x1", turn_id: "t1", tool_name: "Bash", tool_input: { command: "bun test" } };
    codex("PostToolUse", call);
    codex("PostToolUse", call);
    const first = codex("SessionStart", { session_id: "x2", source: "startup" });
    const second = codex("SessionStart", { session_id: "x2", source: "startup" });
    expect(JSON.parse(second!).hookSpecificOutput.additionalContext).toBe(JSON.parse(first!).hookSpecificOutput.additionalContext);
    const kinds = new Store(root, INTENT).records().map((r) => r.kind);
    expect(kinds).toEqual(["command", "session_start"]);
  });

  test("a new Codex session closes the previous Codex session (Codex has no SessionEnd)", () => {
    const root = beesRepo();
    codex("SessionStart", { session_id: "x1", source: "startup" });
    codex("PostToolUse", { session_id: "x1", turn_id: "t1", tool_name: "Bash", tool_input: { command: "bun test" } });
    const out = codex("SessionStart", { session_id: "x2", source: "startup" });
    const store = new Store(root, INTENT);
    expect(store.lock()?.session).toBe("x2");
    expect(store.brief()?.meta.source).toBe("rebuilt");
    expect(JSON.parse(out!).hookSpecificOutput.additionalContext).not.toContain("WARNING");
  });

  test("a live Claude Code session is not closed: Codex warns instead", () => {
    const root = beesRepo();
    new Store(root, INTENT).takeLock("claude-code", "c1");
    const out = codex("SessionStart", { session_id: "x1", source: "startup" });
    expect(JSON.parse(out!).hookSpecificOutput.additionalContext).toContain("still open in Claude Code");
  });

  test("Stop asks for a brief the same way as in Claude Code", () => {
    beesRepo();
    for (let i = 0; i < 5; i++) {
      codex("PostToolUse", { session_id: "x1", turn_id: `t${i}`, tool_name: "Bash", tool_input: { command: `step ${i}` } });
    }
    expect(JSON.parse(codex("Stop", { session_id: "x1" })!)).toMatchObject({ decision: "block" });
    expect(codex("Stop", { session_id: "x1", stop_hook_active: true })).toBeUndefined();
  });

  test("Claude Code to Codex: Codex starts with Claude's brief and later changes", () => {
    const root = beesRepo();
    handleClaudeHook("SessionStart", { session_id: "c1", source: "startup" });
    new Store(root, INTENT).saveBrief(
      { where: "Unit 2 plan approved", decisions: "- Cursor pagination", next: "Implement GET /items" },
      { tool: "claude-code", session: "c1", source: "agent" },
    );
    handleClaudeHook("PostToolUse", { session_id: "c1", tool_name: "Bash", tool_input: { command: "bun test items" } });
    handleClaudeHook("SessionEnd", { session_id: "c1", reason: "exit" });
    const ctx = JSON.parse(codex("SessionStart", { session_id: "x1", source: "startup" })!).hookSpecificOutput.additionalContext;
    expect(ctx).toContain("Brief written in Claude Code");
    expect(ctx).toContain("Cursor pagination");
    expect(ctx).toContain("$ bun test items");
    expect(ctx).not.toContain("WARNING");
  });
});

describe("bees init --codex", () => {
  test("installs user-level hooks and MCP, keeps the person's own, and is safe to run twice", () => {
    const home = mkdtempSync(join(tmpdir(), "codex-home-"));
    process.env.CODEX_HOME = home;
    writeFileSync(
      join(home, "hooks.json"),
      JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "notify-me" }] }] } }),
    );
    writeFileSync(join(home, "config.toml"), 'model = "gpt-5"\n[mcp_servers.other]\ncommand = "x"');
    const launch = { command: "/usr/bin/bun", args: ["/opt/bees/src/bees.ts"], shell: "/usr/bin/bun /opt/bees/src/bees.ts" };
    installCodex(launch);
    installCodex(launch);
    const hooks = JSON.parse(readFileSync(join(home, "hooks.json"), "utf8")).hooks;
    expect(hooks.Stop.flatMap((g: any) => g.hooks.map((h: any) => h.command))).toEqual([
      "notify-me",
      "/usr/bin/bun /opt/bees/src/bees.ts hook codex Stop",
    ]);
    expect(hooks.SessionEnd).toBeUndefined();
    expect(hooks.PostToolUse[0].matcher).toBeUndefined();
    const config = readFileSync(join(home, "config.toml"), "utf8");
    expect(config.startsWith('model = "gpt-5"\n[mcp_servers.other]\ncommand = "x"\n')).toBe(true);
    expect(config.match(/\[mcp_servers\.bees\]/g)).toHaveLength(1);
    expect(config).toContain('args = ["/opt/bees/src/bees.ts", "mcp", "--tool", "codex"]');
    expect(existsSync(join(home, "config.toml.bees-backup"))).toBe(true);
    expect(codexHooksInstalled()).toEqual(["SessionStart", "UserPromptSubmit", "PostToolUse", "PreCompact", "PostCompact", "Stop"]);
    delete process.env.CODEX_HOME;
  });

  test("doctor flags a Codex repo without the Codex hooks, and init --codex fixes it", () => {
    const home = mkdtempSync(join(tmpdir(), "codex-home-"));
    process.env.CODEX_HOME = home;
    const root = makeRepo({});
    mkdirSync(join(root, ".codex"), { recursive: true });
    initRepo(root, { claude: true, mcp: true });
    expect(doctor(root).ok).toBe(false);
    initRepo(root, { claude: true, mcp: true, codex: true });
    const report = doctor(root);
    expect(report.ok).toBe(true);
    expect(report.lines.join("\n")).toContain("Codex hooks installed");
    delete process.env.CODEX_HOME;
  });
});
