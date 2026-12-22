import { detectTools, type GlobalTool } from "./init.ts";
import { ago, loadConfig, openStore, toolName } from "./handoff.ts";
import type { ChangeRecord, StopReason } from "./store.ts";

/**
 * Where work stopped, and where it could continue, for bees resume and the status hint. A suggestion only: bees never switches
 * tools or changes settings by itself; `bees resume` opens another tool only when the person asks for it.
 */

/** Handoff targets (`bees handoff <tool>`), in the order bees suggests them. */
export const TARGETS = ["claude-code", "codex", "cursor", "antigravity", "kiro", "gemini-cli"] as const;
export type Target = (typeof TARGETS)[number];

const TARGET_OF: Record<GlobalTool, Target> = { claude: "claude-code", codex: "codex", cursor: "cursor", agy: "antigravity", kiro: "kiro", gemini: "gemini-cli" };

/** The tools that look installed on this machine, as handoff targets. */
export function installedTargets(found: Record<GlobalTool, boolean> = detectTools()): Target[] {
  const have = new Set((Object.keys(TARGET_OF) as GlobalTool[]).filter((t) => found[t]).map((t) => TARGET_OF[t]));
  return TARGETS.filter((t) => have.has(t));
}

export interface Stop {
  tool: string;
  reason: StopReason | null;
  summary: string;
  ts: string;
}

/** A turn that ended early: the structured reason (0.1.12 and later), or the words older versions wrote. */
function stopOf(r: ChangeRecord): Stop | null {
  if (r.kind !== "audit" || !r.summary.startsWith("Stopped:")) return null;
  const reason = r.stop?.reason ?? (/hit its usage limit/.test(r.summary) ? "usage_limit" : null);
  return { tool: r.tool, reason, summary: r.summary, ts: r.ts };
}

/**
 * The newest turn in the active work item, if it stopped early and nobody has started a session or prompted since.
 * Only the last few hundred records are read.
 */
export function lastStop(root: string): Stop | null {
  const { store } = openStore(root);
  const head = store.head().seq;
  const recent = store.recordsSince(Math.max(0, head - 300));
  for (let i = recent.length - 1; i >= 0; i--) {
    const r = recent[i]!;
    if (r.kind === "prompt" || r.kind === "session_start") return null;
    const stop = stopOf(r);
    if (stop) return stop;
  }
  return null;
}

/** The other installed tools work could continue in, after one stopped. */
export function continueIn(stoppedTool: string, installed: Target[]): Target[] {
  return installed.filter((t) => t !== stoppedTool);
}

/**
 * One line for `bees status` and `bees resume` after a usage-limit stop, e.g.
 * "Claude Code stopped on a usage limit 20 min ago. Continue in Codex: bees resume codex". Null when there's nothing
 * to say, or the repo turned the hint off (`bees config switch-hint off`).
 */
export function switchHint(root: string, installed: Target[] = installedTargets()): string | null {
  if (loadConfig(root).switchHint === false) return null;
  const stop = lastStop(root);
  if (!stop || stop.reason !== "usage_limit") return null;
  const next = continueIn(stop.tool, installed)[0];
  const head = `${toolName(stop.tool)} stopped on a usage limit ${ago(stop.ts)}.`;
  return next ? `${head} Continue in ${toolName(next)}: bees resume ${next}` : `${head} No other coding tool found on this machine.`;
}

/** Accepts a tool's id or its everyday name: "claude", "Claude Code", "agy", "gemini" … */
export function parseTarget(name: string): Target | null {
  const n = name.trim().toLowerCase().replace(/\s+/g, "-");
  const alias: Record<string, Target> = { claude: "claude-code", "claude-code": "claude-code", codex: "codex", cursor: "cursor", "cursor-agent": "cursor", agy: "antigravity", antigravity: "antigravity", kiro: "kiro", "kiro-cli": "kiro", gemini: "gemini-cli", "gemini-cli": "gemini-cli" };
  return alias[n] ?? null;
}
