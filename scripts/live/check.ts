#!/usr/bin/env bun
/**
 * After a live session, report what reached bees from one tool:
 *   bun scripts/live/check.ts <repo> <tool>      tool: claude, codex, gemini, agy, kiro, cursor
 * Shows which hook events arrived (.bees/hooks-seen.json), what the change log recorded (prompts, replies, plans,
 * decisions, file edits), and the payload keys captured with BEES_CAPTURE, so docs-based support can be checked
 * against the real thing. Exit code 1 when a required piece is missing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGY_EVENTS, CLAUDE_EVENTS, CODEX_EVENTS, CURSOR_EVENTS, GEMINI_EVENTS, KIRO_TRIGGERS } from "../../src/init.ts";

const [repo, tool] = process.argv.slice(2);
if (!repo || !tool) {
  console.error("usage: bun scripts/live/check.ts <repo> <tool>");
  process.exit(2);
}
const EXPECTED: Record<string, readonly string[]> = {
  claude: CLAUDE_EVENTS,
  codex: CODEX_EVENTS,
  gemini: GEMINI_EVENTS,
  agy: AGY_EVENTS,
  cursor: CURSOR_EVENTS,
  kiro: KIRO_TRIGGERS,
};
const TOOL_IDS: Record<string, string> = { claude: "claude-code", codex: "codex", gemini: "gemini-cli", agy: "antigravity", kiro: "kiro", cursor: "cursor" };
// Events that only fire in some sessions: missing ones are reported, not failed.
const OPTIONAL = new Set(["PreCompact", "PostCompact", "PreCompress", "StopFailure", "SessionEnd", "preCompact", "postToolUseFailure", "sessionEnd"]);

const bees = join(repo, ".bees");
const seen = existsSync(join(bees, "hooks-seen.json")) ? (JSON.parse(readFileSync(join(bees, "hooks-seen.json"), "utf8")) as Record<string, Record<string, string>>)[tool] ?? {} : {};
const expected = EXPECTED[tool] ?? [];
let failed = false;

console.log(`\n# ${tool}: hook events`);
for (const event of expected) {
  const at = seen[event];
  const mark = at ? "ok  " : OPTIONAL.has(event) ? "--  " : "MISS";
  if (!at && !OPTIONAL.has(event)) failed = true;
  console.log(`${mark} ${event}${at ? `  (last ${at})` : OPTIONAL.has(event) ? "  (not every session)" : ""}`);
}
const extra = Object.keys(seen).filter((e) => !expected.includes(e));
if (extra.length) console.log(`also seen: ${extra.join(", ")}`);

// The change log: every handoff folder's events.jsonl.
const records: { tool: string; kind: string; summary: string; files?: { path: string }[] }[] = [];
const handoffs = join(bees, "handoffs");
if (existsSync(handoffs)) {
  for (const d of readdirSync(handoffs)) {
    // A finished session's records move to archive/events-<seq>.jsonl.
    const archive = join(handoffs, d, "archive");
    const logs = [...(existsSync(archive) ? readdirSync(archive).sort().map((n) => join(archive, n)) : []), join(handoffs, d, "events.jsonl")];
    for (const f of logs) if (existsSync(f)) for (const line of readFileSync(f, "utf8").split("\n")) if (line.trim()) records.push(JSON.parse(line));
  }
}
const mine = records.filter((r) => r.tool === TOOL_IDS[tool]);
const count = (kind: string) => mine.filter((r) => r.kind === kind).length;
console.log(`\n# ${tool}: change log (${mine.length} records)`);
const NEED: [string, string][] = [
  ["session_start", "session started"],
  ["prompt", "your prompt"],
  ["file_edit", "file edits"],
  ["plan", "task list"],
  ["reply", "agent's reply"],
  ["decision", "DECISION line"],
];
for (const [kind, label] of NEED) {
  const n = count(kind);
  if (!n) failed = true;
  console.log(`${n ? "ok  " : "MISS"} ${label}: ${n}`);
}
const files = [...new Set(mine.flatMap((r) => (r.files ?? []).map((f) => f.path)))];
console.log(`files: ${files.join(", ") || "none"}`);

const capture = join(bees, "capture", `${tool}.jsonl`);
if (existsSync(capture)) {
  const keys = new Map<string, Set<string>>();
  for (const line of readFileSync(capture, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const { event, payload } = JSON.parse(line) as { event: string; payload: unknown };
    const set = keys.get(event) ?? new Set<string>();
    if (payload && typeof payload === "object") for (const k of Object.keys(payload)) set.add(k);
    keys.set(event, set);
  }
  console.log(`\n# ${tool}: captured payload keys`);
  for (const [event, set] of keys) console.log(`${event}: ${[...set].sort().join(", ")}`);
} else {
  console.log(`\n(no capture: set BEES_CAPTURE=${join(bees, "capture")} before starting the tool to keep payloads)`);
}
console.log(failed ? "\nResult: something is missing (MISS above)" : "\nResult: everything required arrived");
process.exit(failed ? 1 : 0);
