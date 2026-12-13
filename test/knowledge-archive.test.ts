import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildContext, openStore } from "../src/handoff.ts";
import { sessionStart } from "../src/hooks.ts";
import { initRepo } from "../src/init.ts";
import { knowledgeSection, readKnowledge, remember, rememberFromBrief } from "../src/knowledge.ts";
import { handleMessage } from "../src/mcp.ts";
import { search } from "../src/search.ts";
import { captureFromHook, captureTranscript, fromCodex, listSessions, parseDocument, readEntries, sessionKey } from "../src/transcript.ts";
import { makeRepo } from "./helpers.ts";

// Fake keys, assembled at run time so secret scanners do not flag the source.
const FAKE_STRIPE = ["sk", "live", ""].join("_");

function setUp(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), "{}\n");
  return root;
}

const claudeLine = (type: "user" | "assistant", content: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type, timestamp: "2026-12-12T10:00:00.000Z", message: { role: type, content }, ...extra });

function call(root: string, tool: string, name: string, args: Record<string, unknown> = {}): string {
  const res = handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { root, tool, session: "s" }) as any;
  return res.result.content[0].text as string;
}

describe("conversation archive", () => {
  test("Claude Code transcript: messages, tool calls and results kept; bookkeeping, thinking and sub-agents skipped; secrets masked", () => {
    const root = setUp();
    const file = join(root, "claude.jsonl");
    writeFileSync(
      file,
      [
        JSON.stringify({ type: "queue-operation", operation: "x" }),
        claudeLine("user", `Use Postgres, not DynamoDB. Stripe key is ${FAKE_STRIPE}ABCDEF1234567890xyz`),
        claudeLine("assistant", [{ type: "thinking", thinking: "private" }, { type: "text", text: "Switching the store to Postgres." }]),
        claudeLine("assistant", [{ type: "tool_use", name: "Bash", input: { command: "bun test" } }]),
        claudeLine("user", [{ type: "tool_result", content: "126 pass" }]),
        claudeLine("assistant", [{ type: "text", text: "sub-agent chatter" }], { isSidechain: true }),
        claudeLine("user", "<command-name>/clear</command-name>"),
        JSON.stringify({ type: "api-request-blob", message: { role: "user", content: "duplicate" } }),
      ].join("\n") + "\n",
    );
    expect(captureTranscript(root, "claude-code", "abc", file)).toBe(4);
    const entries = readEntries(root, sessionKey("claude-code", "abc"));
    expect(entries.map((e) => e.role)).toEqual(["user", "assistant", "tool", "tool"]);
    expect(entries[0]!.text).toContain("Use Postgres, not DynamoDB");
    expect(entries[0]!.text).not.toContain("ABCDEF1234567890");
    expect(entries[0]!.text).toContain("sk_live_****");
    expect(entries[1]!.text).toBe("Switching the store to Postgres.");
    expect(entries[2]!.text).toBe("→ Bash bun test");
    expect(entries[3]!.text).toBe("← 126 pass");
  });

  test("incremental: each capture adds only new complete lines, and a half-written last line waits", () => {
    const root = setUp();
    const file = join(root, "t.jsonl");
    writeFileSync(file, `${claudeLine("user", "first")}\n`);
    expect(captureTranscript(root, "claude-code", "inc", file)).toBe(1);
    expect(captureTranscript(root, "claude-code", "inc", file)).toBe(0);
    const third = claudeLine("user", "third");
    appendFileSync(file, `${claudeLine("assistant", [{ type: "text", text: "second" }])}\n${third.slice(0, 20)}`);
    expect(captureTranscript(root, "claude-code", "inc", file)).toBe(1); // "second"; the half line waits
    appendFileSync(file, `${third.slice(20)}\n`);
    expect(captureTranscript(root, "claude-code", "inc", file)).toBe(1); // now "third"
    const entries = readEntries(root, sessionKey("claude-code", "inc"));
    expect(entries.map((e) => [e.n, e.text])).toEqual([
      [1, "first"],
      [2, "second"],
      [3, "third"],
    ]);
    expect(listSessions(root)[0]!.entries).toBe(3);
  });

  test("Codex rollout: the person's words from user_message, not injected context; replies, calls and output kept", () => {
    const line = (type: string, payload: Record<string, unknown>) => ({ type, timestamp: "2026-12-12T11:00:00Z", payload });
    const items = [
      line("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: "instructions" }] }),
      line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>…" }] }),
      line("event_msg", { type: "user_message", message: "Continue the billing work" }),
      line("response_item", { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["bun", "test"] }) }),
      line("response_item", { type: "function_call_output", output: "ok" }),
      line("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Tests pass." }] }),
    ];
    const raws = items.flatMap((i) => fromCodex(i as Record<string, unknown>));
    expect(raws.map((r) => [r.role, r.text])).toEqual([
      ["user", "Continue the billing work"],
      ["tool", '→ shell ["bun","test"]'],
      ["tool", "← ok"],
      ["assistant", "Tests pass."],
    ]);
  });

  test("Gemini CLI session JSON: user and gemini messages with tool calls, rebuilt from the whole file", () => {
    const root = setUp();
    const file = join(root, "session.json");
    const doc = {
      sessionId: "g1",
      messages: [
        { type: "user", timestamp: "2026-12-12T12:00:00Z", content: [{ text: "Add rate limits" }] },
        { type: "gemini", timestamp: "2026-12-12T12:00:05Z", content: "Adding a token bucket.", toolCalls: [{ name: "write_file", args: { file_path: "src/limit.ts" }, result: "written" }] },
        { type: "info", content: "ignored" },
      ],
    };
    expect(parseDocument(doc).map((r) => r.role)).toEqual(["user", "assistant", "tool", "tool"]);
    writeFileSync(file, JSON.stringify(doc));
    expect(captureTranscript(root, "gemini-cli", "g1", file)).toBe(4);
    expect(captureTranscript(root, "gemini-cli", "g1", file)).toBe(4); // whole file again: same 4, not 8
    expect(readEntries(root, sessionKey("gemini-cli", "g1"))).toHaveLength(4);
  });

  test("Kiro (no transcript file): the prompt and the agent's last reply come from the hooks", () => {
    const root = setUp();
    captureFromHook(root, "kiro", "kiro", "k1", "UserPromptSubmit", { prompt: "Write the spec for exports" });
    captureFromHook(root, "kiro", "kiro", "k1", "PostToolUse", { tool_name: "fsWrite" });
    captureFromHook(root, "kiro", "kiro", "k1", "Stop", { last_assistant_message: "Spec written: requirements.md" });
    expect(readEntries(root, sessionKey("kiro", "k1")).map((e) => [e.role, e.text])).toEqual([
      ["user", "Write the spec for exports"],
      ["assistant", "Spec written: requirements.md"],
    ]);
  });

  test("tools with a transcript capture only at turn end, compaction or session end", () => {
    const root = setUp();
    const file = join(root, "c.jsonl");
    writeFileSync(file, `${claudeLine("user", "hello")}\n`);
    captureFromHook(root, "claude", "claude-code", "c1", "PostToolUse", { transcript_path: file });
    expect(listSessions(root)).toHaveLength(0);
    captureFromHook(root, "claude", "claude-code", "c1", "Stop", { transcript_path: file });
    expect(listSessions(root)[0]!.entries).toBe(1);
    captureFromHook(root, "agy", "antigravity", "a1", "Stop", { transcriptPath: file });
    expect(listSessions(root).map((s) => s.tool).sort()).toEqual(["antigravity", "claude-code"]);
  });
});

