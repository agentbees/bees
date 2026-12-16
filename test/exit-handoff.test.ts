import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handleClaudeHook } from "../src/claude.ts";
import { handleCodexHook } from "../src/codex.ts";
import { buildContext, DEFAULT_CONFIG, openStore, rebuildBrief } from "../src/handoff.ts";
import { knowledgeText } from "../src/knowledge.ts";
import { handleMessage } from "../src/mcp.ts";
import { agentSections, sectionText } from "../src/store.ts";
import { makeRepo } from "./helpers.ts";

const GOAL = "Add discount codes. My rule: a wrong code never blocks checkout.";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

const todos = (...status: string[]) => ({ todos: status.map((s, i) => ({ content: `Task ${i + 1}`, status: s, activeForm: `Doing ${i + 1}` })) });
const claude = (root: string, event: string, input: object, session = "s1") => handleClaudeHook(event, { session_id: session, cwd: root, ...input });

/** A Claude Code session that gets a goal, finishes 1 of 2 tasks, makes many edits, and is then closed. */
function closedSession(root: string): void {
  claude(root, "SessionStart", { source: "startup" });
  claude(root, "UserPromptSubmit", { prompt: GOAL });
  claude(root, "PostToolUse", { tool_name: "TodoWrite", tool_input: todos("completed", "in_progress") });
  for (let i = 0; i < 12; i++) claude(root, "PostToolUse", { tool_name: "Write", tool_input: { file_path: join(root, `f${i}.ts`) } });
  claude(root, "SessionEnd", { reason: "prompt_input_exit" });
}

const contextFor = (root: string, budget = DEFAULT_CONFIG.contextBudgetChars) => {
  const { store, state } = openStore(root);
  return buildContext(store, state, { tool: "codex", session: "c1", budget });
};

describe("handoff after the first tool was closed", () => {
  test("the next agent still gets the goal, the rules and the task list", () => {
    const root = beesRepo();
    closedSession(root);
    const ctx = contextFor(root);
    expect(ctx).toContain(GOAL);
    expect(ctx).toContain("## Plan\n\n1 of 2 done, from Claude Code");
    expect(ctx).toContain("[x] Task 1\n[-] Task 2");
    expect(ctx.length).toBeLessThanOrEqual(DEFAULT_CONFIG.contextBudgetChars);
    const started = JSON.parse(handleCodexHook("SessionStart", { session_id: "c1", cwd: root, source: "startup" }, "z") as string);
    expect(JSON.stringify(started)).toContain("a wrong code never blocks checkout");
  });

  test("prompts stay out of the committed brief", () => {
    const root = beesRepo();
    closedSession(root);
    const brief = readFileSync(openStore(root).store.briefPath, "utf8");
    expect(brief).not.toContain("never blocks checkout");
    expect(brief).toContain("[-] Task 2");
  });

  test("a second closed session keeps the first one's goal", () => {
    const root = beesRepo();
    closedSession(root);
    claude(root, "SessionStart", { source: "startup" }, "s2");
    claude(root, "UserPromptSubmit", { prompt: "Use cents, not floats." }, "s2");
    for (let i = 0; i < 12; i++) claude(root, "PostToolUse", { tool_name: "Write", tool_input: { file_path: join(root, `g${i}.ts`) } }, "s2");
    claude(root, "SessionEnd", { reason: "exit" }, "s2");
    const ctx = contextFor(root);
    expect(ctx).toContain(GOAL);
    expect(ctx).toContain("Use cents, not floats.");
    expect(ctx.indexOf(GOAL)).toBeLessThan(ctx.indexOf("Use cents"));
    expect(ctx).toContain("[-] Task 2");
  });

  test("an agent's own notes replace what came before them", () => {
    const root = beesRepo();
    closedSession(root);
    const { store, state } = openStore(root);
    store.saveBrief({ where: "Rules done", next: "Build the page" }, { tool: "claude-code", session: "s1", source: "agent" });
    expect(contextFor(root)).not.toContain(GOAL);
    claude(root, "UserPromptSubmit", { prompt: "Make the button blue." });
    for (let i = 0; i < 9; i++) claude(root, "PostToolUse", { tool_name: "Write", tool_input: { file_path: join(root, `h${i}.ts`) } });
    rebuildBrief(store, state, { tool: "claude-code", session: "s1" });
    const ctx = contextFor(root);
    expect(ctx).toContain("Make the button blue.");
    expect(ctx).not.toContain(GOAL);
  });

  test("a newer plan replaces the brief's, and a finished one goes once something else is asked", () => {
    const root = beesRepo();
    closedSession(root);
    claude(root, "PostToolUse", { tool_name: "TodoWrite", tool_input: todos("completed", "completed") }, "s2");
    const ctx = contextFor(root);
    expect(ctx).toContain("## Plan (2 of 2 done");
    expect(ctx).not.toContain("1 of 2 done");
    claude(root, "SessionEnd", { reason: "exit" }, "s2");
    expect(contextFor(root)).toContain("2 of 2 done");
    claude(root, "UserPromptSubmit", { prompt: "Now write the docs." }, "s3");
    claude(root, "SessionEnd", { reason: "exit" }, "s3");
    expect(contextFor(root)).not.toContain("[x] Task 1");
  });

  test("long prompts fit the budget, newest kept", () => {
    const root = beesRepo();
    claude(root, "UserPromptSubmit", { prompt: `OLD ${"word ".repeat(1500)}` });
    claude(root, "UserPromptSubmit", { prompt: `NEW ${"word ".repeat(300)}end` });
    for (let i = 0; i < 12; i++) claude(root, "PostToolUse", { tool_name: "Write", tool_input: { file_path: join(root, `f${i}.ts`) } });
    claude(root, "SessionEnd", { reason: "exit" });
    const ctx = contextFor(root);
    expect(ctx.length).toBeLessThanOrEqual(DEFAULT_CONFIG.contextBudgetChars);
    expect(ctx).toContain("NEW word");
    expect(ctx).toContain("word end");
  });
});

