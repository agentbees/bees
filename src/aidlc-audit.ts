import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { mask } from "./mask.ts";
import { type Category, remember } from "./knowledge.ts";
import type { Kind, Store } from "./store.ts";
import { readJson, slug, truncate, writeJsonAtomic } from "./util.ts";

/**
 * Import AI-DLC's own decisions into the handoff change log, in full.
 *
 * AI-DLC keeps an append-only audit trail per intent at
 * `aidlc/spaces/<space>/intents/<id>/audit/*.md` (one shard per clone): Markdown blocks separated
 * by `---`, each with `**Event**: NAME` and `**Field**: value` lines (core/knowledge/aidlc-shared/
 * audit-format.md). bees reads only the bytes added since its last read (offsets kept in
 * `.bees/handoffs/<intent>/aidlc-cursor.json`) and copies the decision events, every field
 * except AI-DLC's internal fingerprints and ids, with secrets masked.
 */

/**
 * `knowledge`: also keep the event in the project knowledge (questions still open, stage completions and
 * summary confirmations stay in the change log only).
 */
const IMPORT: Record<string, { kind: Kind; label: string; main: string[]; knowledge?: Category }> = {
  WORKFLOW_STARTED: { kind: "decision", label: "Workflow started", main: ["Request", "Scope"], knowledge: "decision" },
  SCOPE_CHANGED: { kind: "decision", label: "Scope changed", main: ["New", "Scope", "Reason"], knowledge: "decision" },
  RECOMPOSED: { kind: "decision", label: "Plan recomposed", main: ["Reason", "Details"], knowledge: "decision" },
  DECISION_RECORDED: { kind: "question", label: "Question put to the person", main: ["Decision"] },
  QUESTION_ANSWERED: { kind: "answer", label: "Question answered", main: ["Details", "Person Reply"], knowledge: "decision" },
  GATE_APPROVED: { kind: "approval", label: "Gate approved", main: ["Stage", "User Input"], knowledge: "decision" },
  GATE_REJECTED: { kind: "approval", label: "Changes requested", main: ["Feedback"], knowledge: "rejected" },
  PLAN_APPROVAL_RECORDED: { kind: "approval", label: "Plan approved", main: ["Details"], knowledge: "decision" },
  PLAN_APPROVAL_OVERRIDDEN: { kind: "approval", label: "Plan approval overridden", main: ["Reason"], knowledge: "decision" },
  SUMMARY_CONFIRMATION_RECORDED: { kind: "approval", label: "Summary confirmed", main: ["Details"] },
  CHANGE_ACCEPTED: { kind: "decision", label: "Change accepted", main: ["Details", "Reason"], knowledge: "decision" },
  UNIT_CHANGE_REQUESTED: { kind: "decision", label: "Unit change requested", main: ["Person Words", "Details"], knowledge: "decision" },
  ASKED_CHANGE_ALLOWED: { kind: "decision", label: "Asked change allowed", main: ["Person Words", "Details"], knowledge: "decision" },
  REVIEW_COMPLETED: { kind: "decision", label: "Review completed", main: ["Verdict"], knowledge: "decision" },
  STAGE_COMPLETED: { kind: "audit", label: "Stage completed", main: ["Stage", "Details"] },
  RULE_LEARNED: { kind: "decision", label: "Rule learned", main: ["Rule", "Details"], knowledge: "convention" },
};

/** Fields that identify or fingerprint things for AI-DLC's own checks: no use to the next agent. */
const DROP = /^(Timestamp|Event|Message Ids?|Question Id|Question Shows|Question Chat|Question Type|Session|Run floor|Directive Epoch|Validation Basis|Hash Scope|Summary Authorization Id|Git Name)$|(Digest|Fingerprint|SHA-256|Request Id|Record)$/;

export interface AuditBlock {
  event: string;
  title: string;
  fields: Array<[string, string]>;
}

