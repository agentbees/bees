import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleCodexHook } from "../src/codex.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { doctor, initRepo, kiroHooksInstalled } from "../src/init.ts";
import { handleKiroHook, KIRO_POST_TOOL_MATCHER, type KiroHookInput, pathFromProse } from "../src/kiro.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

const kiro = (event: string, input: KiroHookInput) => handleKiroHook(event, input);

describe("Kiro hooks", () => {
  test("SessionStart prints the handoff as plain text (Kiro's context channel)", () => {
    beesRepo();
    const out = kiro("SessionStart", { session_id: "k1", hook_event_name: "SessionStart" })!;
    expect(out.startsWith("[AgentBees handoff]")).toBe(true);
    expect(() => JSON.parse(out)).toThrow();
  });

  test("the first prompt of an unseen session starts it (Kiro IDE skips SessionStart); later prompts stay quiet", () => {
    const root = beesRepo();
    const first = kiro("UserPromptSubmit", { session_id: "k1", prompt: "continue" });
    expect(first).toContain("[AgentBees handoff]");
    expect(new Store(root, INTENT).lock()?.tool).toBe("kiro");
    expect(kiro("UserPromptSubmit", { session_id: "k1", prompt: "next" })).toBeUndefined();
    const starts = new Store(root, INTENT).records().filter((r) => r.kind === "session_start");
    expect(starts).toHaveLength(1);
  });

  test("SessionStart and the first prompt firing together inject the handoff once (seen live in Kiro IDE)", () => {
    const root = beesRepo();
    const first = kiro("UserPromptSubmit", { session_id: "k1", prompt: "go" });
    const second = kiro("SessionStart", { session_id: "k1" });
    expect(first).toContain("[AgentBees handoff]");
    expect(second).toBeUndefined();
    const reversed = kiro("SessionStart", { session_id: "k2" });
    expect(reversed).toContain("[AgentBees handoff]");
    expect(kiro("UserPromptSubmit", { session_id: "k2", prompt: "go" })).toBeUndefined();
    // k1 start, k1 prompt, k1 end (closed when k2 started), k2 start, k2 prompt: no duplicate starts.
    const store = new Store(root, INTENT);
    expect(store.verify()).toMatchObject({ ok: true, count: 5 });
    expect(store.records().filter((r) => r.kind === "session_start").map((r) => r.session)).toEqual(["k2"]);
  });

  test("a later prompt reminds the agent to save the brief when it is due", () => {
    beesRepo();
    kiro("SessionStart", { session_id: "k1" });
    for (let i = 0; i < 5; i++) kiro("PostToolUse", { session_id: "k1", tool_name: "execute_bash", tool_input: { command: `step ${i}` } });
    expect(kiro("UserPromptSubmit", { session_id: "k1", prompt: "go" })).toContain("bees_save_handoff");
  });

  test("reads the written path from the result text when Kiro leaves the input empty", () => {
    expect(pathFromProse("Created the src/items/new.ts file.")).toBe("src/items/new.ts");
    expect(pathFromProse("Replaced text in src/items/handler.ts")).toBe("src/items/handler.ts");
    expect(pathFromProse("Appended the text to the notes.md file.")).toBe("notes.md");
    const root = beesRepo();
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "a.ts"), "x\n");
    kiro("PostToolUse", { session_id: "k1", tool_name: "str_replace", tool_input: {}, tool_response: "Replaced text in src/a.ts" });
    kiro("PostToolUse", { session_id: "k1", tool_name: "fs_write", tool_input: { path: join(root, "src", "b.ts"), text: "y" } });
    kiro("PostToolUse", { session_id: "k1", tool_name: "fs_read", tool_input: { path: "src/a.ts" } });
    const records = new Store(root, INTENT).records();
    expect(records.map((r) => r.summary)).toEqual(["str_replace src/a.ts", "fs_write src/b.ts"]);
    expect(records[0]!.files![0]!.after).toMatch(/^[0-9a-f]{8}$/);
  });

  test("logs shell commands (with exit code) and sub-agents; copes with an empty shell input", () => {
    const root = beesRepo();
    kiro("PostToolUse", { session_id: "k1", tool_name: "execute_bash", tool_input: { command: "bun test" }, tool_response: "Output:\nfail\n\nExit Code: 1" });
    kiro("PostToolUse", { session_id: "k1", tool_name: "execute_bash", tool_input: {}, tool_response: "Output:\nok\n\nExit Code: 0" });
    kiro("PostToolUse", { session_id: "k1", tool_name: "subagent_aidlc-developer-agent", tool_input: { prompt: "Build Unit 2" } });
    const records = new Store(root, INTENT).records();
    expect(records.map((r) => r.summary)).toEqual([
      "$ bun test (exit 1)",
      "Shell command (not reported by Kiro)",
      "Sub-agent aidlc-developer-agent: Build Unit 2",
    ]);
    expect(records[2]!.agent).toBe("aidlc-developer-agent");
  });

  test("Stop keeps a brief on disk; a new Kiro session closes the previous one", () => {
    const root = beesRepo();
    kiro("SessionStart", { session_id: "k1" });
    for (let i = 0; i < 5; i++) kiro("PostToolUse", { session_id: "k1", tool_name: "execute_bash", tool_input: { command: `s${i}` } });
    expect(kiro("Stop", { session_id: "k1" })).toBeUndefined();
    const store = new Store(root, INTENT);
    expect(store.brief()?.meta.source).toBe("rebuilt");
    kiro("UserPromptSubmit", { session_id: "k2", prompt: "hi" });
    expect(store.lock()?.session).toBe("k2");
  });

  test("the PostToolUse matcher excludes reads but not writes", () => {
    const matcher = new RegExp(KIRO_POST_TOOL_MATCHER);
    expect(matcher.test("fs_read")).toBe(false);
    expect(matcher.test("read_file")).toBe(false);
    expect(matcher.test("fs_write")).toBe(true);
    expect(matcher.test("execute_bash")).toBe(true);
    expect(matcher.test("subagent_aidlc-developer-agent")).toBe(true);
  });

  test("Kiro to Codex: Codex starts from the Kiro session's work", () => {
    const root = beesRepo();
    kiro("SessionStart", { session_id: "k1" });
    new Store(root, INTENT).saveBrief(
      { where: "Unit 2 plan approved in Kiro", decisions: "- DynamoDB single table", next: "Write handlers" },
      { tool: "kiro", session: "k1", source: "agent" },
    );
    new Store(root, INTENT).releaseLock("k1");
    const out = handleCodexHook("SessionStart", { session_id: "x1", source: "startup" }, '{"session_id":"x1"}');
    const ctx = JSON.parse(out!).hookSpecificOutput.additionalContext;
    expect(ctx).toContain("Brief written in Kiro");
    expect(ctx).toContain("DynamoDB single table");
  });
});

