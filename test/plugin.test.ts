import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleMessage } from "../src/mcp.ts";

/**
 * The Claude plugin's hooks fire in every project, so they run `bees hook claude <Event> --plugin`:
 * active only in repos set up with bees init, and silent where bees init put its own hooks.
 * These tests run the plugin's real wrapper (plugins/claude-code/scripts/bees) like Claude Code does.
 */
const CLI = join(import.meta.dir, "..", "src", "bees.ts");
const PLUGIN = join(import.meta.dir, "..", "plugins", "claude-code");

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "bees-plugin-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  return root;
}

function bees(root: string, args: string[], input = ""): string {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  delete env.BEES_ROOT;
  return execFileSync("bun", [CLI, ...args], { cwd: root, input, encoding: "utf8", env });
}

function pluginHook(root: string, event: string, extra: Record<string, unknown> = {}): string {
  return bees(root, ["hook", "claude", event, "--plugin"], JSON.stringify({ session_id: "p1", cwd: root, hook_event_name: event, ...extra }));
}

function records(root: string): number {
  const dir = join(root, ".bees", "handoffs");
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).reduce((n, intent) => {
    const head = join(dir, intent, "head.json");
    return n + (existsSync(head) ? (JSON.parse(readFileSync(head, "utf8")) as { seq: number }).seq : 0);
  }, 0);
}

