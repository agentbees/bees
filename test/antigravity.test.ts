import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgyHookInput, handleAgyHook } from "../src/antigravity.ts";
import { handleClaudeHook } from "../src/claude.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { agyHooksInstalled, doctor, initRepo, installAgy } from "../src/init.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

const agy = (event: string, input: AgyHookInput) => handleAgyHook(event, input);
const injected = (out: string | undefined) => JSON.parse(out!).injectSteps[0].systemMessage.systemMessage as string;
const call = (root: string, name: string, args: Record<string, unknown>, error = ""): AgyHookInput => ({
  conversationId: "a1",
  workspacePaths: [root],
  cwd: join(root, "src"),
  hookEventName: "PostToolUse",
  toolCall: { id: "t", name, args },
  error,
});

describe("Antigravity CLI hooks", () => {
  test("do nothing in a repo without AgentBees, and PostToolUse still answers {}", () => {
    const root = makeRepo({});
    expect(agy("SessionStart", { conversationId: "a1", workspacePaths: [root] })).toBeUndefined();
    expect(agy("PostToolUse", call(root, "run_command", { CommandLine: "ls" }))).toBe("{}");
    expect(existsSync(join(root, ".bees"))).toBe(false);
  });

  test("SessionStart injects the handoff as a system message step", () => {
    const root = beesRepo();
    const out = JSON.parse(agy("SessionStart", { conversationId: "a1", workspacePaths: [root], hookEventName: "SessionStart" })!);
    expect(out.injectSteps).toHaveLength(1);
    expect(out.injectSteps[0].systemMessage.systemMessage).toContain(`intent ${INTENT}`);
    expect(new Store(root, INTENT).lock()?.tool).toBe("antigravity");
  });

  test("PostToolUse reads toolCall with PascalCase args; skips reads and the bees MCP server", () => {
    const root = beesRepo();
    writeFileSync(join(root, "items.ts"), "export {}\n");
    agy("PostToolUse", call(root, "read_file", { Path: join(root, "items.ts") }));
    agy("PostToolUse", call(root, "edit_file", { Path: join(root, "items.ts"), Target: "a", Replacement: "b" }));
    agy("PostToolUse", call(root, "write_file", { Path: join(root, "x.ts") }, "disk full"));
    agy("PostToolUse", call(root, "run_command", { CommandLine: "curl -H 'Authorization: Bearer abcdefgh12345678' api" }));
    agy("PostToolUse", call(root, "call_mcp_tool", { ServerName: "bees", ToolName: "bees_status" }));
    agy("PostToolUse", call(root, "call_mcp_tool", { ServerName: "github", ToolName: "create_pr" }));
    const records = new Store(root, INTENT).records();
    expect(records.map((r) => r.summary)).toEqual([
      "edit_file items.ts",
      "write_file x.ts (failed)",
      "$ curl -H 'Authorization: Bearer ****' api",
      "MCP github/create_pr",
    ]);
    expect(records[0]!.files![0]!.after).toMatch(/^[0-9a-f]{8}$/);
    expect(records.every((r) => r.tool === "antigravity")).toBe(true);
  });

  test("Stop keeps the agent going once with decision continue; continuationActive stops loops", () => {
    const root = beesRepo();
    for (let i = 0; i < 5; i++) agy("PostToolUse", call(root, "run_command", { CommandLine: `step ${i}` }));
    const out = JSON.parse(agy("Stop", { conversationId: "a1", workspacePaths: [root] })!);
    expect(out).toMatchObject({ decision: "continue" });
    expect(out.reason).toContain("bees_save_handoff");
    expect(agy("Stop", { conversationId: "a1", workspacePaths: [root], continuationActive: true })).toBeUndefined();
  });

  test("a new agy conversation closes the previous one (agy has no session end)", () => {
    const root = beesRepo();
    agy("SessionStart", { conversationId: "a1", workspacePaths: [root] });
    agy("PostToolUse", call(root, "run_command", { CommandLine: "bun test" }));
    agy("SessionStart", { conversationId: "a2", workspacePaths: [root] });
    const store = new Store(root, INTENT);
    expect(store.lock()?.session).toBe("a2");
    // The rebuilt brief covers (and archives) everything up to and including a1's end.
    const archived = require("node:fs")
      .readdirSync(store.archiveDir)
      .filter((f: string) => f.startsWith("events-"))
      .map((f: string) => readFileSync(join(store.archiveDir, f), "utf8"))
      .join("");
    expect(archived).toContain('"kind":"session_end"');
    expect(archived).toContain('"session":"a1"');
    expect(store.brief()?.meta.source).toBe("rebuilt");
  });

  test("Claude Code to Antigravity: agy starts from Claude's brief", () => {
    const root = beesRepo();
    handleClaudeHook("SessionStart", { session_id: "c1", source: "startup" });
    new Store(root, INTENT).saveBrief(
      { where: "Unit 2 done in Claude Code", decisions: "- Cursor pagination", next: "Build and Test" },
      { tool: "claude-code", session: "c1", source: "agent" },
    );
    handleClaudeHook("SessionEnd", { session_id: "c1", reason: "exit" });
    const text = injected(agy("SessionStart", { conversationId: "a1", workspacePaths: [root] }));
    expect(text).toContain("Brief written in Claude Code");
    expect(text).toContain("Cursor pagination");
  });
});

