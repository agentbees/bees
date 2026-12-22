import { existsSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { buildContext, isReportable, loadConfig, openStore, rebuildBrief, toolName } from "./handoff.ts";
import { isSecretFile, mask } from "./mask.ts";
import { toolNotes } from "./extensions.ts";
import { BRIEF_DRAFT_HELP, ingestBriefDraft, isBriefDraft } from "./brief-draft.ts";
import { answeredRequest, recordDecisionsFrom } from "./decisions.ts";
import { aidlcPlanSummary, aidlcProgress, newlyDone, readAidlcPlan } from "./aidlc-plan.ts";
import type { FileRef, Kind, Store } from "./store.ts";
import { type KiroSpec, taskLabel } from "./kiro-spec.ts";
import { ensureDir, readJson, sha, truncate, writeJsonAtomic } from "./util.ts";

/**
 * Tool-neutral hook core. Each tool adapter (claude.ts, codex.ts) turns its own
 * payloads into these calls; the handoff behaviour is the same in every tool.
 */

/** One tool call, normalised. `null` from an adapter means "not worth logging". */
export interface ToolEvent {
  kind: Kind;
  summary: string;
  files?: FileRef[];
  agent?: string;
}

const MAX_HASH_BYTES = 5 * 1024 * 1024;

export function base(tool: string, session: string, kind: Kind, summary: string, stage?: string) {
  return { tool, session, agent: "main", kind, summary: truncate(mask(summary), 200), stage };
}

/** Inject the handoff: brief + changes since, with a warning if another live session holds the work. */
export function sessionStart(
  root: string,
  tool: string,
  session: string,
  source: string | undefined,
  opts: { record: boolean },
): string {
  const config = loadConfig(root);
  const { store, state } = openStore(root);
  const lock = store.lock();
  let lockWarning: string | undefined;
  if (lock && lock.session !== session && store.isLive(lock)) {
    lockWarning = `this work is still open in ${toolName(lock.tool)} (session ${truncate(lock.session, 12)}, since ${lock.since}). Two agents editing the same work can conflict; close the other session or confirm with the person before changing files.`;
  }
  const remoteLock = store.remoteLock();
  if (!lockWarning && remoteLock) {
    const where = remoteLock.machine_name ? `on ${remoteLock.mine ? "your" : `${remoteLock.member_name}'s`} machine “${remoteLock.machine_name}”` : `on another machine (${remoteLock.member_name})`;
    lockWarning = remoteLock.mine
      ? `this work is still open in ${toolName(remoteLock.tool)} ${where} (last active ${remoteLock.heartbeat}). If you have stopped there, carry on here; otherwise close that session first so the two do not conflict.`
      : `this work is open in ${toolName(remoteLock.tool)} ${where} (last active ${remoteLock.heartbeat}). Two people editing the same work can conflict; check with them before changing files.`;
  }
  if (opts.record) {
    store.append(base(tool, session, "session_start", `Session ${source ?? "startup"} in ${toolName(tool)}`, state.stageSlug));
    store.takeLock(tool, session);
  }
  // Note which Kiro tasks are done now, so a task finished by this session's first tool call is logged.
  if (state.spec) recordTaskProgress(store, tool, session, state.spec, state.stageSlug);
  if (state.statePath) recordAidlcProgress(store, tool, session, state.statePath, state.stageSlug);
  return buildContext(store, state, { tool, session, budget: config.contextBudgetChars, lockWarning });
}

/** Append one change record (and a stage move first, when AI-DLC's stage changed). */
export function recordToolEvent(root: string, tool: string, session: string, event: ToolEvent | null): void {
  // The agent's brief, written to .bees/brief-draft.json: save it now, and don't log writing it as a change.
  if (event?.files?.some((f) => isBriefDraft(f.path))) {
    ingestBriefDraft(root);
    event = event.files.every((f) => isBriefDraft(f.path)) ? null : { ...event, files: event.files.filter((f) => !isBriefDraft(f.path)) };
  }
  const { store, state } = openStore(root);
  store.heartbeat(session);
  if (event) {
    // Secret files (.env, keys, credentials) never enter file lists: no hash, nothing for sync to carry.
    if (event.files?.length) event = { ...event, files: event.files.filter((f) => !isSecretFile(f.path)) };
    recordStageMove(store, tool, session, state.stageSlug, state.stage);
    store.append({
      ...base(tool, session, event.kind, event.summary, state.stageSlug),
      ...(event.agent ? { agent: event.agent } : {}),
      ...(event.files?.length ? { files: event.files } : {}),
    });
    if (state.spec) {
      const specFiles = (event.files ?? []).map((f) => f.path).filter((p) => p.startsWith(`${state.spec!.dir}/`));
      for (const path of specFiles) {
        store.append(base(tool, session, "decision", `Kiro spec ${state.spec.name} updated: ${path.slice(state.spec.dir.length + 1)}`, state.stageSlug));
      }
    }
  }
  if (state.spec) recordTaskProgress(store, tool, session, state.spec, state.stageSlug);
  if (state.statePath) recordAidlcProgress(store, tool, session, state.statePath, state.stageSlug);
}

/**
 * AI-DLC's plan, read from its files: log each step newly checked in the step plan in progress (by any tool), once,
 * and keep an "aidlc" plan record whenever the overall progress changes, so the Board shows it. Never writes AI-DLC's files.
 */
function recordAidlcProgress(store: Store, tool: string, session: string, statePath: string, stageSlug?: string): void {
  const plan = readAidlcPlan(statePath);
  if (!plan) return;
  const path = join(store.dir, "aidlc-plan.json");
  const known = readJson<{ plan?: string; done?: string[]; summary?: string } | null>(path, null);
  const summary = aidlcPlanSummary(plan);
  const done = plan.current ? plan.current.steps.filter((st) => st.mark === "done").map((st) => st.text) : [];
  if (known === null) {
    // First look: remember what is already done without logging it as new.
    ensureDir(store.dir);
    writeJsonAtomic(path, { plan: plan.current?.path, done, summary });
    return;
  }
  if (plan.current) {
    const fresh = known.plan === plan.current.path ? newlyDone(plan.current, known.done ?? []) : [];
    const where = `${plan.current.unit ? `${plan.current.unit} ` : ""}${plan.current.stage}`;
    for (const text of fresh) store.append(base(tool, session, "audit", `Step done (${where}): ${text}`, stageSlug));
  }
  if (summary !== known.summary) store.append({ ...base("aidlc", session, "plan", summary, stageSlug), agent: "workflow", text: summary, progress: aidlcProgress(plan) });
  if (summary !== known.summary || known.plan !== plan.current?.path || done.length !== (known.done ?? []).length) writeJsonAtomic(path, { plan: plan.current?.path, done, summary });
}

/** Log tasks newly checked in tasks.md (by any tool, file edit or shell), once each. */
function recordTaskProgress(store: Store, tool: string, session: string, spec: KiroSpec, stageSlug?: string): void {
  const path = join(store.dir, "spec-tasks.json");
  const done = spec.tasks.filter((t) => t.done).map((t) => t.id);
  const known = readJson<string[] | null>(path, null);
  if (known === null) {
    // First look at this spec: remember what is already done without logging it as new.
    ensureDir(store.dir);
    writeJsonAtomic(path, done);
    return;
  }
  const fresh = spec.tasks.filter((t) => t.done && !known.includes(t.id));
  for (const task of fresh) store.append(base(tool, session, "audit", `Task done: ${taskLabel(task)}`, stageSlug));
  if (fresh.length || done.length !== known.length) {
    writeJsonAtomic(path, done);
    // The spec's progress as a workflow plan record, so the Board shows it (the handoff shows the full task list).
    const summary = `Kiro spec ${spec.name}: ${spec.done} of ${spec.total} tasks${spec.next ? ` · next: ${taskLabel(spec.next)}` : ""}`;
    store.append({ ...base(tool, session, "plan", summary, stageSlug), agent: "workflow", text: summary, progress: { spec: spec.name, done: spec.done, total: spec.total } });
  }
}

function recordStageMove(store: Store, tool: string, session: string, stageSlug?: string, stage?: string): void {
  if (!stageSlug) return;
  const previous = store.head().stage;
  if (previous && previous !== stageSlug) {
    store.append(base(tool, session, "stage_move", `AI-DLC stage is now ${stage}`, stageSlug));
  }
}

/**
 * Record the person's prompt in full (secrets masked). `summary` keeps the first line short for the
 * change list; `text` keeps every word. Empty prompts (some Kiro builds send none) are skipped.
 */
export function recordPrompt(root: string, tool: string, session: string, prompt: string | undefined): void {
  const words = (prompt ?? "").trim();
  if (!words) return;
  const { store, state } = openStore(root);
  const masked = mask(words);
  // A short reply ("yes, do it", "option 2") means nothing alone: keep the request it answers with it.
  const answers = answeredRequest(store.records(), session, masked);
  store.append({ ...base(tool, session, "prompt", masked, state.stageSlug), text: answers ? `${masked}\n\n(in answer to:\n${answers})` : masked });
}

/** Longest agent reply kept in the change log; longer ones are cut with a note (the archive keeps them whole). */
const MAX_REPLY = 8_000;

/**
 * The agent's reply at the end of a turn (and, with `turn`, the decisions stated anywhere in the turn). Same privacy as prompts: kept locally, synced only when the
 * org and the repo share prompt text. A repeat of the last reply in the session (a Stop that fired again
 * after a brief request) is skipped.
 */
export function recordReply(root: string, tool: string, session: string, reply: string | undefined, turn?: string): void {
  const words = (reply ?? "").trim();
  // DECISION lines can be in a progress note earlier in the turn, not only in the final reply.
  if (turn?.trim()) recordDecisionsFrom(root, tool, session, turn);
  if (!words) return;
  const { store, state } = openStore(root);
  let masked = mask(words);
  if (masked.length > MAX_REPLY) masked = `${masked.slice(0, MAX_REPLY)}\n… (reply shortened; the full text is in bees transcripts)`;
  store.withWriteLock(() => {
    const last = store.records().filter((r) => r.session === session && (r.kind === "reply" || r.kind === "prompt")).at(-1);
    if (last?.kind === "reply" && last.text === masked) return;
    store.append({ ...base(tool, session, "reply", masked, state.stageSlug), text: masked });
  });
  recordDecisionsFrom(root, tool, session, words);
}

export function preCompact(root: string, tool: string, session: string, trigger?: string): void {
  const { store, state } = openStore(root);
  store.append(base(tool, session, "audit", `Chat history condensed (${trigger ?? "auto"})`, state.stageSlug));
}

/**
 * At the end of a turn (Stop in Claude Code and Codex, AfterAgent in Gemini CLI): ask the agent
 * once to save the brief when enough changes are unbriefed. Returns the JSON answer or undefined.
 * Gemini CLI documents "deny" (with "block" as an alias); Claude Code and Codex use "block";
 * Antigravity CLI uses "continue".
 */
export function stop(
  root: string,
  stopHookActive: boolean | undefined,
  decision: "block" | "deny" | "continue" = "block",
): string | undefined {
  ingestBriefDraft(root);
  if (stopHookActive) return undefined; // already asked once this turn: never loop
  const config = loadConfig(root);
  if (config.stopBriefThreshold <= 0) return undefined;
  const { store } = openStore(root);
  const brief = store.brief();
  const unbriefed = store
    .records(brief?.meta.covers_seq ?? 0)
    .filter((r) => r.kind !== "session_start" && r.kind !== "session_end").length;
  const due = brief ? unbriefed >= config.stopBriefThreshold : unbriefed >= Math.min(5, config.stopBriefThreshold);
  if (!due) return undefined;
  return JSON.stringify({
    decision,
    reason:
      `AgentBees: ${unbriefed} changes are not in the handoff brief yet. Call the bees_save_handoff tool now ` +
      "with short sections: where (current state), decisions, rejected (options turned down and why), questions " +
      `(still open), next (the next step). If that tool is unavailable, ${BRIEF_DRAFT_HELP}. Then stop.`,
  });
}

/**
 * Log the end, release the lock, and leave a current brief: write one if none exists, and refresh an
 * automatic (rebuilt) one when this session added changes after it. A brief the agent wrote is kept as is;
 * newer changes then travel as "changes since the brief".
 */
export function sessionEnd(root: string, tool: string, session: string, reason: string): void {
  ingestBriefDraft(root);
  const { store, state } = openStore(root);
  store.append(base(tool, session, "session_end", `Session ended in ${toolName(tool)} (${reason})`, state.stageSlug));
  store.releaseLock(session);
  const brief = store.brief();
  const newer = brief ? store.records(brief.meta.covers_seq).some((r) => isReportable(r) && r.kind !== "session_end") : true;
  if (!brief || (brief.meta.source === "rebuilt" && newer)) rebuildBrief(store, state, { tool, session });
}

/** The real path of `path` with symlinks resolved, even when the file itself is gone (a deletion): resolves the nearest existing parent. */
function realish(path: string): string {
  let dir = path;
  const rest: string[] = [];
  while (!existsSync(dir)) {
    const parent = dirname(dir);
    if (parent === dir) return path;
    rest.unshift(basename(dir));
    dir = parent;
  }
  try {
    return join(realpathSync(dir), ...rest);
  } catch {
    return path;
  }
}

export function relPath(root: string, path: string): string {
  const absolute = isAbsolute(path) ? path : resolve(root, path);
  const rel = relative(root, absolute);
  if (!rel.startsWith("..") && !isAbsolute(rel)) return toPosix(rel);
  // The tool may name the file through a symlink (macOS /var -> /private/var, a linked projects folder) while
  // the repo root is a real path, or the other way round: compare real paths before giving up.
  const real = relative(realish(root), realish(absolute));
  return real.startsWith("..") || isAbsolute(real) ? absolute : toPosix(real);
}

/** Repo-relative paths are stored with "/" on every OS, so records match across machines and tools. */
function toPosix(path: string): string {
  return sep === "/" ? path : path.split(sep).join("/");
}

export function fileRef(root: string, path: string): FileRef {
  const absolute = isAbsolute(path) ? path : resolve(root, path);
  let after: string | null = null;
  try {
    if (existsSync(absolute) && statSync(absolute).size <= MAX_HASH_BYTES) after = sha(readFileSync(absolute, "utf8"), 8);
  } catch {
    after = null;
  }
  return { path: relPath(root, path), before: null, after };
}

export function sessionStartOutput(additionalContext: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } });
}


