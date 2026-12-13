import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mask } from "./mask.ts";
import { headings, listSpecs, readSpec, taskLabel } from "./kiro-spec.ts";
import { ensureDir, now, sha, truncate, writeFileAtomic } from "./util.ts";

/**
 * Project knowledge base: lasting facts any agent should know, kept across sessions and tools.
 * .bees/knowledge/entries.jsonl is the record (committed to git, merged as a union, so it also travels
 * between machines and teammates); KNOWLEDGE.md is the same list rendered for people.
 *
 * Entries come from agents (bees_remember), from saved briefs (decisions and rejected options), from
 * AI-DLC's audit trail (its decisions, approvals, requested changes and learned rules), from Kiro specs
 * (one entry per spec, kept current) and from the CLI (bees remember). Duplicates are ignored.
 * An entry is updated by appending it again with the same id: the last copy wins, so a git union merge
 * of two branches still reads correctly.
 */

export const CATEGORIES = ["decision", "rejected", "architecture", "convention", "gotcha", "fact", "question"] as const;
export type Category = (typeof CATEGORIES)[number];

const CATEGORY_TITLES: Record<Category, string> = {
  decision: "Decisions",
  rejected: "Rejected options",
  architecture: "Architecture",
  convention: "Conventions",
  gotcha: "Gotchas",
  fact: "Facts",
  question: "Open questions",
};

export interface KnowledgeEntry {
  id: string;
  ts: string;
  category: Category;
  title: string;
  text?: string;
  tool: string;
  session: string;
  source: "agent" | "brief" | "cli" | "aidlc" | "kiro-spec";
}

export function knowledgeDir(root: string): string {
  return join(root, ".bees", "knowledge");
}

function entriesFile(root: string): string {
  return join(knowledgeDir(root), "entries.jsonl");
}

export function readKnowledge(root: string): KnowledgeEntry[] {
  const path = entriesFile(root);
  if (!existsSync(path)) return [];
  // First position, last value: an updated entry stays where it was first added.
  const byId = new Map<string, KnowledgeEntry>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as KnowledgeEntry;
      byId.set(entry.id, entry);
    } catch {
      /* a merge can leave a bad line: skip it */
    }
  }
  return [...byId.values()];
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function asCategory(value: unknown): Category {
  const v = String(value ?? "").toLowerCase().trim();
  return (CATEGORIES as readonly string[]).includes(v) ? (v as Category) : "fact";
}

/**
 * Add one entry; returns it, or null when the same thing is already known. `key` sets what counts as
 * "the same" (default: category and title).
 */
export function remember(
  root: string,
  input: { category: Category; title: string; text?: string; key?: string },
  by: { tool: string; session: string; source: KnowledgeEntry["source"] },
): KnowledgeEntry | null {
  const title = truncate(mask(input.title), 200);
  if (!title) return null;
  const text = input.text?.trim() ? mask(input.text.trim()).slice(0, 4000) : undefined;
  const id = sha(input.key ?? `${input.category}\n${normalise(title)}`, 12);
  if (readKnowledge(root).some((e) => e.id === id)) return null;
  const entry: KnowledgeEntry = { id, ts: now(), category: input.category, title, ...(text ? { text } : {}), ...by };
  ensureDir(knowledgeDir(root));
  appendFileSync(entriesFile(root), `${JSON.stringify(entry)}\n`);
  renderKnowledge(root);
  return entry;
}

/** Add or replace the entry with this key; writes only when its title or text changed. */
export function upsert(
  root: string,
  input: { category: Category; title: string; text?: string; key: string },
  by: { tool: string; session: string; source: KnowledgeEntry["source"] },
): boolean {
  const id = sha(input.key, 12);
  const title = truncate(mask(input.title), 200);
  const text = input.text?.trim() ? mask(input.text.trim()).slice(0, 4000) : undefined;
  const current = readKnowledge(root).find((e) => e.id === id);
  if (current && current.title === title && current.text === text && current.category === input.category) return false;
  const entry: KnowledgeEntry = { id, ts: now(), category: input.category, title, ...(text ? { text } : {}), ...by };
  ensureDir(knowledgeDir(root));
  appendFileSync(entriesFile(root), `${JSON.stringify(entry)}\n`);
  renderKnowledge(root);
  return true;
}

/**
 * Keep one knowledge entry per Kiro spec in .kiro/specs/: what it covers (requirements and design
 * headings), where its files are and how far its tasks are. It stays after the spec is done or another
 * spec becomes the active work item. Returns how many entries changed.
 */