describe("project knowledge", () => {
  test("remember keeps one entry per fact, masks secrets and renders KNOWLEDGE.md", () => {
    const root = setUp();
    const by = { tool: "claude-code", session: "s", source: "agent" as const };
    expect(remember(root, { category: "convention", title: "Money is stored in cents", text: `token ${FAKE_STRIPE}ABCDEFGHIJ123456` }, by)).not.toBeNull();
    expect(remember(root, { category: "convention", title: "money is stored in CENTS!" }, by)).toBeNull();
    const entries = readKnowledge(root);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.text).toContain("sk_live_****");
    const md = readFileSync(join(root, ".bees", "knowledge", "KNOWLEDGE.md"), "utf8");
    expect(md).toContain("## Conventions");
    expect(md).toContain("**Money is stored in cents**");
  });

  test("a brief's decisions and rejected options become knowledge", () => {
    const root = setUp();
    const added = rememberFromBrief(
      root,
      { decisions: "- Use Postgres: Aurora Serverless v2 scales to zero\n- Keep prompts local", rejected: "* DynamoDB — no joins for the board\n- none" },
      { tool: "codex", session: "s" },
    );
    expect(added).toBe(3);
    const byCat = readKnowledge(root).map((e) => [e.category, e.title, e.text ?? ""]);
    expect(byCat).toEqual([
      ["decision", "Use Postgres", "Aurora Serverless v2 scales to zero"],
      ["decision", "Keep prompts local", ""],
      ["rejected", "DynamoDB", "no joins for the board"],
    ]);
    expect(rememberFromBrief(root, { decisions: "- Use Postgres: again" }, { tool: "codex", session: "s" })).toBe(0);
  });

  test("the knowledge section stays within its budget and says how to read the rest", () => {
    const root = setUp();
    for (let i = 0; i < 40; i++) remember(root, { category: "fact", title: `Fact number ${i} about the system design` }, { tool: "t", session: "s", source: "cli" });
    const section = knowledgeSection(root, 800);
    expect(section.length).toBeLessThanOrEqual(900);
    expect(section).toContain("40 entries");
    expect(section).toContain("more: bees_get_knowledge");
  });
});