describe("Claude plugin hooks (--plugin)", () => {
  test("do nothing in a repo that was not set up with bees init", () => {
    const root = repo();
    expect(pluginHook(root, "SessionStart", { source: "startup" })).toBe("");
    pluginHook(root, "UserPromptSubmit", { prompt: "hello" });
    expect(existsSync(join(root, ".bees"))).toBe(false);
  });

  test("record and hand off in a repo set up for the plugin, and doctor credits the plugin", () => {
    const root = repo();
    bees(root, ["init", "--no-claude", "--no-mcp"]);
    expect(pluginHook(root, "SessionStart", { source: "startup" })).toContain("[AgentBees handoff]");
    pluginHook(root, "UserPromptSubmit", { prompt: "Add pagination" });
    expect(records(root)).toBe(2);
    expect(existsSync(join(root, ".bees", "plugin.json"))).toBe(true);
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toContain(".bees/plugin.json");
    expect(bees(root, ["doctor"])).toContain("Claude Code hooks come from the AgentBees plugin");
  });

  test("stand aside where bees init installed its own hooks, so nothing is recorded twice", () => {
    const root = repo();
    bees(root, ["init"]);
    expect(pluginHook(root, "SessionStart", { source: "startup" })).toBe("");
    pluginHook(root, "UserPromptSubmit", { prompt: "Add pagination" });
    expect(records(root)).toBe(0);
    expect(existsSync(join(root, ".bees", "plugin.json"))).toBe(false);
  });

  // Hooks run the sh wrapper (Claude Code runs hook commands through a shell: Git Bash on Windows).
  test.skipIf(process.platform === "win32")("the plugin's wrapper runs its bundled CLI", () => {
    const root = repo();
    mkdirSync(join(root, "x"));
    const version = execFileSync(join(PLUGIN, "scripts", "bees"), ["--version"], { cwd: root, encoding: "utf8" }).trim();
    const manifest = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8")) as { version: string };
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as { version: string };
    expect(version).toBe(pkg.version);
    expect(manifest.version).toBe(pkg.version);
  });

  test("every plugin folder carries the license", () => {
    const root = join(import.meta.dir, "..");
    const mit = readFileSync(join(root, "LICENSE"), "utf8");
    expect(mit).toStartWith("AgentBees Non-Commercial License");
    expect(mit).toContain("Commercial use needs a license from AgentBees");
    for (const dir of readdirSync(join(PLUGIN, ".."), { withFileTypes: true }).filter((d) => d.isDirectory())) {
      expect(readFileSync(join(PLUGIN, "..", dir.name, "LICENSE"), "utf8")).toBe(mit);
      expect(existsSync(join(PLUGIN, "..", dir.name, "LICENSE-ENTERPRISE"))).toBe(false);
    }
  });

  test("the plugin's MCP tools write nothing in a repo that was not set up", () => {
    const root = repo();
    const call = (name: string, args: Record<string, unknown> = {}) =>
      (handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { root, tool: "claude-code", session: "mcp", plugin: true }) as any).result;
    for (const [name, args] of [["bees_save_handoff", { where: "w", next: "n" }], ["bees_get_handoff", {}], ["bees_status", {}]] as const) {
      const result = call(name, args);
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toContain("AgentBees is not turned on in this repo");
    }
    expect(existsSync(join(root, ".bees"))).toBe(false);
  });

  test("the plugin's MCP tools work once the repo is set up", () => {
    const root = repo();
    bees(root, ["init", "--no-claude", "--no-mcp"]);
    const result = (handleMessage(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "bees_save_handoff", arguments: { where: "Pagination done", next: "Write tests" } } },
      { root, tool: "claude-code", session: "mcp", plugin: true },
    ) as any).result;
    expect(result.content[0].text).toContain("Handoff saved");
  });

  test("over stdio, the plugin's MCP server as .mcp.json starts it refuses to write in a repo not set up", () => {
    const root = repo();
    const mcp = JSON.parse(readFileSync(join(PLUGIN, ".mcp.json"), "utf8")).mcpServers.bees as { command: string; args: string[] };
    const input = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "bees_save_handoff", arguments: { where: "w", next: "n" } } },
    ].map((m) => JSON.stringify(m)).join("\n");
    const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
    delete env.BEES_ROOT;
    const args = mcp.args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", PLUGIN));
    const out = execFileSync(mcp.command.replace("${CLAUDE_PLUGIN_ROOT}", PLUGIN), args, { cwd: root, input: `${input}\n`, encoding: "utf8", env });
    expect(out).toContain("AgentBees is not turned on in this repo");
    expect(existsSync(join(root, ".bees"))).toBe(false);
  });

  test("init from a project-local install writes project-relative hooks and MCP that run from the project", () => {
    const root = repo();
    const dist = join(root, "node_modules", "@agentbees-cli", "bees", "dist");
    mkdirSync(dist, { recursive: true });
    execFileSync("bun", ["build", join(import.meta.dir, "..", "src", "bees.ts"), "--target", "node", "--outfile", join(dist, "bees.js")], { stdio: "ignore" });
    const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
    delete env.BEES_ROOT;
    execFileSync("node", [join(dist, "bees.js"), "init"], { cwd: root, env, encoding: "utf8" });
    const settings = JSON.parse(readFileSync(join(root, ".claude", "settings.local.json"), "utf8"));
    const start = settings.hooks.SessionStart[0].hooks[0].command as string;
    expect(start).toBe('node "$CLAUDE_PROJECT_DIR/node_modules/@agentbees-cli/bees/dist/bees.js" hook claude SessionStart');
    const mcp = JSON.parse(readFileSync(join(root, ".mcp.json"), "utf8")).mcpServers.bees;
    expect(mcp).toEqual({ command: "node", args: ["node_modules/@agentbees-cli/bees/dist/bees.js", "mcp", "--tool", "claude-code"] });
    expect(JSON.stringify([settings, mcp])).not.toContain(process.execPath); // no machine-specific runtime path
    // The hook runs the way Claude Code runs it: through a shell, from anywhere, with CLAUDE_PROJECT_DIR set.
    const out = execFileSync("sh", ["-c", start], { cwd: tmpdir(), env, input: JSON.stringify({ session_id: "s1", cwd: root, source: "startup" }), encoding: "utf8" });
    expect(out).toContain("[AgentBees handoff]");
  });

  test("bees config prompt-sharing turns this repo's half of prompt sharing on and off", () => {
    const root = repo();
    bees(root, ["init", "--no-claude", "--no-mcp"]);
    expect(bees(root, ["config"])).toContain("prompt-sharing  off");
    bees(root, ["config", "prompt-sharing", "on"]);
    expect(JSON.parse(readFileSync(join(root, ".bees", "config.json"), "utf8")).syncPromptText).toBe(true);
    expect(bees(root, ["config"])).toContain("prompt-sharing  on");
    bees(root, ["config", "prompt-sharing", "off"]);
    expect(JSON.parse(readFileSync(join(root, ".bees", "config.json"), "utf8")).syncPromptText).toBe(false);
  });
});
