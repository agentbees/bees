import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { mask } from "./mask.ts";
import { ensureDir, now, readJson, writeJsonAtomic } from "./util.ts";

/**
 * What each coding tool has actually sent this repo: the last time each hook event arrived, per tool, in
 * .bees/hooks-seen.json (local, not committed). `bees doctor --live` reads it to show which events a tool really
 * delivers, so support built from a tool's docs can be told apart from support seen working.
 */
export type HooksSeen = Record<string, Record<string, string>>;

export function hooksSeenPath(root: string): string {
  return join(root, ".bees", "hooks-seen.json");
}

export function readHooksSeen(root: string): HooksSeen {
  return readJson<HooksSeen>(hooksSeenPath(root), {});
}

export function noteHookSeen(root: string, tool: string, event: string): void {
  if (!existsSync(join(root, ".bees", "config.json"))) return;
  const seen = readHooksSeen(root);
  (seen[tool] ??= {})[event] = now();
  writeJsonAtomic(hooksSeenPath(root), seen);
}

/**
 * For live testing: with BEES_CAPTURE set to a folder, every hook payload is appended (secrets masked) to
 * <folder>/<tool>.jsonl, so real payload shapes can be compared with what bees expects and kept as test fixtures.
 */
export function captureHook(tool: string, event: string, raw: string): void {
  const dir = process.env.BEES_CAPTURE?.trim();
  if (!dir) return;
  ensureDir(dir);
  let payload: unknown = mask(raw);
  try {
    payload = JSON.parse(mask(raw));
  } catch {
    // keep the masked text
  }
  appendFileSync(join(dir, `${tool}.jsonl`), `${JSON.stringify({ ts: now(), tool, event, payload })}\n`);
}
