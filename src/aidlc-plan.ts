import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

/**
 * AI-DLC's own plan, read from its files (never written): the stage checklist in aidlc-state.md
 * ("## Stage Progress": [x] done, [-] in progress, [?] awaiting approval, [R] revising, [S] skipped, [ ] not
 * started) and the step plan of the stage in progress (the newest <stage>-plan.md under the intent, e.g.
 * construction/<unit>/code-generation/code-generation-plan.md), plus the requirements and design documents the
 * next agent should read. The Kiro equivalent is kiro-spec.ts (requirements.md, design.md, tasks.md).
 */

export type Mark = "done" | "in_progress" | "awaiting_approval" | "revising" | "skipped" | "open";

export interface StageItem {
  phase: string;
  name: string;
  mark: Mark;
  skip: boolean;
}

export interface PlanStep {
  text: string;
  mark: Mark;
  depth: number;
}

export interface StepPlan {
  /** Path from the intent folder, with "/". */
  path: string;
  unit?: string;
  stage: string;
  steps: PlanStep[];
}

export interface AidlcPlan {
  intentDir: string;
  /** The construction unit being worked on (newest files), when there is one. */
  unit?: string;
  stages: StageItem[];
  current?: StepPlan;
  docs: string[];
}

const MARKS: Record<string, Mark> = { x: "done", X: "done", "-": "in_progress", "?": "awaiting_approval", R: "revising", S: "skipped", " ": "open" };
const SHOW: Record<Mark, string> = { done: "x", in_progress: "-", awaiting_approval: "?", revising: "R", skipped: "S", open: " " };