export function syncSpecKnowledge(root: string): number {
  let changed = 0;
  for (const found of listSpecs(root)) {
    const spec = readSpec(root, found);
    const outline = (text: string | undefined) =>
      text
        ? headings(text)
            .map((h) => h.replace(/^#+\s*/, ""))
            .filter((h, i) => i > 0 || !/^(requirements|design)( document)?$/i.test(h))
            .slice(0, 14)
            .join(" · ")
        : "";
    const progress = spec.total ? `${spec.done} of ${spec.total} tasks done${spec.next ? `; next: ${taskLabel(spec.next)}` : ""}` : "no tasks yet";
    const text = [
      `Files: ${spec.dir}/ (requirements.md, design.md, tasks.md). Phase: ${spec.phase}; ${progress}.`,
      outline(spec.requirements) ? `Requirements: ${outline(spec.requirements)}` : "",
      outline(spec.design) ? `Design: ${outline(spec.design)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const title = `Kiro spec ${spec.name}${spec.total && spec.done === spec.total ? " (all tasks done)" : ""}`;
    if (upsert(root, { category: "architecture", title, text, key: `kiro-spec\n${spec.name}` }, { tool: "kiro", session: `spec-${spec.name}`, source: "kiro-spec" })) changed++;
  }
  return changed;
}

/** Bullets ("- x", "* x", "1. x") or plain lines of a brief section, one entry each. */
export function bulletsOf(section: string | undefined): string[] {
  if (!section) return [];
  return section
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter((l) => l.length > 3 && !/^(none|n\/a|nothing)\.?$/i.test(l));
}

/** Keep a brief's decisions and rejected options as lasting knowledge. */
export function rememberFromBrief(
  root: string,
  sections: { decisions?: string; rejected?: string },
  by: { tool: string; session: string },
): number {
  let added = 0;
  for (const [category, section] of [["decision", sections.decisions], ["rejected", sections.rejected]] as const) {
    for (const line of bulletsOf(section)) {
      const [title, ...rest] = splitTitle(line);
      if (remember(root, { category, title: title!, text: rest.join(" ") || undefined }, { ...by, source: "brief" })) added++;
    }
  }
  return added;
}

/** "Use Postgres: because …" → title "Use Postgres", text "because …" (long lines keep a short title). */
function splitTitle(line: string): string[] {
  const m = line.match(/^(.{4,120}?)(?::\s+| — | - )(.+)$/);
  if (m) return [m[1]!, m[2]!];
  return line.length > 160 ? [truncate(line, 120), line] : [line];
}

export function renderKnowledge(root: string): void {
  const entries = readKnowledge(root);
  const parts = ["# Project knowledge", "", "Kept by AgentBees from every coding tool's sessions. Agents add to it with the bees_remember tool.", ""];
  for (const category of CATEGORIES) {
    const items = entries.filter((e) => e.category === category);
    if (!items.length) continue;
    parts.push(`## ${CATEGORY_TITLES[category]}`, "");
    for (const e of items) parts.push(`- **${e.title}**${e.text ? `: ${e.text.replace(/\n+/g, " ")}` : ""} _(${e.tool}, ${e.ts.slice(0, 10)})_`);
    parts.push("");
  }
  writeFileAtomic(join(knowledgeDir(root), "KNOWLEDGE.md"), `${parts.join("\n").trimEnd()}\n`);
}

/** The knowledge part of a session-start handoff, newest first per category, within `budget` characters. */
export function knowledgeSection(root: string, budget: number): string {
  const entries = readKnowledge(root);
  if (!entries.length || budget < 200) return "";
  const head = `\n## Project knowledge (${entries.length} entr${entries.length === 1 ? "y" : "ies"}, from every tool's sessions)\n\n`;
  const lines: string[] = [];
  let size = head.length + 120;
  let shown = 0;
  for (const category of CATEGORIES) {
    for (const e of entries.filter((x) => x.category === category).reverse()) {
      const line = `- [${category}] ${e.title}${e.text ? `: ${truncate(e.text, 160)}` : ""}`;
      if (size + line.length + 1 > budget) continue;
      lines.push(line);
      size += line.length + 1;
      shown++;
    }
  }
  const more = entries.length - shown;
  return `${head}${lines.join("\n")}\n${more > 0 ? `(${more} more: bees_get_knowledge or .bees/knowledge/KNOWLEDGE.md)\n` : ""}`;
}

export function knowledgeText(root: string): string {
  const path = join(knowledgeDir(root), "KNOWLEDGE.md");
  if (!existsSync(path)) return "No project knowledge recorded yet. Add some with the bees_remember tool.";
  return readFileSync(path, "utf8");
}
