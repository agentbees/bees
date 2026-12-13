import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handleAgyHook } from "../src/antigravity.ts";
import { handleClaudeHook } from "../src/claude.ts";
import { handleCodexHook } from "../src/codex.ts";
import { handleCursorHook } from "../src/cursor.ts";
import { DEFAULT_CONFIG, openStore } from "../src/handoff.ts";
import { handleGeminiHook } from "../src/gemini.ts";
import { handleKiroHook } from "../src/kiro.ts";
import { makeRepo, writeState } from "./helpers.ts";

/**
 * Every supported tool, in every kind of project: with AI-DLC, with a Kiro spec (no AI-DLC), and with
 * neither. Each tool is driven through its own hook payloads and read back through its own output format.
 */

interface ToolDriver {
  name: string;
  /** Start a session; return the handoff text the tool would give its model. */
  start: (root: string, session: string) => string;
  /** Report an edit to `rel` (repo-relative) in this tool's own payload shape. */
  edit: (root: string, session: string, rel: string) => void;
}

let raw = 0;
const codex = (event: string, input: Record<string, unknown>) => handleCodexHook(event, input, `${event}-${raw++}`);

const TOOLS: ToolDriver[] = [
  {
    name: "Claude Code",
    start: (root, s) => JSON.parse(handleClaudeHook("SessionStart", { session_id: s, cwd: root, source: "startup" })!).hookSpecificOutput.additionalContext,
    edit: (root, s, rel) => handleClaudeHook("PostToolUse", { session_id: s, cwd: root, tool_name: "Edit", tool_input: { file_path: join(root, rel) } }),
  },
  {
    name: "Codex",
    start: (_root, s) => JSON.parse(codex("SessionStart", { session_id: s, source: "startup" })!).hookSpecificOutput.additionalContext,
    edit: (_root, s, rel) => void codex("PostToolUse", { session_id: s, turn_id: `t${raw}`, tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Update File: ${rel}\n@@\n-a\n+b\n*** End Patch` } }),
  },
  {
    name: "Gemini CLI",
    start: (root, s) => JSON.parse(handleGeminiHook("SessionStart", { session_id: s, cwd: root, source: "startup" })!).hookSpecificOutput.additionalContext,
    edit: (root, s, rel) => void handleGeminiHook("AfterTool", { session_id: s, cwd: root, tool_name: "replace", tool_input: { file_path: join(root, rel) } }),
  },
  {
    name: "Antigravity CLI",
    start: (root, s) => JSON.parse(handleAgyHook("SessionStart", { conversationId: s, workspacePaths: [root] })!).injectSteps[0].systemMessage.systemMessage,
    edit: (root, s, rel) => void handleAgyHook("PostToolUse", { conversationId: s, workspacePaths: [root], toolCall: { name: "edit_file", args: { Path: join(root, rel) } }, error: "" }),
  },
  {
    name: "Kiro",
    start: (root, s) => handleKiroHook("SessionStart", { session_id: s, cwd: root })!,
    edit: (root, s, rel) => void handleKiroHook("PostToolUse", { session_id: s, cwd: root, tool_name: "str_replace", tool_input: {}, tool_response: `Replaced text in ${rel}` }),
  },
  {
    name: "Cursor",
    start: (root, s) => JSON.parse(handleCursorHook("sessionStart", { conversation_id: s, workspace_roots: [root] })!).additional_context,
    edit: (root, s, rel) => void handleCursorHook("postToolUse", { conversation_id: s, workspace_roots: [root], tool_name: "Edit", tool_input: { file_path: join(root, rel) } }),
  },
];

const TASKS = `# Implementation plan

- [x] 1. Create the items table and repository
- [ ] 2. Implement listItems with cursor pagination
  - [ ] 2.1 Encode and decode the cursor
- [ ] 3. Add the GET /items handler`;

function repo(kind: "aidlc" | "spec" | "none"): string {
  const root = makeRepo(kind === "aidlc" ? {} : undefined);
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "items.ts"), "export {}\n");
  if (kind === "spec") {
    const dir = join(root, ".kiro", "specs", "items-api");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "requirements.md"), "# Requirements\n\n1. GET /items SHALL return at most 100 items.");
    writeFileSync(join(dir, "design.md"), "# Design\n\n## Pagination\nOpaque cursor. Default page size 20, maximum 100.");
    writeFileSync(join(dir, "tasks.md"), TASKS);
  }
  return root;
}

const summaries = (root: string) =>
  openStore(root)
    .store.recordsSince(0)
    .map((r) => r.summary);

for (const tool of TOOLS) {
  describe(tool.name, () => {
    test("with AI-DLC: the handoff names the intent and stage; edits are logged", () => {
      const root = repo("aidlc");
      writeState(root, {});
      const ctx = tool.start(root, "s1");
      expect(ctx).toContain("intent 251210-inventory-api");
      expect(ctx).toContain("Code Generation");
      tool.edit(root, "s1", "src/items.ts");
      expect(openStore(root).store.intent).toBe("251210-inventory-api");
      expect(summaries(root).some((s) => s.includes("src/items.ts"))).toBe(true);
    });

    test("with a Kiro spec and no AI-DLC: the spec travels as knowledge; finished tasks are logged", () => {
      const root = repo("spec");
      const ctx = tool.start(root, "s1");
      expect(ctx).toContain("Kiro spec items-api · Tasks · 1 of 4 tasks done · next: 2. Implement listItems with cursor pagination");
      expect(ctx).toContain("- [ ] 2. Implement listItems with cursor pagination  ← next");
      expect(ctx).toContain("GET /items SHALL return at most 100 items.");
      expect(ctx).toContain("Default page size 20, maximum 100.");
      writeFileSync(join(root, ".kiro/specs/items-api/tasks.md"), TASKS.replace("- [ ] 2.1", "- [x] 2.1"));
      tool.edit(root, "s1", ".kiro/specs/items-api/tasks.md");
      const logged = summaries(root);
      expect(openStore(root).store.intent).toBe("spec-items-api");
      expect(logged).toContain("Kiro spec items-api updated: tasks.md");
      expect(logged).toContain("Task done: 2.1 Encode and decode the cursor");
    });

    test("with neither: work is handed off under the default work item", () => {
      const root = repo("none");
      const ctx = tool.start(root, "s1");
      expect(ctx).toContain("intent default");
      tool.edit(root, "s1", "src/items.ts");
      expect(openStore(root).store.intent).toBe("default");
      expect(summaries(root).some((s) => s.includes("src/items.ts"))).toBe(true);
    });
  });
}
