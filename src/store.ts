import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, machineId, now, readJson, sha, writeFileAtomic, writeJsonAtomic } from "./util.ts";
import { branchFor } from "./git.ts";

export type Kind =
  | "file_edit"
  | "command"
  | "approval"
  | "stage_move"
  | "question"
  | "answer"
  | "audit"
  | "session_start"
  | "session_end"
  | "prompt"
  | "reply"
  | "plan"
  | "summary"
  | "decision";

export interface FileRef {
  path: string;
  before?: string | null;
  after?: string | null;
}

export interface ChangeRecord {
  v: 1;
  seq: number;
  ts: string;
  tool: string;
  session: string;
  machine: string;
  agent: string;
  kind: Kind;
  /** The git branch checked out when the change happened (absent outside git). */
  branch?: string;
  stage?: string;
  unit?: string;
  summary: string;
  /** Complete text (secrets masked) for prompts, agent replies and AI-DLC decisions; `summary` stays one line. */
  text?: string;
  files?: FileRef[];
  /** Why a turn ended early (the `audit` "Stopped: …" records), as a stable reason the Board and AgentBees Pro can read. */
  stop?: { reason: StopReason };
  /** Progress of a Kiro spec or the AI-DLC plan (`plan` records from the workflow): its name and counts only. */
  progress?: { spec: string; done: number; total: number };
  prev: string;
}

/** usage_limit: the subscription's usage or rate limit; out_of_tokens: output or token budget used up. */
export type StopReason = "usage_limit" | "billing" | "auth" | "server_error" | "out_of_tokens" | "other";

export type NewRecord = Omit<ChangeRecord, "v" | "seq" | "ts" | "prev" | "machine"> & { machine?: string };

interface Head {
  seq: number;
  hash: string;
  stage?: string;
}

export interface BriefMeta {
  v: number;
  intent: string;
  covers_seq: number;
  written_at: string;
  written_by_tool: string;
  written_by_session: string;
  source: "agent" | "rebuilt";
  stage?: string;
  /** Rebuilt briefs only: the last change an agent's own notes cover. Later changes are only in the local log. */
  since_seq?: number;
}

export interface Brief {
  meta: BriefMeta;
  body: string;
}

export interface BriefSections {
  /** The agent's task list, in a rebuilt brief. */
  plan?: string;
  where?: string;
  decisions?: string;
  rejected?: string;
  questions?: string;
  next?: string;
  files?: string;
}

export const SECTION_TITLES: Array<[keyof BriefSections, string]> = [
  ["plan", "Plan"],
  ["where", "Where we are"],
  ["decisions", "Decisions"],
  ["rejected", "Rejected options"],
  ["questions", "Open questions"],
  ["next", "Next step"],
  ["files", "Files changed since last checkpoint"],
];

export interface Lock {
  tool: string;
  session: string;
  machine: string;
  since: string;
  heartbeat: string;
}

export const LOCK_STALE_MS = 10 * 60 * 1000;

// Hooks of one tool can run at the same moment (Cursor sends stop and afterAgentResponse together; Cursor also runs
// Claude Code plugin hooks beside its own), so writes to the log take a short lock. It never blocks a tool for long:
// after WRITE_LOCK_WAIT_MS the write goes ahead without it, and a lock older than WRITE_LOCK_STALE_MS is broken.
const WRITE_LOCK_WAIT_MS = 3_000;
const WRITE_LOCK_STALE_MS = 10_000;
const heldWriteLocks = new Map<string, number>(); // lock path -> depth, so nested writes in one process don't wait

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
const KEEP_BRIEFS = 2;

/** One intent's handoff store: .bees/handoffs/<intent-id>/ */
export class Store {
  readonly dir: string;
  readonly eventsPath: string;
  readonly headPath: string;
  readonly briefPath: string;
  readonly lockPath: string;
  readonly archiveDir: string;

  constructor(
    readonly root: string,
    readonly intent: string,
  ) {
    this.dir = join(root, ".bees", "handoffs", intent);
    this.eventsPath = join(this.dir, "events.jsonl");
    this.headPath = join(this.dir, "head.json");
    this.briefPath = join(this.dir, "latest.md");
    this.lockPath = join(this.dir, "lock.json");
    this.archiveDir = join(this.dir, "archive");
  }