describe("handoff, search and MCP tools", () => {
  test("Claude → Codex: Codex's session start names Claude's archived conversation and the knowledge; Codex can read and search it", () => {
    const root = setUp();
    const file = join(root, "claude.jsonl");
    const lines = [claudeLine("user", "We chose Stripe Checkout because it handles tax")];
    for (let i = 0; i < 70; i++) lines.push(claudeLine("assistant", [{ type: "text", text: `step ${i}` }]));
    writeFileSync(file, `${lines.join("\n")}\n`);
    captureFromHook(root, "claude", "claude-code", "claude-session-1", "Stop", { transcript_path: file });
    remember(root, { category: "decision", title: "Stripe Checkout for payments", text: "handles tax" }, { tool: "claude-code", session: "claude-session-1", source: "agent" });

    const context = sessionStart(root, "codex", "codex-1", "startup", { record: true });
    expect(context).toContain("## Project knowledge");
    expect(context).toContain("Stripe Checkout for payments");
    expect(context).toContain("## Earlier conversations, archived in full");
    expect(context).toContain("Claude Code · 71 messages");
    expect(context).toContain("bees_search");

    // Codex reads the latest session from another tool by default: the last page first, then earlier pages.
    const last = call(root, "codex", "bees_get_transcript");
    expect(last).toContain("claude-code-claude-session-1");
    expect(last).toContain("messages 12–71 of 71");
    expect(last).toContain("earlier: from=1");
    const first = call(root, "codex", "bees_get_transcript", { session: "claude-session-1", from: 1, limit: 5 });
    expect(first).toContain("We chose Stripe Checkout because it handles tax");

    const found = call(root, "codex", "bees_search", { query: "stripe tax" });
    expect(found).toContain("knowledge [decision] Stripe Checkout for payments");
    expect(found).toContain("transcript claude-code-claude-session-1 #1 (user)");
  });

  test("search covers the change log too, newest first among equal scores", () => {
    const root = setUp();
    const { store } = openStore(root);
    store.append({ tool: "cursor", session: "x", agent: "main", kind: "prompt", summary: "rename the invoices table", text: "rename the invoices table to bills" });
    const hits = search(root, "invoices table");
    expect(hits[0]!.where).toContain("(prompt, cursor)");
    expect(search(root, "nothing-like-this")).toEqual([]);
  });

  test("bees_save_handoff keeps the brief's decisions and the learnings as knowledge; bees_remember adds one fact", () => {
    const root = setUp();
    const saved = call(root, "claude-code", "bees_save_handoff", {
      where: "Billing done",
      next: "Add invoices page",
      decisions: "- Prices live in Stripe, not in code",
      learnings: "- Run bun test from packages/cli\n- The API pauses Aurora after 10 minutes",
    });
    expect(saved).toContain("3 new facts added to the project knowledge");
    expect(call(root, "codex", "bees_remember", { category: "gotcha", title: "Webhook needs the raw body" })).toContain("Kept in the project knowledge as gotcha");
    expect(call(root, "codex", "bees_remember", { category: "gotcha", title: "Webhook needs the raw body" })).toContain("Already");
    const knowledge = call(root, "kiro", "bees_get_knowledge");
    expect(knowledge).toContain("Prices live in Stripe, not in code");
    expect(knowledge).toContain("Run bun test from packages/cli");
    expect(knowledge).toContain("Webhook needs the raw body");
    const { store, state } = openStore(root);
    expect(buildContext(store, state, { tool: "kiro", session: "k", budget: 8000 })).toContain("[gotcha] Webhook needs the raw body");
  });

  test("bees init keeps conversations out of git and lets the knowledge merge as a union", () => {
    const root = makeRepo({});
    initRepo(root, { claude: false, mcp: false, codex: false, gemini: false, agy: false, kiro: false, cursor: false });
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toContain(".bees/transcripts/");
    expect(readFileSync(join(root, ".gitattributes"), "utf8")).toContain(".bees/knowledge/entries.jsonl merge=union");
    expect(existsSync(join(root, ".bees", "config.json"))).toBe(true);
  });
});

