import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseAuditBlocks } from "../src/aidlc-audit.ts";
import { handleAgyHook } from "../src/antigravity.ts";
import { handleClaudeHook } from "../src/claude.ts";
import { handleCodexHook } from "../src/codex.ts";
import { handleCursorHook } from "../src/cursor.ts";
import { handleGeminiHook } from "../src/gemini.ts";
import { buildContext, DEFAULT_CONFIG, openStore, rebuildBrief } from "../src/handoff.ts";
import { handleKiroHook } from "../src/kiro.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

const auditDir = (root: string) => join(root, "aidlc", "spaces", "default", "intents", INTENT, "audit");

const GATE = [
  "## Gate Approved",
  "**Timestamp**: 2026-12-10T12:10:00Z",
  "**Event**: GATE_APPROVED",
  "**Stage**: application-design",
  "**User Input**: Approve",
  "**Brief Digest**: sha256:abc123",
  "**Person Reply**: Approve, but keep the DynamoDB table single-table.",
  "Also name the GSI by tenant.",
  "**Message Id**: m-77",
  "**Git Name**: Pat",
  "",
  "---",
  "",
].join("\n");

const ANSWER = [
  "## Question Answered",
  "**Timestamp**: 2026-12-10T12:12:00Z",
  "**Event**: QUESTION_ANSWERED",
  "**Stage**: requirements-analysis",
  "**Details**: Q3: Cursor pagination, max page 100",
  "**Person Reply**: Cursor pagination, max page 100",
  "",
  "---",
  "",
].join("\n");

const NOISE = ["## Stage Start", "**Timestamp**: 2026-12-10T12:00:00Z", "**Event**: STAGE_STARTED", "**Stage**: code-generation", "", "---", ""].join(
  "\n",
);

describe("prompts are recorded in full", () => {
  test("Claude Code: a long prompt keeps every word in `text`; the summary stays one line; secrets are masked", () => {
    const root = beesRepo();
    const long = `Please refactor the items API. ${"Keep cursor pagination and add tests for every edge case. ".repeat(30)}token=abcd1234secret`;
    handleClaudeHook("UserPromptSubmit", { session_id: "c1", cwd: root, prompt: long });
    const [record] = new Store(root, INTENT).records();
    expect(record!.kind).toBe("prompt");
    expect(record!.text!.length).toBeGreaterThan(1500);
    expect(record!.text).toContain("Please refactor the items API.");
    expect(record!.text).not.toContain("abcd1234secret");
    expect(record!.summary.length).toBeLessThanOrEqual(200);
  });

  test("every tool records the person's prompt; Codex sub-agent briefs and empty prompts are skipped", () => {
    const root = beesRepo();
    handleCodexHook("UserPromptSubmit", { session_id: "x1", prompt: "codex: add tests" }, '{"a":1}');
    handleCodexHook("UserPromptSubmit", { session_id: "x1", agent_id: "sub-1", prompt: "brief for a sub-agent" }, '{"a":2}');
    handleGeminiHook("BeforeAgent", { session_id: "g1", cwd: root, prompt: "gemini: explain the schema" });
    handleKiroHook("UserPromptSubmit", { session_id: "k1", cwd: root, prompt: "kiro: write handlers" });
    handleKiroHook("UserPromptSubmit", { session_id: "k1", cwd: root, prompt: "" });
    expect(JSON.parse(handleCursorHook("beforeSubmitPrompt", { conversation_id: "u1", workspace_roots: [root], prompt: "cursor: rename" })!)).toEqual({
      continue: true,
    });
    handleAgyHook("PostToolUse", { conversationId: "a1", workspacePaths: [root], lastUserInput: "agy: add a cursor", toolCall: { name: "read_file", args: {} } });
    handleAgyHook("Stop", { conversationId: "a1", workspacePaths: [root], lastUserInput: "agy: add a cursor" });
    const prompts = new Store(root, INTENT)
      .records()
      .filter((r) => r.kind === "prompt")
      .map((r) => `${r.tool}|${r.text}`);
    expect(prompts).toEqual([
      "codex|codex: add tests",
      "gemini-cli|gemini: explain the schema",
      "kiro|kiro: write handlers",
      "cursor|cursor: rename",
      "antigravity|agy: add a cursor",
    ]);
  });
});