/** The stage checklist from aidlc-state.md. Exported for tests. */
export function parseStages(text: string): StageItem[] {
  const start = text.search(/^##\s+Stage Progress/im);
  if (start < 0) return [];
  const body = text.slice(start).split("\n").slice(1);
  const out: StageItem[] = [];
  let phase = "";
  for (const line of body) {
    if (/^##\s/.test(line)) break; // next top-level section
    const head = line.match(/^###\s+(.+?)\s*(?:PHASE)?\s*$/i);
    if (head) {
      phase = head[1]!.replace(/\s*PHASE$/i, "").trim();
      continue;
    }
    // "- [x] workspace-scaffold — EXECUTE": the name may contain hyphens; the decision follows a spaced dash.
    const m = line.match(/^\s*[-*]\s*\[(.)\]\s*(.+?)(?:\s+[—–-]{1,2}\s+(\w+))?\s*$/);
    if (m) out.push({ phase, name: m[2]!.trim(), mark: MARKS[m[1]!] ?? "open", skip: /skip/i.test(m[3] ?? "") });
  }
  return out;
}

/** Checklist lines of a plan file (`- [x] text`, nested by indentation). Exported for tests. */
export function parseSteps(text: string): PlanStep[] {
  const out: PlanStep[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^(\s*)[-*]\s*\[(.)\]\s+(.+?)\s*$/);
    if (!m) continue;
    const words = m[3]!.replace(/\s+/g, " ");
    out.push({ text: words.length > 220 ? `${words.slice(0, 217)}…` : words, mark: MARKS[m[2]!] ?? "open", depth: Math.floor(m[1]!.replace(/\t/g, "  ").length / 2) });
  }
  return out;
}

function walk(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > 5 || !existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "audit" || entry.name === "reviews") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out, depth + 1);
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

const posix = (p: string) => (sep === "/" ? p : p.split(sep).join("/"));

/** Documents worth reading, in this order: requirements, stories, design, contracts, then the current unit's. */
const DOC_FOLDERS = ["requirements-analysis", "user-stories", "domain-design", "application-design", "contract-design", "functional-design", "nfr-requirements", "nfr-design"];

/** Read AI-DLC's plan for an intent. Null when there is no state file. Never throws. */
export function readAidlcPlan(statePath: string | null | undefined): AidlcPlan | null {
  if (!statePath || !existsSync(statePath)) return null;
  try {
    const intentDir = dirname(statePath);
    const stages = parseStages(readFileSync(statePath, "utf8"));
    const files = walk(intentDir);
    const mtime = (f: string) => statSync(f).mtimeMs;
    // The unit being worked on: the construction unit with the newest file (units are built one after another).
    const unitFiles = new Map<string, number>();
    for (const f of files) {
      const parts = posix(relative(intentDir, f)).split("/");
      if (parts[0] === "construction" && parts.length >= 3) unitFiles.set(parts[1]!, Math.max(unitFiles.get(parts[1]!) ?? 0, mtime(f)));
    }
    const activeUnit = [...unitFiles.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    // The step plan being worked on: the newest *-plan.md that still has open steps, in the active unit first
    // (AI-DLC writes one per stage and unit). A finished plan of an earlier unit is not "where the work stopped".
    const plans = files
      .filter((f) => /-plan\.md$/.test(f))
      .map((f) => {
        const rel = posix(relative(intentDir, f));
        const parts = rel.split("/");
        return { rel, parts, steps: parseSteps(readFileSync(f, "utf8")), t: mtime(f) };
      })
      .filter((p) => p.steps.some((st) => st.mark !== "done" && st.mark !== "skipped"))
      .sort((a, b) => Number(b.parts[1] === activeUnit) - Number(a.parts[1] === activeUnit) || b.t - a.t);
    const pick = plans[0];
    const current: StepPlan | undefined = pick
      ? { path: pick.rel, unit: pick.parts[0] === "construction" && pick.parts.length >= 4 ? pick.parts[1] : undefined, stage: pick.parts.at(-2) ?? "", steps: pick.steps }
      : undefined;
    const unit = current?.unit ?? activeUnit;
    const isDoc = (rel: string) => {
      const parts = rel.split("/");
      const folder = parts.at(-2) ?? "";
      const name = parts.at(-1) ?? "";
      if (!DOC_FOLDERS.includes(folder) || /questions|memory|timestamp|-plan\.md$/.test(name)) return false;
      // Unit documents only for the unit being worked on.
      return parts[0] !== "construction" || !unit || parts[1] === unit;
    };
    const docs = files
      .map((f) => posix(relative(intentDir, f)))
      .filter(isDoc)
      .sort((a, b) => DOC_FOLDERS.indexOf(a.split("/").at(-2)!) - DOC_FOLDERS.indexOf(b.split("/").at(-2)!) || a.localeCompare(b));
    return { intentDir, unit, stages, current, docs };
  } catch {
    return null;
  }
}

function count(items: Array<{ mark: Mark; skip?: boolean }>): { done: number; total: number } {
  const live = items.filter((i) => !i.skip && i.mark !== "skipped");
  return { done: live.filter((i) => i.mark === "done").length, total: live.length };
}

/** The plan's progress for records: the intent folder's name and its stages done (skipped stages left out). */
export function aidlcProgress(plan: AidlcPlan): { spec: string; done: number; total: number } {
  const name = plan.intentDir.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() || "AI-DLC";
  return { spec: name, ...count(plan.stages) };
}

/** One line for the board: "AI-DLC: 15 of 22 stages · functional-design: 3 of 9 steps". */
export function aidlcPlanSummary(plan: AidlcPlan): string {
  const s = count(plan.stages);
  const now = plan.stages.find((i) => i.mark === "in_progress" || i.mark === "awaiting_approval" || i.mark === "revising");
  const steps = plan.current ? count(plan.current.steps) : null;
  return [
    `AI-DLC: ${s.done} of ${s.total} stages`,
    now ? `now ${now.name}${now.mark === "awaiting_approval" ? " (awaiting approval)" : now.mark === "revising" ? " (revising)" : ""}` : "",
    plan.current && steps ? `${plan.current.unit ? `${plan.current.unit} ` : ""}${plan.current.stage}: ${steps.done} of ${steps.total} steps` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The AI-DLC section of the handoff, within `budget` characters: stage checklist (compact), the current step
 * plan (open steps in full, done steps shortened first when space runs out), and the documents to read.
 */
export function aidlcPlanSection(plan: AidlcPlan | null, intentRel: string, budget: number): string {
  if (!plan || (!plan.stages.length && !plan.current)) return "";
  const s = count(plan.stages);
  const live = plan.stages.filter((i) => !i.skip && i.mark !== "skipped");
  const doneNames = live.filter((i) => i.mark === "done").map((i) => i.name);
  const active = live.filter((i) => i.mark !== "done" && i.mark !== "open");
  const open = live.filter((i) => i.mark === "open").map((i) => i.name);
  const stageLines = [
    doneNames.length ? `Done: ${doneNames.join(", ")}` : "",
    ...active.map((i) => `[${SHOW[i.mark]}] ${i.name}${i.mark === "awaiting_approval" ? " (waiting for the person's approval)" : i.mark === "revising" ? " (the person asked for changes)" : " (in progress)"}`),
    open.length ? `Still to do: ${open.join(", ")}` : "",
  ].filter(Boolean);
  let text = `\n## AI-DLC plan (${s.done} of ${s.total} stages done${plan.unit ? `, unit ${plan.unit}` : ""})\n\nAI-DLC's own checklist, read from ${intentRel}/aidlc-state.md. Continue the stage in progress; don't redo approved stages.\n\n${stageLines.join("\n")}\n`;
  if (!plan.current && plan.unit) text += `\nNo open step plan for unit ${plan.unit} yet (AI-DLC writes one when the stage starts its steps).\n`;
  if (plan.current) {
    const c = count(plan.current.steps);
    const firstOpen = plan.current.steps.findIndex((st) => st.mark !== "done" && st.mark !== "skipped");
    const render = (keepDone: number) => {
      const doneIdx = plan.current!.steps.map((st, i) => (st.mark === "done" ? i : -1)).filter((i) => i >= 0);
      const hidden = new Set(doneIdx.slice(0, Math.max(0, doneIdx.length - keepDone)));
      const lines = plan.current!.steps.filter((_, i) => !hidden.has(i)).map((st) => `${"  ".repeat(st.depth)}- [${SHOW[st.mark]}] ${st.text}${plan.current!.steps.indexOf(st) === firstOpen ? "  ← next" : ""}`);
      return `${hidden.size ? `(${hidden.size} earlier steps done)\n` : ""}${lines.join("\n")}`;
    };
    const head = `\n### Step plan: ${intentRel}/${plan.current.path} (${c.done} of ${c.total} done)\n\n`;
    let body = render(Infinity);
    for (const keep of [5, 2, 0]) {
      if (head.length + body.length + text.length <= budget * 0.8) break;
      body = render(keep);
    }
    if (head.length + body.length + text.length > budget * 0.8) body = `${body.slice(0, Math.max(200, Math.floor(budget * 0.8) - text.length - head.length))}\n…(read the file for the rest)`;
    text += `${head}${body}\n`;
  }
  if (plan.docs.length) {
    const docs = `\n### Requirements and design to read\n\n${plan.docs.slice(0, 14).map((d) => `- ${intentRel}/${d}`).join("\n")}${plan.docs.length > 14 ? `\n- …and ${plan.docs.length - 14} more under ${intentRel}` : ""}\n`;
    if (text.length + docs.length <= budget) text += docs;
  }
  return text;
}

/** Steps newly checked in the current step plan since `known` (by text). Exported for tests. */
export function newlyDone(plan: StepPlan, known: string[]): string[] {
  return plan.steps.filter((st) => st.mark === "done" && !known.includes(st.text)).map((st) => st.text);
}