describe("AI-DLC decisions and Kiro specs in the project knowledge", () => {
  const auditBlock = (event: string, fields: Record<string, string>) =>
    [`## ${event}`, "**Timestamp**: 2026-12-12T09:00:00Z", `**Event**: ${event}`, ...Object.entries(fields).map(([k, v]) => `**${k}**: ${v}`), "", "---", ""].join("\n");

  test("approvals, answers, requested changes and learned rules become knowledge; open questions and stage completions don't", async () => {
    const root = setUp();
    const { writeState, INTENT } = await import("./helpers.ts");
    writeState(root, {});
    const audit = join(root, "aidlc", "spaces", "default", "intents", INTENT, "audit");
    mkdirSync(audit, { recursive: true });
    writeFileSync(
      join(audit, "mac.md"),
      auditBlock("GATE_APPROVED", { Stage: "application-design", "User Input": "Approve", "Person Reply": "Keep DynamoDB single-table", "Brief Digest": "sha256:x" }) +
        auditBlock("GATE_REJECTED", { Stage: "code-generation", Feedback: "Don't use an ORM, write SQL" }) +
        auditBlock("QUESTION_ANSWERED", { Details: "Q3: Cursor pagination, max page 100" }) +
        auditBlock("RULE_LEARNED", { Rule: "Always add an index for tenant_id" }) +
        auditBlock("DECISION_RECORDED", { Decision: "Which queue?" }) +
        auditBlock("STAGE_COMPLETED", { Stage: "requirements-analysis" }),
    );
    openStore(root); // imports the audit trail
    const entries = readKnowledge(root).filter((e) => e.source === "aidlc");
    expect(entries.map((e) => e.category)).toEqual(["decision", "rejected", "decision", "convention"]);
    expect(entries[0]!.title).toBe(`Gate approved: application-design (AI-DLC ${INTENT})`);
    expect(entries[0]!.text).toContain("Person Reply: Keep DynamoDB single-table");
    expect(entries[0]!.text).not.toContain("sha256:x");
    expect(entries[1]!.title).toContain("Changes requested: Don't use an ORM, write SQL");
    expect(entries[3]!.title).toContain("Rule learned: Always add an index for tenant_id");
    openStore(root);
    expect(readKnowledge(root).filter((e) => e.source === "aidlc")).toHaveLength(4); // read once, not again
    const md = readFileSync(join(root, ".bees", "knowledge", "KNOWLEDGE.md"), "utf8");
    expect(md).toContain("## Rejected options");
    expect(md).toContain("## Conventions");
  });

  test("each Kiro spec is one knowledge entry, kept current as tasks finish, and stays when another spec is active", () => {
    const root = setUp();
    const spec = (name: string, tasks: string) => {
      const dir = join(root, ".kiro", "specs", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "requirements.md"), "# Requirements Document\n\n## Requirement 1: List items\n## Requirement 2: Paginate\n");
      writeFileSync(join(dir, "design.md"), "# Design\n\n## Data model\n## API\n");
      writeFileSync(join(dir, "tasks.md"), tasks);
    };
    spec("items-api", "- [x] 1. Create table\n- [ ] 2. Add handler\n");
    openStore(root);
    let [entry] = readKnowledge(root).filter((e) => e.source === "kiro-spec");
    expect(entry!.category).toBe("architecture");
    expect(entry!.title).toBe("Kiro spec items-api");
    expect(entry!.text).toContain("Files: .kiro/specs/items-api/");
    expect(entry!.text).toContain("1 of 2 tasks done; next: 2. Add handler");
    expect(entry!.text).toContain("Requirements: Requirement 1: List items · Requirement 2: Paginate");
    expect(entry!.text).toContain("Design: Data model · API");

    spec("items-api", "- [x] 1. Create table\n- [x] 2. Add handler\n");
    spec("exports", "- [ ] 1. CSV export\n");
    openStore(root);
    const specs = readKnowledge(root).filter((e) => e.source === "kiro-spec");
    expect(specs.map((e) => e.title)).toEqual(["Kiro spec items-api (all tasks done)", "Kiro spec exports"]);
    expect(specs[0]!.text).toContain("2 of 2 tasks done");
    const lines = readFileSync(join(root, ".bees", "knowledge", "entries.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(3); // items-api twice (updated), exports once
    openStore(root);
    expect(readFileSync(join(root, ".bees", "knowledge", "entries.jsonl"), "utf8").trim().split("\n")).toHaveLength(3); // unchanged: nothing written
  });
});
