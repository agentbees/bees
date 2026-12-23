// Settings that apply to every repository for this user (~/.config/bees/settings.json), and the one check every
// hook makes before doing anything: is AgentBees on here?

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { enableRepo, installKiroHooks, KIRO_TRIGGERS, kiroHooksInstalled, launchFor } from "./init.ts";
import { readJson, writeJsonAtomic } from "./util.ts";
import { globalDir } from "./paths.ts";
import type { UsageSettings } from "./usage.ts";

export interface GlobalSettings {
  /** Turn AgentBees on automatically in any git repository the first time a coding tool runs there. */
  autoEnable?: boolean;
  /** Repositories auto-enable leaves alone (absolute paths). */
  autoEnableIgnore?: string[];
  /** Opt-in anonymous usage counts (usage.ts): off unless the person said yes. */
  usage?: UsageSettings;
  /** When `bees init` offered the optional free account, so it's offered only once. */
  accountOffered?: string;
}

export { globalDir };

export function globalSettingsPath(): string {
  return join(globalDir(), "settings.json");
}

export function loadGlobal(): GlobalSettings {
  return readJson<GlobalSettings>(globalSettingsPath(), {});
}

export function saveGlobal(patch: GlobalSettings): GlobalSettings {
  const next = { ...loadGlobal(), ...patch };
  writeJsonAtomic(globalSettingsPath(), next);
  return next;
}

/** Leave this repository out of auto-enable from now on. */
export function ignoreForAutoEnable(root: string): GlobalSettings {
  const settings = loadGlobal();
  const path = resolve(root);
  const ignore = new Set(settings.autoEnableIgnore ?? []);
  ignore.add(path);
  return saveGlobal({ autoEnableIgnore: [...ignore].sort() });
}

/**
 * True when AgentBees is on in this repository (or the workspace around it, which repoRoot already resolved to).
 * With auto-enable, a git repository that isn't on yet is turned on here, the first time a tool runs in it:
 * only real repositories (a .git folder or file), never the home folder, never one on the ignore list.
 */
export function beesOn(root: string): boolean {
  if (existsSync(join(root, ".bees", "config.json"))) return true;
  const settings = loadGlobal();
  if (!settings.autoEnable) return false;
  const path = resolve(root);
  if (path === resolve(homedir()) || !existsSync(join(path, ".git"))) return false;
  if ((settings.autoEnableIgnore ?? []).some((ignored) => resolve(ignored) === path)) return false;
  enableRepo(path);
  // Kiro reads hooks only from each project, so a repo that uses Kiro needs its own hook file.
  if (existsSync(join(path, ".kiro")) && kiroHooksInstalled(path).length < KIRO_TRIGGERS.length) installKiroHooks(path, launchFor());
  return true;
}
