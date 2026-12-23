import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { arch, platform } from "node:os";
import { loadGlobal, saveGlobal } from "./global.ts";
import { beesLaunch } from "./init.ts";
import { readHooksSeen } from "./live.ts";

/**
 * Opt-in anonymous usage counts (agentbees.ai privacy policy, "Usage counts"). Off unless the person said yes when
 * `bees init` asked (or ran `bees config telemetry on`). When on, bees sends at most one small report a week:
 *   a random install ID made here (not tied to the person, machine or repo), the bees version, the OS and CPU
 *   type, and which coding tools have sent bees hooks in the repo it ran in.
 * Never code, prompts, replies, file names, repo names, paths or anything from the handoff. It's sent in the
 * background from a hook and never holds up a tool. BEES_TELEMETRY=off, or a CI environment, turns it off.
 */

export interface UsageSettings {
  enabled: boolean;
  /** Random, made on this machine the first time the person says yes. */
  installId?: string;
  /** When the person answered (yes or no), so `bees init` asks only once. */
  answered?: string;
  /** When the last report went out. */
  lastSent?: string;
}

export const USAGE_INTERVAL_MS = 7 * 24 * 3600_000;

export function usageUrl(): string {
  return process.env.BEES_USAGE_URL?.trim() || "https://app.agentbees.ai/v1/usage";
}

/** Off in CI and wherever BEES_TELEMETRY says so, whatever the setting. */
function blockedByEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.BEES_TELEMETRY ?? "").trim().toLowerCase();
  if (["off", "0", "false", "no"].includes(flag)) return true;
  return !!env.CI || !!env.GITHUB_ACTIONS || !!env.BUILDKITE || !!env.GITLAB_CI;
}

export function usageSettings(): UsageSettings {
  return loadGlobal().usage ?? { enabled: false };
}

export function usageOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return usageSettings().enabled === true && !blockedByEnvironment(env);
}

/** Has the person been asked already (yes or no)? */
export function usageAnswered(): boolean {
  return !!usageSettings().answered;
}

export function setUsage(on: boolean, at = new Date()): UsageSettings {
  const current = usageSettings();
  const next: UsageSettings = { ...current, enabled: on, answered: at.toISOString() };
  if (on && !next.installId) next.installId = randomUUID();
  saveGlobal({ usage: next });
  return next;
}

/** What a report contains: nothing that identifies the person, the code or the repo. */
export function usageReport(version: string, root?: string): { installId: string; version: string; os: string; arch: string; tools: string[] } {
  const tools = root ? Object.keys(readHooksSeen(root)).sort() : [];
  return { installId: usageSettings().installId ?? "", version, os: platform(), arch: arch(), tools };
}

export function usageDue(at = Date.now()): boolean {
  if (!usageOn()) return false;
  const last = usageSettings().lastSent;
  return !last || at - Date.parse(last) >= USAGE_INTERVAL_MS;
}

/** Send one report now. True when the server took it. Never throws. */
export async function sendUsage(version: string, root?: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!usageOn()) return false;
  const report = usageReport(version, root);
  if (!report.installId) return false;
  try {
    const res = await fetchImpl(usageUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    saveGlobal({ usage: { ...usageSettings(), lastSent: new Date().toISOString() } });
    return true;
  } catch {
    return false;
  }
}

/**
 * From a hook: if a report is due, send it from a separate background process so the tool never waits. The send
 * time is claimed first, so hooks firing at the same moment start only one.
 */
export function maybeSendUsage(root: string): void {
  if (!usageDue()) return;
  saveGlobal({ usage: { ...usageSettings(), lastSent: new Date().toISOString() } });
  try {
    const launch = beesLaunch();
    spawn(launch.command, [...launch.args, "usage-report", root], { detached: true, stdio: "ignore" }).unref();
  } catch {
    // never break a hook
  }
}
