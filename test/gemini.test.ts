import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleCodexHook } from "../src/codex.ts";
import { type GeminiHookInput, handleGeminiHook } from "../src/gemini.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { doctor, geminiHooksInstalled, initRepo, installGemini } from "../src/init.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

const gem = (event: string, input: GeminiHookInput) => handleGeminiHook(event, input);
const ctxOf = (out: string | undefined) => JSON.parse(out!).hookSpecificOutput.additionalContext as string;

describe("Gemini CLI hooks", () => {
  test("do nothing in a repo without AgentBees", () => {
    const root = makeRepo({});
    expect(gem("SessionStart", { session_id: "g1", source: "startup" })).toBeUndefined();
    gem("AfterTool", { session_id: "g1", tool_name: "run_shell_command", tool_input: { command: "ls" } });
    expect(existsSync(join(root, ".bees"))).toBe(false);
  });

  test("SessionStart injects the handoff with the documented output shape", () => {
    beesRepo();
    const out = JSON.parse(gem("SessionStart", { session_id: "g1", source: "startup" })!);
    expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart");
    expect(out.hookSpecificOutput.additionalContext).toContain(`intent ${INTENT}`);
  });

  test("AfterTool logs edits, commands, todo steps and questions; skips reads and failed-edit hashes", () => {
    const root = beesRepo();
    writeFileSync(join(root, "items.ts"), "export {}\n");
    gem("AfterTool", { session_id: "g1", tool_name: "read_file", tool_input: { file_path: join(root, "items.ts") } });
    gem("AfterTool", { session_id: "g1", tool_name: "replace", tool_input: { file_path: join(root, "items.ts") } });
    gem("AfterTool", {
      session_id: "g1",
      tool_name: "write_file",
      tool_input: { file_path: join(root, "new.ts") },
      tool_response: { error: "permission denied" },
    });
    gem("AfterTool", {
      session_id: "g1",
      tool_name: "run_shell_command",
      tool_input: { command: "export API_KEY=abcd1234efgh && bun test", description: "run tests" },
    });
    gem("AfterTool", {
      session_id: "g1",
      tool_name: "write_todos",
      tool_input: { todos: [{ description: "Write handlers", status: "in_progress" }] },
    });
    gem("AfterTool", { session_id: "g1", tool_name: "ask_user", tool_input: {} });
    gem("AfterTool", { session_id: "g1", tool_name: "mcp_bees_bees_status", tool_input: {} });
    const records = new Store(root, INTENT).records();
    expect(records.map((r) => r.kind)).toEqual(["file_edit", "file_edit", "command", "plan", "question"]);
    expect(records[3]!.summary).toBe("Plan: 0 of 1 done · now: Write handlers");
    expect(records[0]!.files![0]).toMatchObject({ path: "items.ts" });
    expect(records[1]!.summary).toBe("write_file new.ts (failed)");
    expect(records[1]!.files).toBeUndefined();
    expect(records[2]!.summary).not.toContain("abcd1234efgh");
    expect(records[2]!.summary).toContain("(run tests)");
    expect(records.every((r) => r.tool === "gemini-cli")).toBe(true);
  });

  test("after PreCompress, the next prompt gets the handoff again, once", () => {
    beesRepo();
    gem("SessionStart", { session_id: "g1", source: "startup" });
    expect(gem("BeforeAgent", { session_id: "g1" })).toBeUndefined();
    gem("PreCompress", { session_id: "g1", trigger: "auto" });
    const out = JSON.parse(gem("BeforeAgent", { session_id: "g1" })!);
    expect(out.hookSpecificOutput.hookEventName).toBe("BeforeAgent");
    expect(out.hookSpecificOutput.additionalContext).toContain("chat history was condensed");
    expect(gem("BeforeAgent", { session_id: "g1" })).toBeUndefined();
  });

  test("AfterAgent asks once for a brief with decision deny", () => {
    beesRepo();
    for (let i = 0; i < 5; i++) gem("AfterTool", { session_id: "g1", tool_name: "run_shell_command", tool_input: { command: `step ${i}` } });
    const out = JSON.parse(gem("AfterAgent", { session_id: "g1" })!);
    expect(out.decision).toBe("deny");
    expect(out.reason).toContain("bees_save_handoff");
    expect(gem("AfterAgent", { session_id: "g1", stop_hook_active: true })).toBeUndefined();
  });

  test("SessionEnd releases the lock and rebuilds a brief", () => {
    const root = beesRepo();
    gem("SessionStart", { session_id: "g1", source: "startup" });
    gem("AfterTool", { session_id: "g1", tool_name: "run_shell_command", tool_input: { command: "bun test" } });
    gem("SessionEnd", { session_id: "g1", reason: "exit" });
    const store = new Store(root, INTENT);
    expect(store.lock()).toBeNull();
    expect(store.brief()!.meta.source).toBe("rebuilt");
  });

  test("Gemini CLI to Codex: Codex starts from Gemini's brief", () => {
    const root = beesRepo();
    gem("SessionStart", { session_id: "g1", source: "startup" });
    new Store(root, INTENT).saveBrief(
      { where: "Designed the items API in Gemini CLI", decisions: "- REST, cursor pagination", next: "Write handlers" },
      { tool: "gemini-cli", session: "g1", source: "agent" },
    );
    gem("SessionEnd", { session_id: "g1", reason: "exit" });
    const ctx = ctxOf(handleCodexHook("SessionStart", { session_id: "x1", source: "startup" }, '{"session_id":"x1"}'));
    expect(ctx).toContain("Brief written in Gemini CLI");
    expect(ctx).toContain("cursor pagination");
  });
});