describe("AI-DLC decisions are imported in full", () => {
  test("parses AI-DLC audit blocks, including multi-line fields", () => {
    const blocks = parseAuditBlocks(GATE + ANSWER);
    expect(blocks.map((b) => b.event)).toEqual(["GATE_APPROVED", "QUESTION_ANSWERED"]);
    expect(blocks[0]!.fields.find(([k]) => k === "Person Reply")![1]).toBe(
      "Approve, but keep the DynamoDB table single-table.\nAlso name the GSI by tenant.",
    );
  });

  test("imports decision events with every useful field, drops fingerprints and ids, and never imports twice", () => {
    const root = beesRepo();
    mkdirSync(auditDir(root), { recursive: true });
    writeFileSync(join(auditDir(root), "mac-clone1.md"), NOISE + GATE);
    openStore(root);
    openStore(root);
    let records = new Store(root, INTENT).records();
    expect(records).toHaveLength(1);
    const gate = records[0]!;
    expect(gate.tool).toBe("aidlc");
    expect(gate.kind).toBe("approval");
    expect(gate.stage).toBe("application-design");
    expect(gate.summary).toBe("Gate approved: application-design");
    expect(gate.text).toContain("Person Reply: Approve, but keep the DynamoDB table single-table.\nAlso name the GSI by tenant.");
    expect(gate.text).toContain("User Input: Approve");
    expect(gate.text!.startsWith("Recorded by AI-DLC: 2026-12-10T12:10:00Z")).toBe(true);
    expect(gate.text).not.toContain("Brief Digest");
    expect(gate.text).not.toContain("m-77");
    expect(gate.text).not.toContain("Git Name");

    appendFileSync(join(auditDir(root), "mac-clone1.md"), ANSWER);
    openStore(root);
    records = new Store(root, INTENT).records();
    expect(records.map((r) => r.kind)).toEqual(["approval", "answer"]);
    expect(records[1]!.text).toContain("Details: Q3: Cursor pagination, max page 100");
  });

  test("a block still being written is read once it is complete", () => {
    const root = beesRepo();
    mkdirSync(auditDir(root), { recursive: true });
    const path = join(auditDir(root), "mac-clone1.md");
    writeFileSync(path, GATE + ANSWER.slice(0, 60)); // half a block, no trailing newline
    openStore(root);
    expect(new Store(root, INTENT).records().map((r) => r.kind)).toEqual(["approval"]);
    appendFileSync(path, ANSWER.slice(60));
    openStore(root);
    expect(new Store(root, INTENT).records().map((r) => r.kind)).toEqual(["approval", "answer"]);
  });
});

describe("the handoff shows prompts and decisions in full", () => {
  test("full text appears under its line, labelled by who said it", () => {
    const root = beesRepo();
    mkdirSync(auditDir(root), { recursive: true });
    writeFileSync(join(auditDir(root), "mac-clone1.md"), GATE);
    handleKiroHook("UserPromptSubmit", { session_id: "k1", cwd: root, prompt: "Add a cursor parameter.\nKeep the default page size at 20." });
    const { store, state } = openStore(root);
    const ctx = buildContext(store, state, { tool: "claude-code", session: "c9", budget: 8000 });
    expect(ctx).toContain("AI-DLC [application-design]: Gate approved: application-design");
    expect(ctx).toContain("    Person Reply: Approve, but keep the DynamoDB table single-table.");
    expect(ctx).toContain("    Also name the GSI by tenant.");
    expect(ctx).toContain("You → Kiro [code-generation]: \n    Add a cursor parameter.\n    Keep the default page size at 20.");
  });

  test("when space runs out, older full texts are shortened first and the newest stays complete; full shows all", () => {
    const root = beesRepo();
    const store = new Store(root, INTENT);
    for (let i = 1; i <= 6; i++) {
      store.append({ tool: "claude-code", session: "c1", agent: "main", kind: "prompt", summary: `prompt ${i}`, text: `prompt ${i} ${"word ".repeat(150)}` });
    }
    const { state } = openStore(root);
    const tight = buildContext(store, state, { tool: "kiro", session: "k1", budget: 3000 });
    expect(tight).toContain("shortened");
    expect(tight).toContain(`prompt 6 ${"word ".repeat(150)}`.trimEnd());
    expect(tight).not.toContain(`prompt 1 ${"word ".repeat(150)}`.trimEnd());
    const full = buildContext(store, state, { tool: "kiro", session: "k1", budget: Number.POSITIVE_INFINITY });
    expect(full).toContain(`prompt 1 ${"word ".repeat(150)}`.trimEnd());
    expect(full).not.toContain("shortened");
  });

  test("an automatic brief carries AI-DLC decisions in full", () => {
    const root = beesRepo();
    mkdirSync(auditDir(root), { recursive: true });
    writeFileSync(join(auditDir(root), "mac-clone1.md"), GATE + ANSWER);
    const { store, state } = openStore(root);
    const brief = rebuildBrief(store, state, { tool: "kiro", session: "k1" });
    expect(brief.body).toContain("## Decisions");
    expect(brief.body).toContain("Also name the GSI by tenant.");
    expect(brief.body).toContain("Q3: Cursor pagination, max page 100");
  });
});