/**
 * After the agent changed files: what extensions want it to know (AgentBees Pro: someone else is changing the same
 * file on another branch), or null. Each tool adapter delivers it in that tool's own format.
 */
export function editNote(root: string, tool: string, session: string, event: ToolEvent | null): string | null {
  if (event?.kind !== "file_edit" || !event.files?.length) return null;
  return toolNotes({ root, session, tool, files: event.files.map((f) => f.path) });
}

function pendingPath(root: string, tool: string, session: string): string {
  return join(root, ".bees", "pending-notes", `${tool}-${sha(session, 12)}.txt`);
}

/** For tools that show hook output to the agent only at some events: keep a note until the next one. */
export function holdNote(root: string, tool: string, session: string, note: string | null): void {
  if (!note) return;
  const path = pendingPath(root, tool, session);
  ensureDir(join(root, ".bees", "pending-notes"));
  let current = "";
  try {
    current = readFileSync(path, "utf8");
  } catch {
    current = "";
  }
  writeFileSync(path, current ? `${current}\n\n${note}` : note);
}

/** The notes held for this session (then forgotten), or null. */
export function takeNotes(root: string, tool: string, session: string): string | null {
  const path = pendingPath(root, tool, session);
  try {
    const text = readFileSync(path, "utf8");
    unlinkSync(path);
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}
