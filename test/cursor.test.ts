import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CursorHookInput, handleCursorHook } from "../src/cursor.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { handleKiroHook } from "../src/kiro.ts";
import { cursorHooksInstalled, doctor, initRepo, installCursor } from "../src/init.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

const cur = (event: string, input: CursorHookInput) => handleCursorHook(event, input);

describe("Cursor hooks", () => {
  test("do nothing in a repo without AgentBees", () => {
    const root = makeRepo({});
    expect(cur("sessionStart", { conversation_id: "c1", workspace_roots: [root] })).toBeUndefined();
    expect(existsSync(join(root, ".bees"))).toBe(false);
  });

  test("sessionStart returns additional_context", () => {
    const root = beesRepo();
    const out = JSON.parse(cur("sessionStart", { conversation_id: "c1", workspace_roots: [root], source: "startup" })!);
    expect(out.additional_context).toContain(`intent ${INTENT}`);
    expect(new Store(root, INTENT).lock()?.tool).toBe("cursor");
  });

  test("postToolUse logs edits, shell and sub-agents; failures are marked; reads skipped", () => {
    const root = beesRepo();
    writeFileSync(join(root, "a.ts"), "x\n");
    cur("postToolUse", { conversation_id: "c1", workspace_roots: [root], tool_name: "Read", tool_input: { file_path: join(root, "a.ts") } });
    cur("postToolUse", { conversation_id: "c1", workspace_roots: [root], tool_name: "StrReplace", tool_input: { path: join(root, "a.ts") } });
    cur("postToolUse", { conversation_id: "c1", workspace_roots: [root], tool_name: "Shell", tool_input: { command: "export SECRET=hunter2hunter2 && bun test" } });
    cur("postToolUseFailure", { conversation_id: "c1", workspace_roots: [root], tool_name: "Write", tool_input: { file_path: join(root, "b.ts") } });
    cur("postToolUse", { conversation_id: "c1", workspace_roots: [root], tool_name: "Task", tool_input: { subagent_type: "reviewer", description: "Review Unit 2" } });
    const records = new Store(root, INTENT).records();
    expect(records.map((r) => r.summary)).toEqual([
      "StrReplace a.ts",
      "$ export SECRET=**** && bun test",
      "Write b.ts (failed)",
      "Sub-agent reviewer: Review Unit 2",
    ]);
    expect(records[0]!.files![0]!.after).toMatch(/^[0-9a-f]{8}$/);
    expect(records[2]!.files).toBeUndefined();
  });

  test("stop sends one followup_message when the brief is due", () => {
    const root = beesRepo();
    for (let i = 0; i < 5; i++) cur("postToolUse", { conversation_id: "c1", workspace_roots: [root], tool_name: "Shell", tool_input: { command: `s${i}` } });
    const out = JSON.parse(cur("stop", { conversation_id: "c1", workspace_roots: [root] })!);
    expect(out.followup_message).toContain("bees_save_handoff");
    new Store(root, INTENT).saveBrief({ where: "w", next: "n" }, { tool: "cursor", session: "c1", source: "agent" });
    expect(cur("stop", { conversation_id: "c1", workspace_roots: [root] })).toBeUndefined();
  });

  test("sessionEnd releases the lock and rebuilds a brief", () => {
    const root = beesRepo();
    cur("sessionStart", { conversation_id: "c1", workspace_roots: [root] });
    cur("sessionEnd", { conversation_id: "c1", workspace_roots: [root], reason: "user_close" });
    const store = new Store(root, INTENT);
    expect(store.lock()).toBeNull();
    expect(store.brief()?.meta.source).toBe("rebuilt");
  });

  test("Cursor to Kiro: Kiro starts from Cursor's brief", () => {
    const root = beesRepo();
    cur("sessionStart", { conversation_id: "c1", workspace_roots: [root] });
    new Store(root, INTENT).saveBrief(
      { where: "API designed in Cursor", decisions: "- Cursor pagination", next: "Write tests" },
      { tool: "cursor", session: "c1", source: "agent" },
    );
    cur("sessionEnd", { conversation_id: "c1", workspace_roots: [root], reason: "exit" });
    const out = handleKiroHook("UserPromptSubmit", { session_id: "k1", cwd: root, prompt: "continue" })!;
    expect(out).toContain("Brief written in Cursor");
    expect(out).toContain("Write tests");
  });
});

describe("bees init --cursor", () => {
  test("merges user-level hooks and MCP, keeps the person's own, safe to run twice", () => {
    const home = mkdtempSync(join(tmpdir(), "cursor-home-"));
    process.env.BEES_CURSOR_HOME = home;
    writeFileSync(join(home, "hooks.json"), JSON.stringify({ version: 1, hooks: { stop: [{ command: "say done" }] } }));
    writeFileSync(join(home, "mcp.json"), JSON.stringify({ mcpServers: { linear: { url: "x" } } }));
    const launch = { command: "/usr/bin/bun", args: ["/opt/bees/src/bees.ts"], shell: "/usr/bin/bun /opt/bees/src/bees.ts" };
    installCursor(launch);
    installCursor(launch);
    const hooks = JSON.parse(readFileSync(join(home, "hooks.json"), "utf8"));
    expect(hooks.version).toBe(1);
    expect(hooks.hooks.stop).toEqual([{ command: "say done" }, { command: "/usr/bin/bun /opt/bees/src/bees.ts hook cursor stop", loop_limit: 1 }]);
    expect(hooks.hooks.sessionStart).toHaveLength(1);
    const mcp = JSON.parse(readFileSync(join(home, "mcp.json"), "utf8"));
    expect(Object.keys(mcp.mcpServers)).toEqual(["linear", "bees"]);
    expect(cursorHooksInstalled()).toHaveLength(7);
    delete process.env.BEES_CURSOR_HOME;
  });

  test("doctor flags a Cursor repo without the hooks, and init --cursor fixes it", () => {
    const home = mkdtempSync(join(tmpdir(), "cursor-home-"));
    process.env.BEES_CURSOR_HOME = home;
    const root = makeRepo({});
    mkdirSync(join(root, ".cursor"), { recursive: true });
    initRepo(root, { claude: true, mcp: true });
    expect(doctor(root).ok).toBe(false);
    initRepo(root, { claude: true, mcp: true, cursor: true });
    expect(doctor(root).ok).toBe(true);
    delete process.env.BEES_CURSOR_HOME;
  });
});
