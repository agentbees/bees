// Saving the agent's brief without a shell command: the agent writes .bees/brief-draft.json with its file tool and
// bees saves it. The old fallback, `bees brief --save` with JSON in a heredoc, tripped Claude Code's shell safety
// check ("brace with quote character") and stopped the turn for a person to answer.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRIEF_DRAFT, ingestBriefDraft } from "../src/brief-draft.ts";
import { handleClaudeHook } from "../src/claude.ts";
import { buildContext, DEFAULT_CONFIG, openStore } from "../src/handoff.ts";
import { stop } from "../src/hooks.ts";
import { makeRepo } from "./helpers.ts";

function beesRepo(extra: Record<string, unknown> = {}): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify({ ...DEFAULT_CONFIG, ...extra }));
  return root;
}
const draft = { where: "Tasks 1 and 2 done", decisions: "- Codes ignore case", next: "Task 3: the checkout box" };

describe("the agent's brief as a file", () => {
  test("written with the file tool, it becomes the agent's brief, the file goes, and writing it isn't a change", () => {
    const root = beesRepo();
    handleClaudeHook("UserPromptSubmit", { session_id: "c1", cwd: root, prompt: "add discount codes" });
    writeFileSync(join(root, BRIEF_DRAFT), JSON.stringify(draft));
    handleClaudeHook("PostToolUse", { session_id: "c1", cwd: root, tool_name: "Write", tool_input: { file_path: join(root, BRIEF_DRAFT), content: "{}" } });
    const { store } = openStore(root);
    const brief = store.brief()!;
    expect(brief.meta.source).toBe("agent");
    expect(brief.meta.written_by_tool).toBe("claude-code");
    expect(brief.body).toContain("Tasks 1 and 2 done");
    expect(brief.body).toContain("Task 3: the checkout box");
    expect(existsSync(join(root, BRIEF_DRAFT))).toBe(false);
    expect(store.records().some((r) => r.kind === "file_edit" && r.summary.includes("brief-draft"))).toBe(false);
  });

  test("a draft left behind is saved at the end of the turn or the session", () => {
    const root = beesRepo();
    handleClaudeHook("UserPromptSubmit", { session_id: "c1", cwd: root, prompt: "go" });
    writeFileSync(join(root, BRIEF_DRAFT), JSON.stringify(draft));
    stop(root, false);
    expect(openStore(root).store.brief()?.meta.source).toBe("agent");
    expect(existsSync(join(root, BRIEF_DRAFT))).toBe(false);

    const other = beesRepo();
    handleClaudeHook("UserPromptSubmit", { session_id: "c2", cwd: other, prompt: "go" });
    writeFileSync(join(other, BRIEF_DRAFT), JSON.stringify(draft));
    handleClaudeHook("SessionEnd", { session_id: "c2", cwd: other, reason: "other" });
    expect(openStore(other).store.brief()?.body).toContain("Tasks 1 and 2 done");
  });

  test("a draft that isn't JSON, or lacks where and next, is removed and nothing is saved", () => {
    const root = beesRepo();
    writeFileSync(join(root, BRIEF_DRAFT), "not json {");
    expect(ingestBriefDraft(root)).toBeNull();
    expect(existsSync(join(root, BRIEF_DRAFT))).toBe(false);
    writeFileSync(join(root, BRIEF_DRAFT), JSON.stringify({ where: "only where" }));
    expect(ingestBriefDraft(root)).toBeNull();
    expect(existsSync(join(root, BRIEF_DRAFT))).toBe(false);
    expect(openStore(root).store.brief()).toBeNull();
  });

  test("bees never asks the agent for a shell command to save the brief", () => {
    const root = beesRepo({ stopBriefThreshold: 1 });
    for (let i = 0; i < 6; i++) handleClaudeHook("PostToolUse", { session_id: "c1", cwd: root, tool_name: "Bash", tool_input: { command: `echo ${i}` } });
    const asked = JSON.parse(stop(root, false)!).reason as string;
    expect(asked).toContain(BRIEF_DRAFT);
    expect(asked).not.toContain("bees brief --save");
    const { store, state } = openStore(root);
    const context = buildContext(store, state, { tool: "codex", session: "x", budget: 20_000 });
    expect(context).toContain(BRIEF_DRAFT);
    expect(context).not.toContain("bees brief --save");
  });
});
