import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readKnowledge } from "./knowledge.ts";
import { Store } from "./store.ts";
import { listSessions, readEntries } from "./transcript.ts";

/** One search hit, with where it came from so the agent can read more around it. */
export interface Hit {
  score: number;
  where: string;
  ts?: string;
  snippet: string;
}

function terms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/\s+/).filter((t) => t.length > 1))];
}

function scoreOf(text: string, words: string[], phrase: string): number {
  const lower = text.toLowerCase();
  let score = 0;
  for (const w of words) if (lower.includes(w)) score++;
  if (score && phrase.length > 3 && lower.includes(phrase)) score += words.length;
  return score;
}

function snippet(text: string, words: string[], width = 280): string {
  const lower = text.toLowerCase();
  const at = Math.max(0, Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0)));
  const start = Math.max(0, at - Math.floor(width / 3));
  const piece = text.slice(start, start + width).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${piece}${start + width < text.length ? "…" : ""}`;
}

/**
 * Search the project knowledge, every archived conversation and every work item's change log.
 * Needs every word to score well; the full phrase scores higher. Newest first among equal scores.
 */
export function search(root: string, query: string, limit = 20): Hit[] {
  const words = terms(query);
  if (!words.length) return [];
  const phrase = query.toLowerCase().trim();
  const hits: Hit[] = [];
  const add = (text: string, where: string, ts?: string, boost = 0) => {
    const score = scoreOf(text, words, phrase) + (scoreOf(text, words, phrase) ? boost : 0);
    if (score >= Math.max(1, Math.ceil(words.length / 2))) hits.push({ score, where, ts, snippet: snippet(text, words) });
  };

  // Knowledge is the distilled version of what was said: it ranks above raw conversation lines.
  for (const e of readKnowledge(root)) add(`${e.title} ${e.text ?? ""}`, `knowledge [${e.category}] ${e.title}`, e.ts, 1);

  for (const s of listSessions(root)) {
    for (const entry of readEntries(root, s.key)) add(entry.text, `transcript ${s.key} #${entry.n} (${entry.role})`, entry.ts);
  }

  const handoffs = join(root, ".bees", "handoffs");
  if (existsSync(handoffs)) {
    for (const intent of readdirSync(handoffs)) {
      const store = new Store(root, intent);
      for (const r of store.recordsSince(0)) add(r.text ?? r.summary, `change ${intent} seq ${r.seq} (${r.kind}, ${r.tool})`, r.ts);
    }
  }

  return hits.sort((a, b) => b.score - a.score || (b.ts ?? "").localeCompare(a.ts ?? "")).slice(0, limit);
}

export function formatHits(query: string, hits: Hit[]): string {
  if (!hits.length) return `No matches for "${query}" in project knowledge, archived conversations or the change log.`;
  const lines = hits.map((h) => `- ${h.where}${h.ts ? ` · ${h.ts.slice(0, 16).replace("T", " ")}` : ""}\n  ${h.snippet}`);
  return `${hits.length} match${hits.length === 1 ? "" : "es"} for "${query}" (read around a transcript hit with bees_get_transcript session=<key> from=<#>):\n${lines.join("\n")}`;
}