describe("bees init --kiro", () => {
  test("writes .kiro/hooks/agentbees.json beside AI-DLC's hooks, the MCP server, and keeps both safe", () => {
    const home = mkdtempSync(join(tmpdir(), "kiro-home-"));
    process.env.BEES_KIRO_HOME = home;
    mkdirSync(join(home, "settings"), { recursive: true });
    writeFileSync(join(home, "settings", "mcp.json"), JSON.stringify({ mcpServers: { context7: { url: "x" } } }));
    const root = makeRepo({});
    mkdirSync(join(root, ".kiro", "hooks"), { recursive: true });
    const aidlcHook = '{"version":"v1","hooks":[{"name":"aidlc-session-start","trigger":"SessionStart"}]}';
    writeFileSync(join(root, ".kiro", "hooks", "aidlc-session-start.json"), aidlcHook);
    initRepo(root, { claude: false, mcp: false });
    expect(doctor(root).ok).toBe(false);
    initRepo(root, { claude: false, mcp: false, kiro: true });
    initRepo(root, { claude: false, mcp: false, kiro: true });
    expect(readFileSync(join(root, ".kiro", "hooks", "aidlc-session-start.json"), "utf8")).toBe(aidlcHook);
    const file = JSON.parse(readFileSync(join(root, ".kiro", "hooks", "agentbees.json"), "utf8"));
    expect(file.version).toBe("v1");
    expect(file.hooks.map((h: any) => h.trigger)).toEqual(["SessionStart", "UserPromptSubmit", "PostToolUse", "Stop"]);
    expect(file.hooks[0].action.command.endsWith(" hook kiro SessionStart")).toBe(true);
    expect(kiroHooksInstalled(root)).toHaveLength(4);
    const mcp = JSON.parse(readFileSync(join(home, "settings", "mcp.json"), "utf8"));
    expect(Object.keys(mcp.mcpServers)).toEqual(["context7", "bees"]);
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toContain(".kiro/hooks/agentbees.json");
    expect(existsSync(join(home, "settings", "mcp.json.bees-backup"))).toBe(true);
    const report = doctor(root);
    expect(report.lines.join("\n")).toContain("Kiro hooks installed");
    delete process.env.BEES_KIRO_HOME;
  });
});