describe("bees init --gemini", () => {
  test("merges hooks and MCP into user settings, keeps the person's own, safe to run twice", () => {
    const home = mkdtempSync(join(tmpdir(), "gemini-home-"));
    process.env.BEES_GEMINI_HOME = home;
    writeFileSync(
      join(home, "settings.json"),
      JSON.stringify({ theme: "Dracula", mcpServers: { github: { command: "gh-mcp" } }, hooks: { AfterTool: [{ matcher: "write_file", hooks: [{ type: "command", command: "lint" }] }] } }),
    );
    const launch = { command: "/usr/bin/bun", args: ["/opt/bees/src/bees.ts"], shell: "/usr/bin/bun /opt/bees/src/bees.ts" };
    installGemini(launch);
    installGemini(launch);
    const settings = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
    expect(settings.theme).toBe("Dracula");
    expect(Object.keys(settings.mcpServers)).toEqual(["github", "bees"]);
    expect(settings.mcpServers.bees.args).toEqual(["/opt/bees/src/bees.ts", "mcp", "--tool", "gemini-cli"]);
    const afterTool = settings.hooks.AfterTool.flatMap((g: any) => g.hooks);
    expect(afterTool.map((h: any) => h.command)).toEqual(["lint", "/usr/bin/bun /opt/bees/src/bees.ts hook gemini AfterTool"]);
    expect(afterTool[1]).toMatchObject({ name: "agentbees-after-tool", timeout: 5000 });
    expect(existsSync(join(home, "settings.json.bees-backup"))).toBe(true);
    expect(geminiHooksInstalled()).toHaveLength(6);
    delete process.env.BEES_GEMINI_HOME;
  });

  test("leaves a settings.json with comments untouched", () => {
    const home = mkdtempSync(join(tmpdir(), "gemini-home-"));
    process.env.BEES_GEMINI_HOME = home;
    const original = '{\n  // my settings\n  "theme": "Dracula"\n}\n';
    writeFileSync(join(home, "settings.json"), original);
    const lines = installGemini({ command: "bun", args: ["b.ts"], shell: "bun b.ts" });
    expect(lines[0]).toContain("did not change");
    expect(readFileSync(join(home, "settings.json"), "utf8")).toBe(original);
    delete process.env.BEES_GEMINI_HOME;
  });

  test("doctor flags a Gemini repo without the hooks, and init --gemini fixes it", () => {
    const home = mkdtempSync(join(tmpdir(), "gemini-home-"));
    process.env.BEES_GEMINI_HOME = home;
    const root = makeRepo({});
    mkdirSync(join(root, ".gemini"), { recursive: true });
    initRepo(root, { claude: true, mcp: true });
    expect(doctor(root).ok).toBe(false);
    initRepo(root, { claude: true, mcp: true, gemini: true });
    expect(doctor(root).ok).toBe(true);
    delete process.env.BEES_GEMINI_HOME;
  });
});
