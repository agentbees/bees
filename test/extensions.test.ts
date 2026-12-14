// The extension API: what AgentBees Pro (or any add-on) can count on. If one of these breaks, extensions break.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleClaudeHook } from "../src/claude.ts";
import { handleCodexHook } from "../src/codex.ts";
import { handleCursorHook } from "../src/cursor.ts";
import { handleGeminiHook } from "../src/gemini.ts";
import { handleAgyHook } from "../src/antigravity.ts";
import { handleKiroHook } from "../src/kiro.ts";
import {
  type BeesExtension,
  clearExtensions,
  commerciallyLicensed,
  doctorLines,
  EXTENSION_API,
  extensions,
  handoffSections,
  type HookContext,
  loadExtensions,
  registerExtension,
  runAfterHook,
  runBeforeHook,
  toolNotes,
} from "../src/extensions.ts";

const BEES = join(import.meta.dir, "..", "src", "bees.ts");
let repo = "";
const saved = { ...process.env };

beforeEach(() => {
  clearExtensions();
  repo = realpathSync(mkdtempSync(join(tmpdir(), "bees-ext-")));
  mkdirSync(join(repo, ".bees"), { recursive: true });
  writeFileSync(join(repo, ".bees", "config.json"), "{}");
  process.env.BEES_ROOT = repo;
});
afterEach(() => {
  clearExtensions();
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

const ctx = (phase: HookContext["phase"]): HookContext => ({ tool: "claude", event: "x", phase, root: repo, session: "s", toolId: "claude-code", input: {} });

/** Write an extension module to disk and return its path. */
function moduleFile(source: string): string {
  const path = join(repo, `ext-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(path, source);
  return path;
}

describe("registering", () => {
  test("an extension for another API major is skipped and named by doctor", () => {
    registerExtension({ name: "old", api: EXTENSION_API + 1 } as BeesExtension);
    expect(extensions()).toHaveLength(0);
    expect(doctorLines(repo).join("\n")).toContain("FAIL extension skipped: old");
  });

  test("the same name twice registers once", () => {
    registerExtension({ name: "x", api: EXTENSION_API });
    registerExtension({ name: "x", api: EXTENSION_API });
    expect(extensions()).toHaveLength(1);
  });

  test("modules load from a path; missing or broken ones are reported, never thrown", async () => {
    const good = moduleFile(`export default { name: "from-file", api: ${EXTENSION_API} };`);
    const broken = moduleFile("throw new Error('boom');");
    const problems = await loadExtensions([good, broken, "/no/such/module.mjs"]);
    expect(extensions().map((e) => e.name)).toEqual(["from-file"]);
    expect(problems.join("\n")).toContain("boom");
    expect(problems.join("\n")).toContain("not found");
  });
});

describe("the points where the core calls extensions", () => {
  test("hooks: before and after run; a throwing or hanging extension doesn't break them", async () => {
    const calls: string[] = [];
    registerExtension({ name: "a", api: EXTENSION_API, beforeHook: (c) => void calls.push(`before:${c.phase}`), afterHook: (c) => void calls.push(`after:${c.phase}`) });
    registerExtension({ name: "thrower", api: EXTENSION_API, beforeHook: () => { throw new Error("no"); } });
    registerExtension({ name: "hangs", api: EXTENSION_API, afterHook: () => new Promise(() => undefined) });
    const started = Date.now();
    await runBeforeHook(ctx("start"));
    await runAfterHook(ctx("turn-end"), 200);
    expect(calls).toEqual(["before:start", "after:turn-end"]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test("tool notes reach Claude Code as additionalContext after an edit", () => {
    registerExtension({ name: "noter", api: EXTENSION_API, toolNote: (c) => (c.files.includes("src/a.ts") ? `careful with ${c.files[0]}` : null) });
    expect(toolNotes({ root: repo, session: "s", tool: "claude-code", files: ["src/b.ts"] })).toBeNull();
    const out = handleClaudeHook("PostToolUse", { cwd: repo, session_id: "s", tool_name: "Edit", tool_input: { file_path: join(repo, "src/a.ts") } });
    expect(JSON.parse(out!).hookSpecificOutput.additionalContext).toBe("careful with src/a.ts");
  });

  test("tool notes reach Codex (additionalContext) and Cursor (additional_context) after an edit", () => {
    registerExtension({ name: "noter", api: EXTENSION_API, toolNote: (c) => (c.files.includes("src/a.ts") ? `careful with ${c.files[0]}` : null) });
    const cwd = process.cwd();
    process.chdir(repo); // Codex starts its hooks in the session's folder
    try {
      const patch = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch";
      const codex = handleCodexHook("PostToolUse", { cwd: repo, session_id: "c", tool_name: "apply_patch", tool_input: { command: patch } }, `patch-${Date.now()}`);
      expect(JSON.parse(codex!).hookSpecificOutput).toEqual({ hookEventName: "PostToolUse", additionalContext: "careful with src/a.ts" });
      expect(handleCodexHook("PostToolUse", { cwd: repo, session_id: "c", tool_name: "shell", tool_input: { command: ["ls"] } }, `ls-${Date.now()}`)).toBeUndefined();
    } finally {
      process.chdir(cwd);
    }
    const cursor = handleCursorHook("postToolUse", { cwd: repo, workspace_roots: [repo], conversation_id: "u", tool_name: "Edit", tool_input: { file_path: join(repo, "src/a.ts") } });
    expect(JSON.parse(cursor!)).toEqual({ additional_context: "careful with src/a.ts" });
    expect(handleCursorHook("postToolUse", { cwd: repo, workspace_roots: [repo], conversation_id: "u", tool_name: "Edit", tool_input: { file_path: join(repo, "src/b.ts") } })).toBeUndefined();
  });

  test("tool notes reach Gemini CLI, Antigravity (with the tool output) and Kiro (with the next prompt)", () => {
    registerExtension({ name: "noter", api: EXTENSION_API, toolNote: (c) => (c.files.includes("src/a.ts") ? `careful with ${c.files[0]}` : null) });
    const file = join(repo, "src/a.ts");

    const gemini = handleGeminiHook("AfterTool", { session_id: "g", cwd: repo, tool_name: "write_file", tool_input: { file_path: file } });
    expect(JSON.parse(gemini!).hookSpecificOutput).toEqual({ hookEventName: "AfterTool", additionalContext: "careful with src/a.ts" });
    expect(handleGeminiHook("AfterTool", { session_id: "g", cwd: repo, tool_name: "write_file", tool_input: { file_path: join(repo, "src/b.ts") } })).toBeUndefined();

    const agy = handleAgyHook("PostToolUse", { conversationId: "a", cwd: repo, workspacePaths: [repo], toolCall: { name: "edit_file", args: { Path: file } }, result: "Edited src/a.ts" });
    expect(JSON.parse(agy!)).toEqual({ overwriteResult: "Edited src/a.ts\n\ncareful with src/a.ts" });
    expect(handleAgyHook("PostToolUse", { conversationId: "a", cwd: repo, workspacePaths: [repo], toolCall: { name: "edit_file", args: { Path: join(repo, "src/b.ts") } } })).toBe("{}");

    expect(handleKiroHook("PostToolUse", { session_id: "k", cwd: repo, tool_name: "fs_write", tool_input: { path: file, text: "y" } })).toBeUndefined();
    const prompt = handleKiroHook("UserPromptSubmit", { session_id: "k", cwd: repo, prompt: "next step" });
    expect(prompt).toContain("careful with src/a.ts");
    expect(handleKiroHook("UserPromptSubmit", { session_id: "k", cwd: repo, prompt: "and again" }) ?? "").not.toContain("careful with");
  });

  test("handoff sections are added to the session-start handoff", () => {
    registerExtension({ name: "sections", api: EXTENSION_API, handoffSection: () => "\n## From an extension\n\nhello\n" });
    expect(handoffSections(repo)).toContain("From an extension");
    expect(JSON.stringify(handleClaudeHook("SessionStart", { cwd: repo, session_id: "s", source: "startup" }))).toContain("From an extension");
  });
});

describe("the Node build (what npm installs)", () => {
  test("loads an extension: one registry even when the bundler emits a module twice", () => {
    const out = join(repo, "node-build", "bees.js");
    const built = spawnSync(process.execPath, ["build", join(import.meta.dir, "..", "src", "bees.ts"), "--target", "node", "--minify", "--outfile", out], { encoding: "utf8" });
    expect(built.status).toBe(0);
    const path = moduleFile(`export default { name: "node-demo", api: ${EXTENSION_API}, commands: { ping: { run: (a, ctx) => { ctx.out("pong\\n"); return 0; } } } };`);
    const res = spawnSync("node", [out, "ping"], { cwd: repo, encoding: "utf8", env: { ...process.env, BEES_EXTENSIONS: path } as Record<string, string> });
    expect(res.stdout).toBe("pong\n");
  });
});

describe("the bees command", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [BEES, ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, ...env } as Record<string, string> });

  test("without Pro, Pro commands say where to get it", () => {
    const res = run(["sync"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("part of AgentBees Pro");
    expect(run(["--help"]).stdout).toContain("AgentBees Pro adds: bees login, sync, board, overlap");
  });

  test("an extension listed in BEES_EXTENSIONS adds a command, help and status lines", () => {
    const path = moduleFile(`export default {
      name: "demo", api: ${EXTENSION_API}, version: "9.9",
      commands: { hello: { help: "  bees hello                            Say hello", run: (args, ctx) => { ctx.out("hello " + (args[0] ?? "") + "\\n"); return 0; } } },
      statusLines: () => ["demo            on"],
    };`);
    const env = { BEES_EXTENSIONS: path };
    expect(run(["hello", "world"], env).stdout).toBe("hello world\n");
    expect(run(["--help"], env).stdout).toContain("bees hello");
    expect(run(["status"], env).stdout).toContain("demo            on");
    expect(run(["doctor"], env).stdout).toContain("extension loaded: demo 9.9");
    expect(run(["doctor"], { BEES_EXTENSIONS: "/no/such/extension.mjs" }).stdout).toContain("FAIL extension not found: /no/such/extension.mjs");
  });

  test("bees init and doctor show the commercial-use notice, unless the build includes a commercial license", () => {
    const notice = "Using it at work? Commercial use needs a license";
    expect(run(["init", "--no-mcp"]).stdout).toContain(notice);
    const doctor = run(["doctor"]).stdout;
    expect(doctor).toContain(`info bees is free for personal use, education and research. ${notice}`);
    const licensed = moduleFile(`export default { name: "pro-like", api: ${EXTENSION_API}, includesCommercialLicense: true };`);
    expect(run(["init", "--no-mcp"], { BEES_EXTENSIONS: licensed }).stdout).not.toContain(notice);
    expect(run(["doctor"], { BEES_EXTENSIONS: licensed }).stdout).not.toContain(notice);
    expect(commerciallyLicensed()).toBe(false);
    registerExtension({ name: "pro-like", api: EXTENSION_API, includesCommercialLicense: true });
    expect(commerciallyLicensed()).toBe(true);
  });
});
