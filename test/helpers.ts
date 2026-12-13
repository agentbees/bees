import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const INTENT = "251210-inventory-api";

/** A throwaway repo with an AI-DLC intent; BEES_ROOT points at it. */
export function makeRepo(state?: Partial<Record<"phase" | "stage" | "next" | "status" | "scope", string>>): string {
  const root = mkdtempSync(join(tmpdir(), "bees-test-"));
  process.env.BEES_ROOT = root;
  delete process.env.BEES_INTENT;
  if (state !== undefined) writeState(root, state);
  return root;
}

export function writeState(root: string, state: Partial<Record<"phase" | "stage" | "next" | "status" | "scope", string>>): void {
  const dir = join(root, "aidlc", "spaces", "default", "intents", INTENT);
  mkdirSync(dir, { recursive: true });
  const s = { phase: "CONSTRUCTION", stage: "Code Generation", next: "Build and Test", status: "In Progress", scope: "feature", ...state };
  writeFileSync(
    join(dir, "aidlc-state.md"),
    [
      "# AI-DLC State",
      "## Project Information",
      `- **Scope**: ${s.scope}`,
      "## Current Status",
      `- **Lifecycle Phase**: ${s.phase}`,
      `- **Current Stage**: ${s.stage}`,
      `- **Next Stage**: ${s.next}`,
      `- **Status**: ${s.status}`,
      "",
    ].join("\n"),
  );
}
