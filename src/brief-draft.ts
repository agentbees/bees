import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { openStore } from "./handoff.ts";
import { rememberFromBrief } from "./knowledge.ts";
import { agentSections } from "./store.ts";

/**
 * The agent's brief, without a shell command. When the bees_save_handoff tool isn't available, bees asks the agent
 * to write its brief as JSON to this file with its ordinary file tool; the next hook picks it up, saves it as the
 * agent's brief and deletes the file. (Asking for `bees brief --save` with JSON in a heredoc instead tripped Claude
 * Code's shell safety check, "brace with quote character", which stops the turn for a person to answer.)
 * Local only: it's in the .bees ignore list.
 */
export const BRIEF_DRAFT = ".bees/brief-draft.json";

export const BRIEF_DRAFT_HELP =
  `write it as JSON to ${BRIEF_DRAFT} with your file tool (bees saves it): ` +
  '{"where": …, "decisions": …, "rejected": …, "questions": …, "next": …}';

/** True for the draft file itself, so writing it isn't logged as a change to the project. */
export function isBriefDraft(path: string): boolean {
  return path.replace(/\\/g, "/").replace(/^\.\//, "") === BRIEF_DRAFT;
}

/**
 * Save the agent's draft brief, if there is one, and delete the file. A draft without "where" and "next", or that
 * isn't JSON, is removed too (so it can't be read again every turn) and nothing is saved. Never throws.
 */
export function ingestBriefDraft(root: string): { covers: number; facts: number } | null {
  const path = join(root, BRIEF_DRAFT);
  if (!existsSync(path)) return null;
  try {
    let sections: ReturnType<typeof agentSections> | null = null;
    try {
      sections = agentSections(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      sections = null;
    }
    if (!sections?.where || !sections.next) return null;
    const { store, state } = openStore(root);
    // Whoever worked last wrote it.
    const last = store.recordsSince(0).filter((r) => r.tool !== "aidlc").at(-1);
    const by = { tool: last?.tool ?? "claude-code", session: last?.session ?? "draft" };
    const brief = store.saveBrief(sections, { ...by, source: "agent", stage: state.stageSlug });
    const facts = rememberFromBrief(root, sections, by);
    return { covers: brief.meta.covers_seq, facts };
  } catch {
    return null;
  } finally {
    try {
      unlinkSync(path);
    } catch {
      /* already gone */
    }
  }
}