describe("bees init --agy", () => {
  test("adds the agentbees hook and MCP server, keeps other entries, safe to run twice", () => {
    const home = mkdtempSync(join(tmpdir(), "agy-home-"));
    process.env.BEES_AGY_HOME = home;
    writeFileSync(join(home, "hooks.json"), JSON.stringify({ "my-linter": { PostToolUse: [{ matcher: "run_command", hooks: [{ command: "lint" }] }] } }));
    writeFileSync(join(home, "mcp_config.json"), JSON.stringify({ mcpServers: { github: { command: "gh-mcp" } } }));
    const launch = { command: "/usr/bin/bun", args: ["/opt/bees/src/bees.ts"], shell: "/usr/bin/bun /opt/bees/src/bees.ts" };
    installAgy(launch);
    installAgy(launch);
    const hooks = JSON.parse(readFileSync(join(home, "hooks.json"), "utf8"));
    expect(Object.keys(hooks)).toEqual(["my-linter", "agentbees"]);
    expect(hooks.agentbees.SessionStart[0]).toEqual({ type: "command", command: "/usr/bin/bun /opt/bees/src/bees.ts hook agy SessionStart", timeout: 10 });
    expect(hooks.agentbees.PostToolUse[0].matcher).toBe("*");
    const mcp = JSON.parse(readFileSync(join(home, "mcp_config.json"), "utf8"));
    expect(Object.keys(mcp.mcpServers)).toEqual(["github", "bees"]);
    expect(mcp.mcpServers.bees.args.slice(-3)).toEqual(["mcp", "--tool", "antigravity"]);
    expect(agyHooksInstalled()).toEqual(["SessionStart", "PostToolUse", "Stop"]);
    delete process.env.BEES_AGY_HOME;
  });

  test("refuses to overwrite an invalid hooks.json, and doctor reports the install", () => {
    const home = mkdtempSync(join(tmpdir(), "agy-home-"));
    process.env.BEES_AGY_HOME = home;
    writeFileSync(join(home, "hooks.json"), "{ not json");
    expect(installAgy({ command: "bun", args: ["b.ts"], shell: "bun b.ts" })[0]).toContain("did not change");
    expect(readFileSync(join(home, "hooks.json"), "utf8")).toBe("{ not json");
    writeFileSync(join(home, "hooks.json"), "{}");
    const root = makeRepo({});
    initRepo(root, { claude: true, mcp: true, agy: true });
    expect(doctor(root).lines.join("\n")).toContain("Antigravity CLI hooks installed");
    delete process.env.BEES_AGY_HOME;
  });
});
