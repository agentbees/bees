import { briefPlan, latestPlanRecord, planSection } from "./plan.ts";
import { aidlcPlanSection, readAidlcPlan } from "./aidlc-plan.ts";
import { dirname, join, relative, sep } from "node:path";
import { importAidlcDecisions } from "./aidlc-audit.ts";
import { findSpec, headings, type KiroSpec, readSpec, taskLabel } from "./kiro-spec.ts";
import { knowledgeSection, syncSpecKnowledge } from "./knowledge.ts";
import { listSessions } from "./transcript.ts";
import { type AidlcState, findIntent, installedHarnesses, readState } from "./aidlc.ts";
import { type Brief, type BriefSections, briefSections, type ChangeRecord, Store } from "./store.ts";
import { machineId, readJson, TOOLS, truncate } from "./util.ts";
import { handoffSections } from "./extensions.ts";

export interface Config {
  v: number;
  plan: "free" | "team" | "business" | "enterprise";
  sync: boolean;
  /** Ask the agent to save the brief at Stop once this many changes are unbriefed. */
  stopBriefThreshold: number;
  /** Size budget for the context injected at session start, in characters (~4 per token). */
  contextBudgetChars: number;
  /** Cloud sync: upload prompt text too (the org must also allow it on the server). */
  syncPromptText: boolean;
  /** Keep every session's full conversation in .bees/transcripts/ (local, git-ignored). */
  archiveTranscripts: boolean;
  /** After a usage-limit stop, `bees status` suggests another installed tool (default on; `bees config switch-hint off`). */
  switchHint?: boolean;
  /** Cross-machine identity of this repo (default: the git origin URL). */
  repoKey?: string;
  /** Set by the API when the repo is registered. */
  repoId?: string;
}

export const DEFAULT_CONFIG: Config = {
  v: 1,
  plan: "free",
  sync: false,
  stopBriefThreshold: 25,
  contextBudgetChars: 8000,
  syncPromptText: false,
  archiveTranscripts: true,
};

export function loadConfig(root: string): Config {
  return { ...DEFAULT_CONFIG, ...readJson<Partial<Config>>(join(root, ".bees", "config.json"), {}) };
}

/**
 * Open the active work item's store. AI-DLC intent first (copying in its new decisions); without
 * AI-DLC, the Kiro spec changed most recently (`spec-<feature>`); else the "default" item.
 */
export function openStore(root: string): { store: Store; state: AidlcState; statePath: string | null } {
  // Every Kiro spec stays in the project knowledge, with or without AI-DLC, active or not.
  try {
    syncSpecKnowledge(root);
  } catch {
    /* a half-written spec file must never break a hook */
  }
  const intent = findIntent(root);
  if (!intent.statePath && !process.env.BEES_INTENT) {
    const found = findSpec(root);
    if (found) {
      const spec = readSpec(root, found);
      const state: AidlcState = {
        phase: "Kiro spec",
        stage: spec.phase,
        stageSlug: `spec-${spec.phase.toLowerCase()}`,
        scope: spec.name,
        next: spec.next ? taskLabel(spec.next) : undefined,
        status: spec.total ? `${spec.done} of ${spec.total} tasks done` : undefined,
        reviewPending: false,
        spec,
      };
      return { store: new Store(root, `spec-${spec.name}`), state, statePath: null };
    }
  }
  const store = new Store(root, intent.id);
  importAidlcDecisions(store, intent.statePath);
  return { store, state: readState(intent.statePath), statePath: intent.statePath };
}

const TOOL_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  kiro: "Kiro",
  cursor: "Cursor",
  "gemini-cli": "Gemini CLI",
  aidlc: "AI-DLC",
  antigravity: "Antigravity CLI",
};

export function toolName(tool: string): string {
  return TOOL_NAMES[tool] ?? tool;
}

export function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/** What buildContext left out to stay within its budget (for bees handoff --dry-run). */
export interface ContextReport {
  changes?: number;
  shown?: number;
  shortened?: number;
  dropped?: number;
  briefTrimmed?: boolean;
  plan?: boolean;
}