  // ---------- change log ----------

  head(): Head {
    const head = readJson<Head | null>(this.headPath, null);
    if (head) return head;
    // head.json lost: recover from the last line of the log.
    const lines = this.lines(this.eventsPath);
    const last = lines.at(-1);
    if (!last) return { seq: this.archivedMaxSeq(), hash: "" };
    const record = JSON.parse(last) as ChangeRecord;
    return { seq: record.seq, hash: sha(last), stage: record.stage };
  }

  /**
   * Run `fn` holding this log's write lock: use it around a read-check-append (skip a record already there) so two
   * hooks running together can't both append it.
   */
  withWriteLock<T>(fn: () => T): T {
    const lockPath = join(this.dir, "write.lock");
    const depth = heldWriteLocks.get(lockPath) ?? 0;
    let held = depth > 0;
    if (!held) {
      ensureDir(this.dir);
      const deadline = Date.now() + WRITE_LOCK_WAIT_MS;
      while (!held && Date.now() < deadline) {
        try {
          mkdirSync(lockPath);
          held = true;
        } catch {
          try {
            if (Date.now() - statSync(lockPath).mtimeMs > WRITE_LOCK_STALE_MS) rmSync(lockPath, { recursive: true, force: true });
            else pause(10);
          } catch {
            // the lock went away between the two calls: try again
          }
        }
      }
    }
    heldWriteLocks.set(lockPath, depth + 1);
    try {
      return fn();
    } finally {
      heldWriteLocks.set(lockPath, depth);
      if (depth === 0) {
        heldWriteLocks.delete(lockPath);
        if (held) rmSync(lockPath, { recursive: true, force: true });
      }
    }
  }

  append(input: NewRecord): ChangeRecord {
    return this.withWriteLock(() => this.appendLocked(input));
  }

  private appendLocked(input: NewRecord): ChangeRecord {
    ensureDir(this.dir);
    const head = this.head();
    const branch = input.branch ?? branchFor(this.root, input.files?.[0]?.path);
    const record: ChangeRecord = {
      v: 1,
      seq: head.seq + 1,
      ts: now(),
      tool: input.tool,
      session: input.session,
      machine: input.machine ?? machineId(),
      agent: input.agent,
      kind: input.kind,
      ...(branch ? { branch } : {}),
      ...(input.stage ? { stage: input.stage } : {}),
      ...(input.unit ? { unit: input.unit } : {}),
      summary: input.summary,
      ...(input.text ? { text: input.text } : {}),
      ...(input.files?.length ? { files: input.files } : {}),
      ...(input.stop ? { stop: input.stop } : {}),
      ...(input.progress ? { progress: input.progress } : {}),
      prev: head.hash,
    };
    const line = JSON.stringify(record);
    appendFileSync(this.eventsPath, `${line}\n`);
    writeJsonAtomic(this.headPath, { seq: record.seq, hash: sha(line), stage: record.stage ?? head.stage });
    return record;
  }

  /** Records still in the live log with seq greater than `sinceSeq`. */
  records(sinceSeq = 0): ChangeRecord[] {
    return this.lines(this.eventsPath)
      .map((line) => JSON.parse(line) as ChangeRecord)
      .filter((record) => record.seq > sinceSeq);
  }

  /** Every record with seq greater than `sinceSeq`, archived segments included. */
  recordsSince(sinceSeq: number): ChangeRecord[] {
    const out: ChangeRecord[] = [];
    // An archived segment is named after its last seq, so older ones need no reading.
    const archived = this.archivedEventFiles().filter((file) => Number(file.match(/events-(\d+)\.jsonl$/)![1]) > sinceSeq);
    for (const file of [...archived, this.eventsPath]) {
      for (const line of this.lines(file)) {
        const record = JSON.parse(line) as ChangeRecord;
        if (record.seq > sinceSeq) out.push(record);
      }
    }
    return out;
  }

  // ---------- copies from other machines (cloud sync, Pro and up) ----------

  get remoteRecordsPath(): string {
    return join(this.dir, "remote.jsonl");
  }

