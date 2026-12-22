import { describe, expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handleClaudeHook } from "../src/claude.ts";
import { buildContext, openStore, rebuildBrief } from "../src/handoff.ts";
import { handleKiroHook } from "../src/kiro.ts";
import { parseTasks } from "../src/kiro-spec.ts";
import { Store } from "../src/store.ts";
import { makeRepo, writeState } from "./helpers.ts";

const REQUIREMENTS = `# Requirements: items API

## Requirement 1: List items
**User story:** As a shopper, I want to list items page by page.

#### Acceptance criteria
1. WHEN a client calls GET /items THEN the system SHALL return at most 100 items.
2. WHEN more items exist THEN the system SHALL return a cursor for the next page.`;

const DESIGN = `# Design: items API

## Data model
Single DynamoDB table, partition key tenantId, sort key itemId.

## Pagination
Opaque base64 cursor wrapping the last itemId. Default page size 20, maximum 100.`;

const TASKS = `# Implementation plan

- [x] 1. Create the items table and repository
- [ ] 2. Implement listItems with cursor pagination
  - [ ] 2.1 Encode and decode the cursor
  - [ ] 2.2 Enforce the 100-item limit
- [ ] 3. Add the GET /items handler and tests`;

function specRepo(name = "items-api", tasks = TASKS): string {
  const root = makeRepo(); // no AI-DLC
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), "{}");
  writeSpec(root, name, { requirements: REQUIREMENTS, design: DESIGN, tasks });
  return root;
}

function writeSpec(root: string, name: string, files: { requirements?: string; design?: string; tasks?: string }): void {
  const dir = join(root, ".kiro", "specs", name);
  mkdirSync(dir, { recursive: true });
  if (files.requirements) writeFileSync(join(dir, "requirements.md"), files.requirements);
  if (files.design) writeFileSync(join(dir, "design.md"), files.design);
  if (files.tasks) writeFileSync(join(dir, "tasks.md"), files.tasks);
}

const context = (out: string | undefined) => JSON.parse(out!).hookSpecificOutput.additionalContext as string;