/** The text a session-start hook injects: brief + every change since, within the size budget. */
export function buildContext(
  store: Store,
  state: AidlcState,
  opts: { tool: string; session: string; budget: number; lockWarning?: string; report?: ContextReport },
): string {
  // With Team sync, another machine may hold a newer brief and later changes: use whichever brief is
  // newer, then every local and remote change after it, in time order.
  const local = store.brief();
  const remote = store.remoteBrief();
  const brief = remote && (!local || remote.meta.written_at > local.meta.written_at) ? remote : local;
  const localSince = brief === local ? store.records(local?.meta.covers_seq ?? 0) : store.records().filter((r) => r.ts >= brief!.meta.written_at);
  const remoteSince = store.remoteRecords().filter((r) => !brief || r.ts >= brief.meta.written_at);
  // Session starts tell the next agent nothing; session ends stay (they show where a session stopped).
  const since = [...localSince, ...remoteSince].filter(isReportable).sort((a, b) => a.ts.localeCompare(b.ts));
  const where = [state.scope, state.phase, state.stage].filter(Boolean).join(" › ");
  const header = [
    state.spec
      ? `[AgentBees handoff] Kiro spec ${state.spec.name} · ${state.spec.phase}${state.status ? ` · ${state.status}` : ""}${state.next ? ` · next: ${state.next}` : ""}`
      : `[AgentBees handoff] intent ${store.intent}${where ? ` · ${where}` : ""}`,
  ];
  const last = since.at(-1) ?? null;
  if (brief) {
    header.push(
      `Brief written in ${toolName(brief.meta.written_by_tool)} ${ago(brief.meta.written_at)}` +
        `${brief === remote ? " on another machine" : ""}` +
        `${brief.meta.source === "rebuilt" ? " (rebuilt automatically, no agent notes)" : ""}. ` +
        `${since.length} change${since.length === 1 ? "" : "s"} since the brief.`,
    );
  } else if (since.length) {
    header.push(`No brief yet. ${since.length} logged change${since.length === 1 ? "" : "s"}.`);
  } else {
    header.push("No earlier work recorded for this work item.");
  }
  if (last && last.tool !== opts.tool) header.push(`Last change was made in ${toolName(last.tool)} ${ago(last.ts)}.`);
  if (opts.lockWarning) header.push(`WARNING: ${opts.lockWarning}`);

  const footer = [
    "",
    "Use this handoff to continue where the previous session stopped. If AI-DLC is set up, run /aidlc to resume",
    "the same stage. Do not redo approved work without asking. When you reach a checkpoint or before you stop,",
    "save an updated brief with the bees_save_handoff tool (if that tool is missing, write it as JSON to",
    '.bees/brief-draft.json with your file tool: {"where","decisions","rejected","questions","next"}; bees saves it).',
    "Keep lasting facts (decisions, conventions, gotchas) with the bees_remember tool. Nothing from earlier sessions",
    "is lost: bees_search finds any detail in the project knowledge, every archived conversation and the change log;",
    "bees_get_transcript reads a conversation.",
  ].join("\n");

  const briefText = brief?.body ? `\n${brief.body}\n` : "";
  let budget = opts.budget - header.join("\n").length - footer.length - 80;
  // A Kiro spec is the work item's knowledge: it gets up to half the space, the rest of the
  // handoff (brief, changes) shares what is left.
  const specPart = state.spec ? specSection(state.spec, Number.isFinite(budget) ? Math.floor(budget * 0.5) : budget) : "";
  budget -= specPart.length;
  // AI-DLC's own plan (stage checklist, the step plan in progress, documents to read): the same share as a Kiro spec.
  const aidlcPart = state.statePath
    ? aidlcPlanSection(readAidlcPlan(state.statePath), relative(store.root, dirname(state.statePath)).split(sep).join("/"), Number.isFinite(budget) ? Math.floor(budget * 0.5) : 1_000_000)
    : "";
  budget -= aidlcPart.length;
  // Lasting project knowledge (from every tool) gets up to a quarter of what is left; the archive is one pointer.
  const knowledgePart = knowledgeSection(store.root, Number.isFinite(budget) ? Math.floor(budget * 0.25) : 1_000_000);
  budget -= knowledgePart.length;
  const archivePart = archivePointer(store.root, opts.tool);
  budget -= archivePart.length;
  // Sections from extensions (AgentBees Pro: files this branch changed that others are also changing).
  const overlapPart = handoffSections(store.root);
  budget -= overlapPart.length;
  // The newest task plan (any tool, any machine): where the work stopped, as a checklist.
  // The agent's own task list; AI-DLC and Kiro spec progress (agent "workflow") have their own sections.
  const planPart = planSection(latestPlanRecord([...store.records(), ...store.remoteRecords()].filter(isAgentPlan)), ago);
  budget -= planPart.length;
  // A newer plan replaces the one a rebuilt brief carries.
  let briefPart = planPart ? briefText.replace(/\n## Plan\n[\s\S]*?(?=\n## |$)/, "") : briefText;
  const fullBrief = briefPart;
  if (briefPart.length > budget * 0.5) briefPart = `${briefPart.slice(0, Math.floor(budget * 0.5))}\n…(brief trimmed)\n`;
  budget -= briefPart.length;
  const askedPart = brief === local ? askedSection(store, brief, since, budget) : "";
  budget -= askedPart.length;
  const { lines, shortened, dropped } = fitChanges(since, budget);
  const notes = [
    shortened ? `${shortened} older prompt${shortened === 1 ? "" : "s"}/decision${shortened === 1 ? "" : "s"} shortened` : "",
    dropped ? `${dropped} older change${dropped === 1 ? "" : "s"} omitted` : "",
  ].filter(Boolean);
  if (opts.report) Object.assign(opts.report, { changes: since.length, shown: lines.length, shortened, dropped, briefTrimmed: briefPart !== fullBrief, plan: planPart.length > 0 });
  const changes = lines.length
    ? `\n## Changes since the brief\n\n${notes.length ? `(${notes.join("; ")}: the bees_get_handoff tool with full=true, or \`bees context --full\`, shows everything)\n` : ""}${lines.join("\n")}\n`
    : "";
  return `${header.join("\n")}\n${overlapPart}${planPart}${specPart}${aidlcPart}${briefPart}${askedPart}${knowledgePart}${changes}${archivePart}${footer}`;
}

/** A plan record of the agent's own task list (AI-DLC and Kiro spec progress have their own sections). */
function isAgentPlan(r: ChangeRecord): boolean {
  return r.agent !== "workflow" && r.tool !== "aidlc";
}

/**
 * When a session ends without notes, the brief is rebuilt from the log and the changes it covers are archived. What
 * the person asked for, their decisions and the agent's last reply are in no notes then, so they are read back
 * from the log. They are never written to the brief: it is committed to git, and the log stays on this machine.
 */
function askedSection(store: Store, brief: Brief | null, since: ChangeRecord[], budget: number): string {
  if (!brief || brief.meta.source !== "rebuilt") return "";
  const covered = store.recordsSince(Number(brief.meta.since_seq ?? 0)).filter((r) => r.seq <= brief.meta.covers_seq);
  const lastReply = covered.filter((r) => r.kind === "reply").at(-1);
  const said = covered
    .filter((r) => r.kind === "prompt" || (r.kind === "decision" && r.tool !== "aidlc") || r === lastReply)
    // The brief already quotes the newest changes in full.
    .filter((r) => !brief.body.includes(formatChange(r)));
  if (!said.length) return "";
  const title = "\n## Prompts and decisions before the brief\n\n";
  const later = since.reduce((n, r) => n + formatChange(r).length + 1, 0);
  const { lines, dropped } = fitChanges(said, budget - Math.min(later, budget * 0.4) - title.length - 80);
  if (!lines.length) return "";
  return `${title}${dropped ? `(${dropped} older left out: bees_search finds them)\n` : ""}${lines.join("\n")}\n`;
}

/** One short section naming the archived conversations, newest first, so the agent knows what it can read. */
export function archivePointer(root: string, currentTool: string): string {
  const sessions = listSessions(root).filter((s) => s.entries > 0);
  if (!sessions.length) return "";
  const lines = sessions.slice(0, 5).map(
    (s) => `- ${toolName(s.tool)} · ${s.entries} messages · last ${s.last ? ago(s.last) : "unknown"} · session=${s.key}${s.tool === currentTool ? " (this tool)" : ""}`,
  );
  const more = sessions.length > 5 ? `\n(${sessions.length - 5} older sessions: bees_get_transcript list=true)` : "";
  return `\n## Earlier conversations, archived in full\n\n${lines.join("\n")}${more}\nRead one with bees_get_transcript (session=<key>), or search them all with bees_search.\n`;
}

/**
 * The Kiro spec as knowledge for the next agent: tasks (always), then requirements and design in
 * full when they fit, else their headings and the file to read.
 */
export function specSection(spec: KiroSpec, budget: number): string {
  const tasks = spec.tasks.length
    ? spec.tasks
        .map((t) => `${"  ".repeat(t.depth)}- [${t.done ? "x" : t.inProgress ? "-" : " "}] ${taskLabel(t)}${t === spec.next ? "  ← next" : ""}`)
        .join("\n")
    : "(no tasks.md yet)";
  const head = `\n## Kiro spec: ${spec.name} (${spec.dir})\n\nThis spec is the agreed requirements, design and task list for this work. Follow it; do the next unchecked task.\n\n### Tasks${spec.total ? ` (${spec.done} of ${spec.total} done)` : ""}\n\n${tasks}\n`;
  const doc = (title: string, file: string, text: string | undefined, full: boolean) => {
    if (!text) return "";
    if (full) return `\n### ${title} (${spec.dir}/${file})\n\n${text}\n`;
    const outline = headings(text);
    return `\n### ${title}: too long to include, read ${spec.dir}/${file}\n${outline.length ? `\n${outline.join("\n")}\n` : ""}`;
  };
  for (const [reqFull, designFull] of [
    [true, true],
    [false, true],
    [false, false],
  ] as const) {
    const text = `${head}${doc("Requirements", "requirements.md", spec.requirements, reqFull)}${doc("Design", "design.md", spec.design, designFull)}`;
    if (text.length <= budget || (!reqFull && !designFull)) return text;
  }
  return head;
}

/** Records worth showing the next agent: everything except session starts. */
export function isReportable(record: ChangeRecord): boolean {
  return record.kind !== "session_start";
}

/**
 * One change as the next agent reads it. Prompts and AI-DLC decisions carry their complete text
 * (indented under the line) unless `short` is set, in which case only the one-line summary shows.
 */
export function formatChange(record: ChangeRecord, short = false): string {
  const time = record.ts.slice(11, 16);
  const where = record.stage ? ` [${record.stage}${record.unit ? ` ${record.unit}` : ""}]` : "";
  const elsewhere = record.machine !== machineId() && record.tool !== "aidlc" ? " (another machine)" : "";
  const who = `${record.kind === "prompt" ? `You → ${toolName(record.tool)}` : record.kind === "reply" ? `${toolName(record.tool)} → You` : toolName(record.tool)}${elsewhere}`;
  const head = `- ${time} ${who}${where}: `;
  if (!record.text || short || record.kind === "plan") return `${head}${record.summary}`;
  const body = record.text
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
  return record.kind === "prompt" || record.kind === "reply" ? `${head}\n${body}` : `${head}${record.summary}\n${body}`;
}

/**
 * Fit the changes into the budget, newest kept first. Prompts and decisions keep their full text as
 * long as possible: when space runs out, the oldest full texts are shortened to their summary first,
 * then the oldest changes are left out.
 */
export function fitChanges(records: ChangeRecord[], budget: number): { lines: string[]; shortened: number; dropped: number } {
  const short = records.map(() => false);
  const render = () => records.map((r, i) => formatChange(r, short[i]));
  const size = (lines: string[]) => lines.reduce((n, l) => n + l.length + 1, 0);
  let lines = render();
  for (let i = 0; i < records.length && size(lines) > budget; i++) {
    if (records[i]!.text) {
      short[i] = true;
      lines = render();
    }
  }
  let start = 0;
  while (start < lines.length && size(lines.slice(start)) > budget) start++;
  return { lines: lines.slice(start), shortened: short.slice(start).filter(Boolean).length, dropped: start };
}

/**
 * Build a brief without the agent: keep the agent's previous notes (decisions, rejected
 * options, open questions) and refresh where we are, next step and files from state and log.
 */
export function rebuildBrief(store: Store, state: AidlcState, by: { tool: string; session: string }) {
  const previous = store.brief();
  const old: BriefSections = previous ? briefSections(previous.body) : {};
  const recent = store.records(previous?.meta.covers_seq ?? 0);
  const files = new Set<string>();
  for (const record of recent) for (const file of record.files ?? []) files.add(file.path);
  const where = [
    state.spec
      ? `Kiro spec ${state.spec.name} · ${state.spec.phase}${state.status ? ` (${state.status})` : ""}.`
      : state.phase || state.stage
        ? `AI-DLC ${[state.scope, state.phase, state.stage].filter(Boolean).join(" › ")}${state.status ? ` (${state.status})` : ""}.`
        : "No AI-DLC state or Kiro spec found.",
    recent.some(isReportable) ? `Last changes:\n${recent.filter(isReportable).slice(-8).map((r) => formatChange(r)).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return store.saveBrief(
    {
      plan: briefPlan(latestPlanRecord(recent.filter(isAgentPlan)), old.plan, recent.some((r) => r.kind === "prompt")),
      where,
      decisions: [old.decisions, ...recent.filter((r) => r.tool === "aidlc" && r.kind !== "audit").map((r) => formatChange(r).replace(/^- \d\d:\d\d /, "- "))]
        .filter(Boolean)
        .join("\n") || undefined,
      rejected: old.rejected,
      questions: old.questions,
      next: state.next ? `${state.spec ? "Next Kiro task" : "AI-DLC next"}: ${state.next}` : old.next,
      files: files.size ? [...files].slice(0, 30).map((f) => `- ${f}`).join("\n") : old.files,
    },
    {
      ...by,
      source: "rebuilt",
      stage: state.stageSlug,
      since: !previous ? 0 : previous.meta.source === "rebuilt" ? Number(previous.meta.since_seq ?? 0) : previous.meta.covers_seq,
    },
  );
}

export interface HandoffResult {
  ok: boolean;
  message: string;
}

/** `bees handoff <tool>`: safe-point check, fresh brief, release the lock, tell the person how to continue. */
export function handoff(root: string, target: string, opts: { rebuild: boolean; session?: string }): HandoffResult {
  if (!(TOOLS as readonly string[]).includes(target)) {
    return { ok: false, message: `Unknown tool "${target}". Use one of: ${TOOLS.join(", ")}.` };
  }
  const { store, state } = openStore(root);
  if (state.reviewPending) {
    return {
      ok: false,
      message: `Refused: AI-DLC shows a review in progress (${state.status}). Finish or settle the review in the current tool first, then hand off.`,
    };
  }
  const brief = store.brief();
  const unbriefed = store.head().seq - (brief?.meta.covers_seq ?? 0);
  const lines: string[] = [];
  if (opts.rebuild || !brief) {
    rebuildBrief(store, state, { tool: "bees", session: opts.session ?? "cli" });
    lines.push(`Brief rebuilt automatically at ${store.briefPath}.`);
  } else if (unbriefed > 0) {
    lines.push(
      `Note: ${unbriefed} change${unbriefed === 1 ? "" : "s"} since the last brief. The new tool still gets them from the change log.`,
      "For better notes, ask the current agent to save the handoff (bees_save_handoff) before you switch, or run with --rebuild.",
    );
  }
  store.releaseLock();
  const installed = installedHarnesses(root);
  lines.push(`Handoff ready for ${toolName(target)} on intent ${store.intent}${state.stage ? ` (${state.stage})` : ""}.`);
  if (!installed.includes(target) && target !== "gemini-cli" && target !== "antigravity") {
    const harness = target === "claude-code" ? "claude" : target;
    lines.push(`AI-DLC does not look set up for ${toolName(target)} here. Run: aidlc config --harness ${harness}`);
  }
  const invoke: Record<string, string> = {
    "claude-code": "Open Claude Code in this repo and run /aidlc. The AgentBees hook loads the handoff first.",
    codex:
      "Open Codex in this repo and run $aidlc. The AgentBees hook loads the handoff first " +
      "(one-time setup: bees init --codex, then /hooks in Codex and trust all).",
    kiro:
      "Open Kiro IDE (pick the aidlc agent) or run kiro-cli --v3, then /aidlc. The AgentBees hook loads the handoff " +
      "on the first prompt (one-time setup: bees init --kiro).",
    cursor:
      "Open Cursor (or the agent CLI) in this repo and run /aidlc. The AgentBees hook loads the handoff first " +
      "(one-time setup: bees init --cursor, then restart Cursor).",
    "gemini-cli":
      "Open Gemini CLI in this repo. The AgentBees hook loads the handoff first (one-time setup: bees init --gemini). " +
      "AI-DLC has no Gemini CLI harness yet, so /aidlc is not available there.",
    antigravity:
      "Open Antigravity CLI (agy) in this repo. The AgentBees hook loads the handoff first (one-time setup: bees init --agy). " +
      "AI-DLC has no Antigravity harness yet, so /aidlc is not available there.",
  };
  lines.push(invoke[target]!);
  return { ok: true, message: lines.join("\n") };
}

export function statusText(root: string): string {
  const { store, state, statePath } = openStore(root);
  const head = store.head();
  const brief = store.brief();
  const lock = store.lock();
  return [
    `intent:   ${store.intent}${statePath ? "" : " (no AI-DLC state found)"}`,
    `stage:    ${[state.scope, state.phase, state.stage].filter(Boolean).join(" › ") || "unknown"}`,
    `changes:  ${head.seq} logged, ${head.seq - (brief?.meta.covers_seq ?? 0)} since the brief`,
    `brief:    ${brief ? `${brief.meta.source}, by ${toolName(brief.meta.written_by_tool)} at ${brief.meta.written_at}` : "none yet"}`,
    `lock:     ${lock ? `${toolName(lock.tool)} session ${truncate(lock.session, 12)}${store.isLive(lock) ? "" : " (stale)"}` : "free"}`,
    `store:    ${store.dir}`,
  ].join("\n");
}