  get remoteBriefPath(): string {
    return join(this.dir, "remote-brief.md");
  }

  get remoteLockPath(): string {
    return join(this.dir, "remote-lock.json");
  }

  /** Records other machines synced, as last downloaded. */
  remoteRecords(): ChangeRecord[] {
    return this.lines(this.remoteRecordsPath).map((line) => JSON.parse(line) as ChangeRecord);
  }

  /** The newest brief another machine synced, as last downloaded. */
  remoteBrief(): Brief | null {
    if (!existsSync(this.remoteBriefPath)) return null;
    return parseBrief(readFileSync(this.remoteBriefPath, "utf8"));
  }

  /** A live lock another machine holds on this work, as last seen by the server. */
  remoteLock(): { tool: string; member_name: string; machine: string; heartbeat: string; machine_name?: string; mine?: boolean } | null {
    return readJson(this.remoteLockPath, null);
  }

  /** Check the hash chain across archived segments and the live log. */
  verify(): { ok: boolean; count: number; problems: string[] } {
    const problems: string[] = [];
    const files = [...this.archivedEventFiles(), this.eventsPath];
    let prevHash = "";
    let prevSeq = 0;
    let count = 0;
    for (const file of files) {
      for (const line of this.lines(file)) {
        count++;
        let record: ChangeRecord;
        try {
          record = JSON.parse(line) as ChangeRecord;
        } catch {
          problems.push(`unreadable line in ${file}`);
          continue;
        }
        if (record.prev !== prevHash) problems.push(`chain broken at seq ${record.seq}`);
        if (prevSeq && record.seq !== prevSeq + 1) problems.push(`seq gap before ${record.seq}`);
        prevHash = sha(line);
        prevSeq = record.seq;
      }
    }
    return { ok: problems.length === 0, count, problems };
  }

  // ---------- brief ----------

  brief(): Brief | null {
    if (!existsSync(this.briefPath)) return null;
    return parseBrief(readFileSync(this.briefPath, "utf8"));
  }

  /** Write a new brief covering every record so far; archive the old one and rotate covered records. */
  saveBrief(sections: BriefSections, by: { tool: string; session: string; source: "agent" | "rebuilt"; stage?: string; since?: number }): Brief {
    ensureDir(this.dir);
    const head = this.head();
    const meta: BriefMeta = {
      v: 1,
      intent: this.intent,
      covers_seq: head.seq,
      written_at: now(),
      written_by_tool: by.tool,
      written_by_session: by.session,
      source: by.source,
      ...(by.stage ? { stage: by.stage } : {}),
      ...(by.since !== undefined ? { since_seq: by.since } : {}),
    };
    const body = SECTION_TITLES.filter(([key]) => sections[key]?.trim())
      .map(([key, title]) => `## ${title}\n\n${sections[key]!.trim()}\n`)
      .join("\n");
    const previous = this.brief();
    if (previous) this.archiveBrief(previous);
    writeFileAtomic(this.briefPath, renderBrief({ meta, body }));
    this.rotate(head.seq);
    return { meta, body };
  }

  private archiveBrief(previous: Brief): void {
    ensureDir(this.archiveDir);
    const name = `brief-${String(previous.meta.covers_seq).padStart(6, "0")}.md`;
    writeFileAtomic(join(this.archiveDir, name), renderBrief(previous));
    const briefs = readdirSync(this.archiveDir)
      .filter((file) => /^brief-\d+\.md$/.test(file))
      .sort();
    for (const old of briefs.slice(0, Math.max(0, briefs.length - KEEP_BRIEFS))) unlinkSync(join(this.archiveDir, old));
  }

  /** Move records with seq <= coversSeq from the live log into archive/events-<coversSeq>.jsonl. */
  private rotate(coversSeq: number): void {
    const lines = this.lines(this.eventsPath);
    if (!lines.length) return;
    const covered: string[] = [];
    const remaining: string[] = [];
    for (const line of lines) (JSON.parse(line).seq <= coversSeq ? covered : remaining).push(line);
    if (!covered.length) return;
    ensureDir(this.archiveDir);
    writeFileAtomic(
      join(this.archiveDir, `events-${String(coversSeq).padStart(6, "0")}.jsonl`),
      `${covered.join("\n")}\n`,
    );
    writeFileAtomic(this.eventsPath, remaining.length ? `${remaining.join("\n")}\n` : "");
  }

