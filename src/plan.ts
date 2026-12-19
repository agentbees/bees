import { join } from "node:path";
import { openStore, toolName } from "./handoff.ts";
import { base } from "./hooks.ts";
import { mask } from "./mask.ts";
import type { ChangeRecord } from "./store.ts";
import { readJson, truncate, writeJsonAtomic } from "./util.ts";

/**
 * The agent's task plan (its todo list), recorded whenever it changes, so the next tool sees where the work
 * stopped as a checklist. Every tool has its own plan tool and shape:
 *   - Claude Code: TodoWrite {todos:[{content, status, activeForm}]} (the whole list); TaskCreate / TaskUpdate
 *     (one task at a time);
 *   - Codex: update_plan {plan:[{step, status}], explanation};
 *   - Gemini CLI: write_todos {todos:[{description, status}]};
 *   - Cursor: TodoWrite / todo_write {todos:[{id, content, status}], merge};
 *   - Kiro: todo_list (create with tasks, complete with indices or ids);
 *   - Antigravity CLI: update_steps {steps:[{title, status}]} (the whole list; seen live in agy 1.6).
 * Unknown shapes are read loosely: a list of items with some text and a status.
 */

export type StepStatus = "done" | "in_progress" | "open" | "cancelled";

export interface PlanStep {
  id?: string;
  text: string;
  status: StepStatus;
}

export interface Plan {
  tool: string;
  session: string;
  ts: string;
  steps: PlanStep[];
}

const WHOLE_LIST_TOOLS = new Set([
  "TodoWrite",
  "todo_write",
  "todowrite",
  "update_plan",
  "write_todos",
  "update_todos",
  "manage_todo_list",
  "todo_list",
  "update_task_list",
  "task_list",
  "write_task_list",
  "update_steps",
  "plan",
]);
const ADD_TOOLS = new Set(["TaskCreate", "task_create", "create_task", "add_todo"]);
const UPDATE_TOOLS = new Set(["TaskUpdate", "task_update", "update_task", "complete_task"]);

/** True when `name` is a plan tool in any supported coding tool. */
export function isPlanTool(name: string | undefined): boolean {
  if (!name) return false;
  return WHOLE_LIST_TOOLS.has(name) || ADD_TOOLS.has(name) || UPDATE_TOOLS.has(name);
}