describe("Kiro specs as handoff knowledge", () => {
  test("parses Kiro task lists: numbers, nesting, done and in progress", () => {
    const tasks = parseTasks(`${TASKS}\n- [-] 4. Wire the API route`);
    expect(tasks.map((t) => `${t.id}|${t.depth}|${t.done ? "x" : t.inProgress ? "-" : " "}`)).toEqual([
      "1|0|x",
      "2|0| ",
      "2.1|1| ",
      "2.2|1| ",
      "3|0| ",
      "4|0|-",
    ]);
    expect(tasks[1]!.title).toBe("Implement listItems with cursor pagination");
  });

  test("without AI-DLC, the spec is the work item, with phase, progress and next task", () => {
    const root = specRepo();
    const { store, state } = openStore(root);
    expect(store.intent).toBe("spec-items-api");
    expect(state).toMatchObject({ phase: "Kiro spec", stage: "Tasks", scope: "items-api", status: "1 of 5 tasks done", next: "2. Implement listItems with cursor pagination" });
  });

  test("AI-DLC still wins when both are present", () => {
    const root = specRepo();
    writeState(root, {});
    expect(openStore(root).store.intent).toBe("251210-inventory-api");
  });

  test("Claude Code starts with the whole spec: tasks, requirements and design", () => {
    const root = specRepo();
    const ctx = context(handleClaudeHook("SessionStart", { session_id: "c1", cwd: root, source: "startup" }));
    expect(ctx).toContain("[AgentBees handoff] Kiro spec items-api · Tasks · 1 of 5 tasks done · next: 2. Implement listItems with cursor pagination");
    expect(ctx).toContain("- [ ] 2. Implement listItems with cursor pagination  ← next");
    expect(ctx).toContain("  - [ ] 2.1 Encode and decode the cursor");
    expect(ctx).toContain("THEN the system SHALL return at most 100 items.");
    expect(ctx).toContain("Opaque base64 cursor wrapping the last itemId.");
  });

  test("a spec too long for the handoff keeps the tasks and points to the documents; full shows all", () => {
    const root = makeRepo();
    const longDesign = `${DESIGN}\n\n## Error handling\n${"Detail line about retries and errors. ".repeat(400)}`;
    writeSpec(root, "items-api", { requirements: REQUIREMENTS, design: longDesign, tasks: TASKS });
    const { store, state } = openStore(root);
    const tight = buildContext(store, state, { tool: "claude-code", session: "c1", budget: 8000 });
    expect(tight).toContain("- [ ] 2. Implement listItems with cursor pagination  ← next");
    expect(tight).toContain("### Design: too long to include, read .kiro/specs/items-api/design.md");
    expect(tight).toContain("## Error handling");
    const full = buildContext(store, state, { tool: "claude-code", session: "c1", budget: Number.POSITIVE_INFINITY });
    expect(full).toContain("Detail line about retries and errors.");
  });

  test("newly checked tasks and spec edits are logged, whichever tool made them", () => {
    const root = specRepo();
    handleKiroHook("SessionStart", { session_id: "k1", cwd: root }); // remembers task 1 as already done
    handleKiroHook("PostToolUse", { session_id: "k1", cwd: root, tool_name: "execute_bash", tool_input: { command: "ls" } });
    writeSpec(root, "items-api", { tasks: TASKS.replace("- [ ] 2.1", "- [x] 2.1") });
    handleKiroHook("PostToolUse", { session_id: "k1", cwd: root, tool_name: "execute_bash", tool_input: { command: "sed -i '' ... tasks.md" } });
    writeSpec(root, "items-api", { design: `${DESIGN}\n\n## Caching\nNone for now.` });
    handleClaudeHook("PostToolUse", { session_id: "c1", cwd: root, tool_name: "Edit", tool_input: { file_path: join(root, ".kiro/specs/items-api/design.md") } });
    const summaries = new Store(root, "spec-items-api").records().map((r) => r.summary);
    expect(summaries).toContain("Task done: 2.1 Encode and decode the cursor");
    expect(summaries).not.toContain("Task done: 1. Create the items table and repository");
    expect(summaries).toContain("Kiro spec items-api updated: design.md");
    // The spec's progress, for the Board: a workflow plan record that the agent's task list section ignores.
    const plan = new Store(root, "spec-items-api").records().filter((r) => r.kind === "plan").at(-1)!;
    expect(plan.agent).toBe("workflow");
    expect(plan.summary).toMatch(/^Kiro spec items-api: \d+ of \d+ tasks · next: /);
    // The same counts as structured progress, for the Board and Pro.
    const [, done, total] = /: (\d+) of (\d+) tasks/.exec(plan.summary)!;
    expect(plan.progress).toEqual({ spec: "items-api", done: Number(done), total: Number(total) });
    const { store, state } = openStore(root);
    expect(buildContext(store, state, { tool: "codex", session: "x", budget: 20_000 })).not.toContain("## Plan (");
  });

  test("an automatic brief names the Kiro spec and its next task", () => {
    const root = specRepo();
    const { store, state } = openStore(root);
    const brief = rebuildBrief(store, state, { tool: "kiro", session: "k1" });
    expect(brief.body).toContain("Kiro spec items-api · Tasks (1 of 5 tasks done).");
    expect(brief.body).toContain("Next Kiro task: 2. Implement listItems with cursor pagination");
    expect(brief.body).not.toContain("AI-DLC");
  });

  test("each spec has its own handoff; the spec changed most recently is current", () => {
    const root = specRepo("items-api");
    writeSpec(root, "user-auth", { requirements: "# Requirements: user auth\n\n## Requirement 1: Sign in" });
    const old = new Date(Date.now() - 60_000);
    for (const f of ["requirements.md", "design.md", "tasks.md"]) utimesSync(join(root, ".kiro/specs/items-api", f), old, old);
    const { store, state } = openStore(root);
    expect(store.intent).toBe("spec-user-auth");
    expect(state.stage).toBe("Requirements");
  });
});