/** Parse AI-DLC audit Markdown into blocks. A line that is not `**Field**: value` continues the previous field. */
export function parseAuditBlocks(text: string): AuditBlock[] {
  const blocks: AuditBlock[] = [];
  for (const chunk of text.split(/^---\s*$/m)) {
    const fields: Array<[string, string]> = [];
    let title = "";
    for (const line of chunk.split("\n")) {
      const heading = line.match(/^##\s+(.+)$/);
      if (heading && !fields.length) {
        title = heading[1]!.trim();
        continue;
      }
      const field = line.match(/^\*\*(.+?)\*\*:\s?(.*)$/);
      if (field) fields.push([field[1]!.trim(), field[2]!.trimEnd()]);
      else if (fields.length && line.trim()) fields[fields.length - 1]![1] += `\n${line.trimEnd()}`;
    }
    const event = fields.find(([k]) => k === "Event")?.[1].trim();
    if (event) blocks.push({ event, title, fields });
  }
  return blocks;
}

/** Turn one imported block into a change record's summary and full text. */
export function describeBlock(block: AuditBlock): { kind: Kind; summary: string; text: string; stage?: string; agent?: string; knowledge?: Category } | null {
  const spec = IMPORT[block.event];
  if (!spec) return null;
  const get = (name: string) => block.fields.find(([k]) => k === name)?.[1].trim();
  const kept = block.fields.filter(([k]) => !DROP.test(k));
  const main = spec.main.map(get).find((v) => v && v.length);
  const when = get("Timestamp");
  const text = mask([...(when ? [`Recorded by AI-DLC: ${when}`] : []), ...kept.map(([k, v]) => `${k}: ${v}`)].join("\n"));
  const stage = get("Stage");
  return {
    kind: spec.kind,
    summary: truncate(mask(`${spec.label}${main ? `: ${main}` : ""}`), 200),
    text,
    ...(stage ? { stage: slug(stage) } : {}),
    ...(get("Agent") ? { agent: get("Agent")! } : {}),
    ...(spec.knowledge ? { knowledge: spec.knowledge } : {}),
  };
}

/** Copy new AI-DLC decision events for the intent into the store. Returns how many were imported. Never throws. */
export function importAidlcDecisions(store: Store, statePath: string | null): number {
  if (!statePath) return 0;
  try {
    const auditDir = join(dirname(statePath), "audit");
    if (!existsSync(auditDir)) return 0;
    const cursorPath = join(store.dir, "aidlc-cursor.json");
    const offsets = readJson<Record<string, number>>(cursorPath, {});
    let imported = 0;
    let changed = false;
    for (const name of readdirSync(auditDir).filter((f) => f.endsWith(".md")).sort()) {
      const path = join(auditDir, name);
      const size = statSync(path).size;
      const from = offsets[name] ?? 0;
      if (size <= from) {
        if (size < from) {
          offsets[name] = 0; // shard rewritten or truncated: read again from the start next time
          changed = true;
        }
        continue;
      }
      const fresh = readBytes(path, from, size);
      // AI-DLC appends a whole block per write, ending in a newline. If the new bytes do not end in
      // one, a write is in progress: consume only up to the last separator and read the rest next time.
      const whole = fresh.endsWith("\n");
      const lastSep = fresh.lastIndexOf("\n---");
      const complete = whole ? fresh : lastSep >= 0 ? fresh.slice(0, lastSep) : "";
      const consumed = whole ? Buffer.byteLength(fresh) : lastSep >= 0 ? Buffer.byteLength(fresh.slice(0, lastSep + 4)) : 0;
      for (const block of parseAuditBlocks(complete)) {
        const record = describeBlock(block);
        if (!record) continue;
        const session = `aidlc-${name.replace(/\.md$/, "")}`;
        store.append({ tool: "aidlc", session, agent: record.agent ?? "aidlc", kind: record.kind, summary: record.summary, text: record.text, stage: record.stage });
        if (record.knowledge) {
          remember(
            store.root,
            { category: record.knowledge, title: `${record.summary} (AI-DLC ${store.intent})`, text: knowledgeText(record.text), key: `aidlc\n${store.intent}\n${record.text}` },
            { tool: "aidlc", session, source: "aidlc" },
          );
        }
        imported++;
      }
      if (consumed) {
        offsets[name] = from + consumed;
        changed = true;
      }
    }
    if (changed) writeJsonAtomic(cursorPath, offsets);
    return imported;
  } catch {
    return 0;
  }
}

/** The person's words and the reasons, without AI-DLC's bookkeeping (when it was recorded, the bare approval). */
function knowledgeText(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^(Recorded by AI-DLC|Stage|User Input|Event|Agent):/.test(line))
    .join("\n");
}

function readBytes(path: string, from: number, to: number): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(to - from);
    readSync(fd, buffer, 0, buffer.length, from);
    return buffer.toString("utf8");
  } finally {
    closeSync(fd);
  }
}