export function normaliseStatus(value: unknown): StepStatus {
  const s = String(value ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (/^(completed?|done|finished|success|succeeded|checked|true)$/.test(s)) return "done";
  if (/^(in_?progress|active|doing|running|started|current)$/.test(s)) return "in_progress";
  if (/^(cancell?ed|skipped|dropped|abandoned)$/.test(s)) return "cancelled";
  return "open";
}

function textOf(item: Record<string, unknown>): string {
  // A short title wins over a long description (Claude Code's TaskCreate has both: subject and description).
  const value = item.content ?? item.step ?? item.subject ?? item.title ?? item.description ?? item.task ?? item.text ?? item.name ?? item.task_description;
  return typeof value === "string" ? value.trim() : "";
}

function stepsFrom(list: unknown): PlanStep[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((item, i): PlanStep | null => {
      if (typeof item === "string") return item.trim() ? { text: item.trim(), status: "open" } : null;
      if (!item || typeof item !== "object") return null;
      const it = item as Record<string, unknown>;
      const text = textOf(it);
      if (!text) return null;
      const status = it.status !== undefined ? normaliseStatus(it.status) : it.completed === true || it.done === true ? "done" : "open";
      const id = it.id ?? it.taskId ?? it.task_id;
      return { ...(id !== undefined ? { id: String(id) } : { id: String(i + 1) }), text: truncate(mask(text), 300), status };
    })
    .filter((s): s is PlanStep => s !== null);
}

function listIn(input: Record<string, unknown>): unknown {
  return input.todos ?? input.plan ?? input.tasks ?? input.items ?? input.steps ?? input.todo_list ?? input.todoList ?? input.list;
}

/**
 * The plan after this tool call, given the previous one; null when the call tells nothing about the plan.
 * Exported for tests.
 */
export function nextPlan(name: string, input: Record<string, unknown>, response: unknown, previous: PlanStep[]): PlanStep[] | null {
  if (WHOLE_LIST_TOOLS.has(name)) {
    const command = String(input.command ?? input.action ?? input.operation ?? "").toLowerCase();
    // Kiro-style incremental commands on the existing list.
    const marks = (input.completed_indices ?? input.completed_task_ids ?? input.completed ?? input.ids) as unknown;
    if ((command === "complete" || command === "mark_complete" || command === "update") && Array.isArray(marks) && previous.length) {
      const wanted = marks.map(String);
      return previous.map((s, i) => (wanted.includes(String(i)) || (s.id !== undefined && wanted.includes(s.id)) ? { ...s, status: "done" } : s));
    }
    if (input.merge === true && previous.length && Array.isArray(listIn(input))) {
      // Cursor: merge updates items by id and adds new ones. An update can carry only {id, status} (seen live).
      const out = previous.map((s) => ({ ...s }));
      let changed = false;
      for (const raw of listIn(input) as unknown[]) {
        if (!raw || typeof raw !== "object") continue;
        const it = raw as Record<string, unknown>;
        const id = it.id ?? it.taskId ?? it.task_id;
        const text = textOf(it);
        const at = id === undefined ? -1 : out.findIndex((s) => s.id === String(id));
        if (at >= 0) {
          if (it.status !== undefined) out[at]!.status = normaliseStatus(it.status);
          if (text) out[at]!.text = truncate(mask(text), 300);
          changed = true;
        } else if (text) {
          out.push({ id: id !== undefined ? String(id) : String(out.length + 1), text: truncate(mask(text), 300), status: it.status !== undefined ? normaliseStatus(it.status) : "open" });
          changed = true;
        }
      }
      return changed ? out : null;
    }
    const steps = stepsFrom(listIn(input));
    if (!steps.length) return command === "clear" || command === "delete" ? [] : null;
    return steps;
  }
  if (ADD_TOOLS.has(name)) {
    const text = textOf(input);
    if (!text) return null;
    const resp = response && typeof response === "object" ? (response as Record<string, unknown>) : {};
    const task = (resp.task ?? resp) as Record<string, unknown>;
    const fromText = typeof response === "string" ? response.match(/#(\d+)/)?.[1] : undefined;
    const id = String(task.id ?? task.taskId ?? fromText ?? previous.length + 1);
    return [...previous.filter((s) => s.id !== id), { id, text: truncate(mask(text), 300), status: normaliseStatus(input.status) }];
  }
  if (UPDATE_TOOLS.has(name)) {
    const id = String(input.taskId ?? input.task_id ?? input.id ?? "");
    if (!id || !previous.some((s) => s.id === id)) return null;
    if (String(input.status ?? "").toLowerCase() === "deleted") return previous.filter((s) => s.id !== id);
    return previous.map((s) =>
      s.id === id
        ? { ...s, ...(input.status !== undefined ? { status: name === "complete_task" ? "done" : normaliseStatus(input.status) } : name === "complete_task" ? { status: "done" as const } : {}), ...(textOf(input) ? { text: truncate(mask(textOf(input)), 300) } : {}) }
        : s,
    );
  }
  return null;
}

const MARK: Record<StepStatus, string> = { done: "x", in_progress: "-", open: " ", cancelled: "~" };

export function planText(steps: PlanStep[]): string {
  return steps.map((s) => `[${MARK[s.status]}] ${s.text}`).join("\n");
}

export function planSummary(steps: PlanStep[]): string {
  const live = steps.filter((s) => s.status !== "cancelled");
  const done = live.filter((s) => s.status === "done").length;
  const now = steps.find((s) => s.status === "in_progress") ?? steps.find((s) => s.status === "open");
  return `Plan: ${done} of ${live.length} done${now ? ` · ${now.status === "in_progress" ? "now" : "next"}: ${now.text}` : ""}`;
}

/** Parse a recorded plan's checklist text back into steps. */
export function parsePlanText(text: string): PlanStep[] {
  const back: Record<string, StepStatus> = { x: "done", "-": "in_progress", " ": "open", "~": "cancelled" };
  return text
    .split("\n")
    .map((line) => line.match(/^\[(.)\] (.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m, i) => ({ id: String(i + 1), text: m[2]!, status: back[m[1]!] ?? "open" }));
}

function planPath(dir: string): string {
  return join(dir, "plan.json");
}

/** The current plan of the work item (any tool), or null. */
export function currentPlan(dir: string): Plan | null {
  return readJson<Plan | null>(planPath(dir), null);
}

/**
 * Record the plan when a plan tool ran. Returns true when the call was a plan tool (handled here, so the
 * adapter logs nothing else for it).
 */
export function recordPlanTool(root: string, tool: string, session: string, name: string | undefined, input: unknown, response?: unknown): boolean {
  if (!isPlanTool(name)) return false;
  const { store, state } = openStore(root);
  const saved = currentPlan(store.dir);
  // Incremental task tools (Claude Code's TaskCreate / TaskUpdate) number tasks from 1 in every session, so a new
  // session starts a new list instead of overwriting the last session's tasks; a whole list always replaces it.
  const previous = saved && (saved.session === session || WHOLE_LIST_TOOLS.has(name!)) ? saved.steps : [];
  const steps = nextPlan(name!, (input && typeof input === "object" ? input : {}) as Record<string, unknown>, response, previous);
  if (steps === null) return true;
  const text = planText(steps);
  if (saved && planText(saved.steps) === text) return true;
  writeJsonAtomic(planPath(store.dir), { tool, session, ts: new Date().toISOString(), steps } satisfies Plan);
  store.append({ ...base(tool, session, "plan", steps.length ? planSummary(steps) : "Plan cleared", state.stageSlug), text });
  return true;
}

/** The newest plan record among these (local and synced), or null. */
export function latestPlanRecord(records: ChangeRecord[]): ChangeRecord | null {
  let best: ChangeRecord | null = null;
  for (const r of records) if (r.kind === "plan" && (!best || r.ts > best.ts)) best = r;
  return best;
}

/** The plan section at the top of the handoff. */
export function planSection(record: ChangeRecord | null, agoText: (iso: string) => string): string {
  if (!record?.text) return "";
  const steps = parsePlanText(record.text);
  if (!steps.length) return "";
  const live = steps.filter((s) => s.status !== "cancelled");
  const done = live.filter((s) => s.status === "done").length;
  return `\n## Plan (${done} of ${live.length} done, from ${toolName(record.tool)} ${agoText(record.ts)})\n\nWhere the work stopped: continue from the step marked [-], or the first [ ].\n\n${record.text}\n`;
}

/**
 * The plan section of a rebuilt brief: the newest task list, else the one the previous brief carried. A finished
 * list is dropped once the person has asked for something else.
 */
export function briefPlan(record: ChangeRecord | null, previous: string | undefined, askedSince: boolean): string | undefined {
  if (record) {
    if (!record.text) return undefined; // the plan was cleared
    const live = parsePlanText(record.text).filter((s) => s.status !== "cancelled");
    if (!live.length) return undefined;
    const done = live.filter((s) => s.status === "done").length;
    return `${done} of ${live.length} done, from ${toolName(record.tool)}. Continue from the step marked [-], or the first [ ].\n\n${record.text}`;
  }
  if (!previous) return undefined;
  const unfinished = parsePlanText(previous).some((s) => s.status === "open" || s.status === "in_progress");
  return unfinished || !askedSince ? previous : undefined;
}