  // ---------- lock ----------

  lock(): Lock | null {
    return readJson<Lock | null>(this.lockPath, null);
  }

  isLive(lock: Lock | null, at = Date.now()): boolean {
    return !!lock && at - Date.parse(lock.heartbeat) < LOCK_STALE_MS;
  }

  takeLock(tool: string, session: string): Lock {
    const stamp = now();
    const current = this.lock();
    const lock: Lock =
      current && current.session === session
        ? { ...current, heartbeat: stamp }
        : { tool, session, machine: machineId(), since: stamp, heartbeat: stamp };
    ensureDir(this.dir);
    writeJsonAtomic(this.lockPath, lock);
    return lock;
  }

  /** Refresh the heartbeat at most once a minute, and only for the lock owner. */
  heartbeat(session: string): void {
    const lock = this.lock();
    if (!lock || lock.session !== session) return;
    if (Date.now() - Date.parse(lock.heartbeat) < 60_000) return;
    writeJsonAtomic(this.lockPath, { ...lock, heartbeat: now() });
  }

  releaseLock(session?: string): void {
    const lock = this.lock();
    if (!lock) return;
    if (session && lock.session !== session) return;
    try {
      unlinkSync(this.lockPath);
    } catch {
      /* already gone */
    }
  }

  // ---------- helpers ----------

  private lines(file: string): string[] {
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0);
  }

  private archivedEventFiles(): string[] {
    if (!existsSync(this.archiveDir)) return [];
    return readdirSync(this.archiveDir)
      .filter((file) => /^events-\d+\.jsonl$/.test(file))
      .sort()
      .map((file) => join(this.archiveDir, file));
  }

  private archivedMaxSeq(): number {
    const last = this.archivedEventFiles().at(-1);
    if (!last) return 0;
    const line = this.lines(last).at(-1);
    return line ? (JSON.parse(line) as ChangeRecord).seq : 0;
  }
}

export function renderBrief(brief: Brief): string {
  const header = Object.entries(brief.meta)
    .map(([key, value]) => `${key}: ${String(value).replace(/\n/g, " ")}`)
    .join("\n");
  return `---\n${header}\n---\n\n${brief.body.trim()}\n`;
}

export function parseBrief(text: string): Brief | null {
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return null;
  const meta: Record<string, string | number> = {};
  for (const line of match[1]!.split("\n")) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    meta[key] = /^\d+$/.test(value) ? Number(value) : value;
  }
  return { meta: meta as unknown as BriefMeta, body: match[2]!.trim() };
}

/**
 * One section as an agent sent it, as text. Agents often send a list, or a list of objects, where text is asked
 * for: each item becomes a bullet. Empty or unusable values are undefined.
 */
export function sectionText(value: unknown): string | undefined {
  const line = (v: unknown): string => {
    if (typeof v === "string") return v.trim();
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (Array.isArray(v)) return v.map(line).filter(Boolean).join(", ");
    if (v && typeof v === "object") return Object.values(v).map(line).filter(Boolean).join(": ");
    return "";
  };
  const text = Array.isArray(value)
    ? value
        .map(line)
        .filter(Boolean)
        .map((item) => (/^([-*•]|\d+[.)])\s/.test(item) ? item : `- ${item}`))
        .join("\n")
    : line(value);
  return text || undefined;
}

/** The sections an agent may write in a brief, as text whatever shape it sent them in. */
export function agentSections(input: unknown): BriefSections {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: BriefSections = {};
  for (const key of ["where", "decisions", "rejected", "questions", "next"] as const) {
    const text = sectionText(raw[key]);
    if (text) out[key] = text;
  }
  return out;
}

/** Pull the named sections back out of a brief body. */
export function briefSections(body: string): BriefSections {
  const out: BriefSections = {};
  for (const [key, title] of SECTION_TITLES) {
    const match = body.match(new RegExp(`## ${title}\\n+([\\s\\S]*?)(?=\\n## |$)`));
    if (match?.[1]?.trim()) out[key] = match[1].trim();
  }
  return out;
}
