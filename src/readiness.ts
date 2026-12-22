import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { toolName } from "./handoff.ts";
import { codexHome, findOnPath } from "./init.ts";
import { readHooksSeen } from "./live.ts";
import { openCommand } from "./open.ts";
import type { Target } from "./switch.ts";

/**
 * Is a coding tool ready to open in this repo without stopping at a prompt? Installed, this folder trusted, signed
 * in, and its AgentBees hooks seen working here. Read-only: bees reads each tool's own files and never writes them;
 * the person trusts folders and signs in themselves (AgentBees Pro auto mode).
 * `null` means bees can't tell for that tool, which doesn't count against it.
 */
export interface Readiness {
  tool: Target;
  installed: boolean;
  trusted: boolean | null;
  signedIn: boolean | null;
  hooksSeen: boolean;
  ready: boolean;
  /** What to do, one line each: "trust this folder in Codex", … */
  problems: string[];
}

/** hooks-seen.json keys (the first argument of `bees hook <tool>`). */
const HOOK_KEY: Record<Target, string> = { "claude-code": "claude", codex: "codex", cursor: "cursor", antigravity: "agy", kiro: "kiro", "gemini-cli": "gemini" };

/**
 * One spelling for a path, so a tool's saved keys compare with this repo's path on every OS: forward slashes, no
 * trailing slash, and on Windows any letter case ("C:\\Work\\api" and "c:/work/api" are the same folder).
 */
export function samePath(path: string, platform = process.platform): string {
  const slashes = path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return platform === "win32" ? slashes.toLowerCase() : slashes;
}

/** The folder and every folder above it, as samePath spellings: a tool that trusted a parent trusts its subfolders. */
export function withParents(root: string, platform = process.platform): string[] {
  const out: string[] = [];
  const absolute = isAbsolute(root) || root.startsWith("/") || /^[a-z]:[\\/]/i.test(root);
  let dir = samePath(absolute ? root : resolve(root), platform);
  for (;;) {
    out.push(dir);
    const cut = dir.lastIndexOf("/");
    if (cut < 0 || dir === "/" || /^[a-z]:$/i.test(dir)) return out;
    dir = cut === 0 ? "/" : dir.slice(0, cut);
  }
}

function readText(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

/** Claude Code keeps per-project state, including folder trust, in ~/.claude.json (or $CLAUDE_CONFIG_DIR/.claude.json). */
function claudeState(): Record<string, unknown> | null {
  const path = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, ".claude.json") : join(homedir(), ".claude.json");
  const text = readText(path);
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function claudeTrusted(root: string, state = claudeState()): boolean | null {
  if (!state) return null;
  const trusted = new Set(
    Object.entries((state.projects ?? {}) as Record<string, { hasTrustDialogAccepted?: unknown }>)
      .filter(([, project]) => project?.hasTrustDialogAccepted === true)
      .map(([path]) => samePath(path)),
  );
  return withParents(root).some((dir) => trusted.has(dir));
}

export function claudeSignedIn(state = claudeState()): boolean | null {
  if (process.env.ANTHROPIC_API_KEY) return true;
  if (!state) return null;
  return typeof state.oauthAccount === "object" && state.oauthAccount !== null;
}

/** Codex: [projects."<path>"] tables with trust_level = "trusted" in config.toml. */
export function codexTrusted(root: string, configToml = readText(join(codexHome(), "config.toml"))): boolean | null {
  if (configToml === null) return false;
  const trusted = new Set<string>();
  let current: string | null = null;
  for (const raw of configToml.split("\n")) {
    const line = raw.trim();
    const table = /^\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\]$/.exec(line);
    if (table) {
      current = (table[1] ?? table[2] ?? "").replace(/\\(.)/g, "$1");
      continue;
    }
    if (line.startsWith("[")) current = null;
    else if (current && /^trust_level\s*=\s*["']trusted["']/.test(line)) trusted.add(samePath(current));
  }
  return withParents(root).some((dir) => trusted.has(dir));
}

export function codexSignedIn(): boolean {
  return !!process.env.OPENAI_API_KEY || existsSync(join(codexHome(), "auth.json"));
}

export function installed(tool: Target): boolean {
  const command = openCommand(tool, "");
  if (!command) return false;
  return !!findOnPath(command.cmd) || (tool === "cursor" && !!findOnPath("agent"));
}

export function readiness(root: string, tool: Target): Readiness {
  const name = toolName(tool);
  const isInstalled = installed(tool);
  let trusted: boolean | null = null;
  let signedIn: boolean | null = null;
  if (tool === "claude-code") {
    const state = claudeState();
    trusted = claudeTrusted(root, state);
    signedIn = claudeSignedIn(state);
  } else if (tool === "codex") {
    trusted = codexTrusted(root);
    signedIn = codexSignedIn();
  }
  const hooksSeen = Object.keys(readHooksSeen(root)[HOOK_KEY[tool]] ?? {}).length > 0;
  const problems: string[] = [];
  if (!isInstalled) problems.push(`install ${name}`);
  if (trusted === false) problems.push(`trust this folder in ${name}`);
  if (signedIn === false) problems.push(`sign in to ${name}`);
  if (!hooksSeen) problems.push(`start one ${name} session here so bees sees its hooks work (and approve them if ${name} asks)`);
  return { tool, installed: isInstalled, trusted, signedIn, hooksSeen, ready: problems.length === 0, problems };
}

/** One line per tool for the readiness table. */
export function readinessLine(r: Readiness): string {
  const mark = (v: boolean | null, yes: string, no: string, unknown: string) => (v === null ? `? ${unknown}` : v ? `✓ ${yes}` : `✗ ${no}`);
  return [
    toolName(r.tool).padEnd(12),
    mark(r.installed, "installed", "not installed", ""),
    mark(r.trusted, "folder trusted", "folder not trusted", "folder trust unknown"),
    mark(r.signedIn, "signed in", "not signed in", "sign-in unknown"),
    mark(r.hooksSeen, "hooks working", "hooks never seen here", ""),
  ].join("   ");
}