describe("notes sent as lists", () => {
  test("lists, objects and empty values become text", () => {
    expect(sectionText(["Use cents", "- Keep it simple", "", 3])).toBe("- Use cents\n- Keep it simple\n- 3");
    expect(sectionText([{ decision: "Use cents", why: "no rounding" }])).toBe("- Use cents: no rounding");
    expect(sectionText([])).toBeUndefined();
    expect(sectionText(null)).toBeUndefined();
    expect(agentSections(["not", "sections"])).toEqual({});
    expect(agentSections({ where: " Done ", next: ["Ship"], files: "ignored", rejected: {} })).toEqual({ where: "Done", next: "- Ship" });
  });

  test("bees brief --save accepts them and credits the tool that worked last", () => {
    const root = beesRepo();
    claude(root, "UserPromptSubmit", { prompt: GOAL });
    handleCodexHook("UserPromptSubmit", { session_id: "c1", cwd: root, prompt: "Continue." }, "z");
    const run = spawnSync("bun", [join(import.meta.dir, "..", "src", "bees.ts"), "brief", "--save"], {
      cwd: root,
      encoding: "utf8",
      input: JSON.stringify({ where: "Page done", decisions: ["SAVE10 ignores case", "Keep the full price"], rejected: [], questions: [], next: "Review" }),
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const brief = openStore(root).store.brief()!;
    expect(brief.body).toContain("- SAVE10 ignores case\n- Keep the full price");
    expect(brief.body).not.toContain("Rejected");
    expect(brief.meta.written_by_tool).toBe("codex");
    expect(knowledgeText(root)).toContain("SAVE10 ignores case");
  });

  test("bees_save_handoff keeps them instead of dropping them", () => {
    const root = beesRepo();
    const args = { where: "Page done", next: "Review", decisions: ["Use cents"], learnings: ["Tests run with npm test"] };
    handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "bees_save_handoff", arguments: args } } as never, { root, tool: "codex", session: "c1" });
    expect(openStore(root).store.brief()!.body).toContain("## Decisions\n\n- Use cents");
    expect(knowledgeText(root)).toContain("Tests run with npm test");
  });
});
