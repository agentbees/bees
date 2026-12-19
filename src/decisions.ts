import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openStore } from "./handoff.ts";
import { base } from "./hooks.ts";
import { mask } from "./mask.ts";
import type { ChangeRecord } from "./store.ts";
import { truncate } from "./util.ts";

/**
 * Decisions for repos without AI-DLC:
 *   - DECISION(id) / RATIONALE(id) / STATUS(id) lines in the agent's replies (taught by `bees init --decisions`);
 *   - the person's answers to the agent's questions (Claude Code AskUserQuestion, Codex request_user_input,
 *     Gemini CLI ask_user, and the Kiro, Cursor and Antigravity equivalents).
 */

// Agents dress the label up: "- **DECISION(x):** …", "- `DECISION(x):` …" (Codex, seen live), "1. DECISION(x): …".
const LINE = /^\s*(?:[-*]|\d+\.)?\s*[*_`]*(DECISION|RATIONALE|STATUS)\(([^)\s]{1,60})\)[*_`]*\s*:\s*[*_`]*\s*(.+?)\s*$/gim;

export interface ParsedDecision {
  id: string;
  decision?: string;
  rationale?: string;
  status?: string;
}

/** DECISION / RATIONALE / STATUS lines in a reply, grouped by id, in the order the ids first appear. */
export function parseDecisions(text: string): ParsedDecision[] {
  const byId = new Map<string, ParsedDecision>();
  for (const m of text.matchAll(LINE)) {
    const [, label, id, value] = m;
    const entry = byId.get(id!) ?? { id: id! };
    const key = label!.toLowerCase() as "decision" | "rationale" | "status";
    entry[key] = value!.trim();
    byId.set(id!, entry);
  }
  return [...byId.values()].filter((d) => d.decision || d.status);
}

function decisionText(d: ParsedDecision): string {
  return [d.decision ? `Decision: ${d.decision}` : "", d.rationale ? `Rationale: ${d.rationale}` : "", d.status ? `Status: ${d.status}` : ""].filter(Boolean).join("\n");
}

/** Record the decisions a reply states, each (id, text) once. */
export function recordDecisionsFrom(root: string, tool: string, session: string, reply: string): number {
  const found = parseDecisions(reply);
  if (!found.length) return 0;
  const { store, state } = openStore(root);
  return store.withWriteLock(() => {
    const known = new Set(store.recordsSince(0).filter((r) => r.kind === "decision" && r.text).map((r) => r.text));
    let n = 0;
    for (const d of found) {
      const text = mask(decisionText(d));
      if (known.has(text)) continue;
      const head = d.decision ?? `status ${d.status}`;
      store.append({ ...base(tool, session, "decision", `Decision ${d.id}: ${head}${d.status && d.decision ? ` (${d.status})` : ""}`, state.stageSlug), text });
      known.add(text);
      n++;
    }
    return n;
  });
}

// ---------- answers to the agent's questions ----------

const QUESTION_TOOLS = new Set([
  "AskUserQuestion",
  "request_user_input",
  "ask_user",
  "ask_followup_question",
  "ask_question",
  "askQuestion",
  "AskQuestion",
  "user_input",
]);

export function isQuestionTool(name: string | undefined): boolean {
  return !!name && QUESTION_TOOLS.has(name);
}

function str(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(", ");
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return str(o.answers ?? o.label ?? o.answer ?? o.value ?? o.text ?? o.response ?? "");
  }
  return v === undefined || v === null ? "" : String(v);
}

/** The questions asked and the person's answers, read loosely from the tool's input and result. Exported for tests. */
export function questionAnswers(input: unknown, response: unknown): Array<{ question: string; answer: string }> {
  const inp = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const questions: string[] = [];
  const ids = new Map<string, string>(); // Codex keys answers by question id
  const list = inp.questions ?? inp.question ?? inp.prompt ?? inp.message ?? inp.text;
  if (Array.isArray(list)) {
    for (const q of list) {
      const text = typeof q === "string" ? q : str((q as Record<string, unknown>)?.question ?? (q as Record<string, unknown>)?.header ?? q);
      questions.push(text);
      const id = (q as Record<string, unknown>)?.id;
      if (id !== undefined) ids.set(String(id), text);
    }
  } else if (list !== undefined) questions.push(str(list));
  const parse = (v: unknown): unknown => {
    if (typeof v !== "string") return v;
    try {
      return JSON.parse(v);
    } catch {
      return v; // plain text answer
    }
  };
  let resp: unknown = parse(response);
  // Gemini CLI: the tool result is {llmContent: '{"answers":{"0":"…"}}', returnDisplay}.
  if (resp && typeof resp === "object" && !Array.isArray(resp) && "llmContent" in resp) resp = parse((resp as Record<string, unknown>).llmContent);
  // Claude Code may send the answers in the tool input itself.
  if ((!resp || (typeof resp === "object" && !("answers" in (resp as object)))) && inp.answers && typeof inp.answers === "object") resp = { answers: inp.answers };
  const out: Array<{ question: string; answer: string }> = [];
  if (resp && typeof resp === "object" && !Array.isArray(resp)) {
    const r = resp as Record<string, unknown>;
    const answers = r.answers ?? r.responses ?? r.result;
    if (answers && typeof answers === "object" && !Array.isArray(answers)) {
      for (const [key, answer] of Object.entries(answers as Record<string, unknown>)) {
        const a = str(answer);
        const question = ids.get(key) ?? (/^\d+$/.test(key) && questions[Number(key)] ? questions[Number(key)]! : key);
        if (a) out.push({ question, answer: a });
      }
      if (out.length) return out;
    }
    if (Array.isArray(answers)) {
      (answers as unknown[]).forEach((a, i) => {
        const text = str(a);
        if (text) out.push({ question: questions[i] ?? `Question ${i + 1}`, answer: text });
      });
      if (out.length) return out;
    }
    const single = str(r.answer ?? r.response ?? r.user_response ?? r.output ?? r.content);
    if (single) return [{ question: questions.join(" / ") || "Question", answer: single }];
    return [];
  }
  const text = str(resp).trim();
  return text ? [{ question: questions.join(" / ") || "Question", answer: text }] : [];
}

/**
 * Record the person's answers to a question tool as decisions. Returns true when the call was a question tool
 * (handled here). Without an answer in the result, the question itself is logged.
 */
export function recordQuestionTool(root: string, tool: string, session: string, name: string | undefined, input: unknown, response: unknown): boolean {
  if (!isQuestionTool(name)) return false;
  const { store, state } = openStore(root);
  const pairs = questionAnswers(input, response);
  if (!pairs.length) {
    store.append(base(tool, session, "question", "Asked the person a question", state.stageSlug));
    return true;
  }
  for (const { question, answer } of pairs) {
    const text = mask(`Question: ${question}\nAnswer: ${answer}`);
    store.append({ ...base(tool, session, "decision", `Answered: ${truncate(question, 90)} → ${truncate(answer, 80)}`, state.stageSlug), text });
  }
  return true;
}

// ---------- "yes, do it": what a short reply answers ----------

const SHORT = 60;

/** When the person's prompt is a short reply, the request it answers (the agent's last reply), else undefined. */
export function answeredRequest(records: ChangeRecord[], session: string, prompt: string): string | undefined {
  if (prompt.length > SHORT || prompt.includes("\n")) return undefined;
  const mine = records.filter((r) => r.session === session && (r.kind === "reply" || r.kind === "prompt"));
  const last = mine.at(-1);
  if (last?.kind !== "reply" || !last.text) return undefined;
  const tail = last.text.trim().split("\n").filter((l) => l.trim()).slice(-6).join("\n");
  return tail.length > 600 ? `…${tail.slice(-600)}` : tail;
}

// ---------- bees init --decisions ----------

const START = "<!-- agentbees:decisions:start -->";
const END = "<!-- agentbees:decisions:end -->";

export const DECISIONS_SNIPPET = `${START}
## Recording decisions (AgentBees)

When you and the person settle a design or product decision, state it in your reply on its own lines:

DECISION(<short-id>): what was decided
RATIONALE(<short-id>): why, including options turned down
STATUS(<short-id>): accepted | rejected | superseded

Use the same id to update a decision later. AgentBees records these lines so the next session, in any coding tool, knows what was decided.
${END}`;

/** Files each tool reads its project instructions from. */
export const INSTRUCTION_FILES: Array<{ file: string; tools: string }> = [
  { file: "CLAUDE.md", tools: "Claude Code" },
  { file: "AGENTS.md", tools: "Codex, Cursor, Antigravity" },
  { file: "GEMINI.md", tools: "Gemini CLI" },
  { file: ".kiro/steering/agentbees.md", tools: "Kiro" },
];

/** Add (or refresh) the marked block in each instruction file. Text outside the block is never touched. */
export function installDecisionSnippet(root: string): string[] {
  const lines: string[] = [];
  for (const { file, tools } of INSTRUCTION_FILES) {
    const path = join(root, file);
    const current = existsSync(path) ? readFileSync(path, "utf8") : "";
    const start = current.indexOf(START);
    const end = current.indexOf(END);
    let next: string;
    if (start >= 0 && end > start) next = `${current.slice(0, start)}${DECISIONS_SNIPPET}${current.slice(end + END.length)}`;
    else next = current ? `${current.replace(/\s*$/, "")}\n\n${DECISIONS_SNIPPET}\n` : `${DECISIONS_SNIPPET}\n`;
    if (next === current) {
      lines.push(`decision instructions already in ${file} (${tools})`);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, next);
    lines.push(`${current ? "added" : "created"} decision instructions in ${file} (${tools})`);
  }
  return lines;
}
