import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { doctor, initRepo, mergeClaudeHooks } from "../src/init.ts";
import { handleMessage } from "../src/mcp.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

describe("MCP server", () => {
  test("initializes, lists tools, saves and reads a handoff", () => {
    const root = makeRepo({});
    const ctx = { root, tool: "claude-code", session: "mcp" };
    const init = handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, ctx) as any;
    expect(init.result.serverInfo.name).toBe("bees");
    expect(handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, ctx)).toBeNull();
    const list = handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, ctx) as any;
    expect(list.result.tools.map((t: any) => t.name)).toEqual(["bees_get_handoff", "bees_save_handoff", "bees_status", "bees_remember", "bees_get_knowledge", "bees_search", "bees_get_transcript"]);

    const save = handleMessage(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "bees_save_handoff", arguments: { where: "Unit 2 done", decisions: "- Use cursors", next: "Build and Test" } },
      },
      ctx,
    ) as any;
    expect(save.result.content[0].text).toContain("Handoff saved");
    expect(new Store(root, INTENT).brief()!.meta.source).toBe("agent");

    const get = handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "bees_get_handoff", arguments: {} } }, ctx) as any;
    expect(get.result.content[0].text).toContain("Use cursors");
  });

  test("reports a tool error without crashing", () => {
    const root = makeRepo({});
    const res = handleMessage(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "bees_save_handoff", arguments: { where: "only where" } } },
      { root, tool: "claude-code", session: "mcp" },
    ) as any;
    expect(res.result.isError).toBe(true);
  });

  test("unknown methods return an error, unknown notifications are ignored", () => {
    const ctx = { root: makeRepo({}), tool: "claude-code", session: "mcp" };
    expect((handleMessage({ jsonrpc: "2.0", id: 6, method: "nope" }, ctx) as any).error.code).toBe(-32601);
    expect(handleMessage({ jsonrpc: "2.0", method: "notifications/whatever" }, ctx)).toBeNull();
  });
});

describe("init", () => {
  test("keeps the person's own hooks and replaces older bees hooks", () => {
    const merged = mergeClaudeHooks(
      {
        model: "opus",
        hooks: {
          PostToolUse: [
            { matcher: "Bash", hooks: [{ type: "command", command: "my-linter" }] },
            { matcher: "*", hooks: [{ type: "command", command: "/old/bees hook claude PostToolUse" }] },
          ],
        },
      },
      "/new/bees",
    );
    expect(merged.model).toBe("opus");
    const commands = merged.hooks!.PostToolUse!.flatMap((e) => e.hooks.map((h) => h.command));
    expect(commands).toEqual(["my-linter", "/new/bees hook claude PostToolUse"]);
    expect(Object.keys(merged.hooks!)).toEqual(["PostToolUse", "SessionStart", "UserPromptSubmit", "PreCompact", "Stop", "StopFailure", "PostCompact", "SessionEnd"]);
  });

  test("writes config, gitignore, hooks and MCP, and is safe to run twice", () => {
    const root = makeRepo({});
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), "node_modules/");
    writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } } }));
    initRepo(root, { claude: true, mcp: true });
    initRepo(root, { claude: true, mcp: true });
    const gitignore = readFileSync(join(root, ".gitignore"), "utf8");
    expect(gitignore.startsWith("node_modules/\n")).toBe(true);
    expect(gitignore.match(/events\.jsonl/g)).toHaveLength(1);
    const settings = JSON.parse(readFileSync(join(root, ".claude", "settings.local.json"), "utf8"));
    expect(settings.hooks.SessionStart).toHaveLength(1);
    const mcp = JSON.parse(readFileSync(join(root, ".mcp.json"), "utf8"));
    expect(Object.keys(mcp.mcpServers)).toEqual(["other", "bees"]);
    expect(mcp.mcpServers.bees.args.slice(-3)).toEqual(["mcp", "--tool", "claude-code"]);
    const report = doctor(root);
    expect(report.ok).toBe(true);
  });
});
