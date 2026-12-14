// The extension API: how add-ons (AgentBees Pro, or your own) plug into the bees core without the core knowing
// what they do. An extension is a plain object; the core calls whatever extensions are loaded at a few points:
// commands, around each hook event, after a tool event (a note for the agent), the session-start handoff, and
// `bees status` / `bees doctor`. Every call is guarded: an extension that throws or hangs never breaks a coding tool.
//
// Loading: a build can register extensions itself (registerExtension, before main). The CLI also loads modules
// listed in BEES_EXTENSIONS (paths separated by the platform's path delimiter) and in
// ~/.config/bees/extensions.json ({"extensions": ["/abs/path/to/module.js"]}); each module's default export is an
// extension or a list of them.

import { existsSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { globalDir } from "./paths.ts";
import { readJson } from "./util.ts";

/** The extension API version. Extensions say which major they were written for; a different major is skipped. */
export const EXTENSION_API = 1;

export interface CommandContext {
  /** The CLI version. */
  version: string;
  /** Resolve the AgentBees root for the current folder (repository or workspace). */
  root(): string;
  /** Print to stdout / stderr. */
  out(text: string): void;
  err(text: string): void;
}

export interface ExtensionCommand {
  /** One or more help lines, shown under Usage (first line starts with the command). */
  help?: string;
  run(args: string[], ctx: CommandContext): Promise<number> | number;
}

export interface HookContext {
  /** claude, codex, gemini, agy, kiro or cursor. */
  tool: string;
  /** The tool's own event name (SessionStart, PostToolUse, sessionStart, …). */
  event: string;
  /** What the event means, across tools. */
  phase: "start" | "prompt" | "change" | "turn-end" | "session-end" | "other";
  root: string;
  /** The coding tool's session id (may be empty). */
  session: string;
  /** The tool id used in records (claude-code, codex, …). */
  toolId: string;
  input: Record<string, unknown>;
}

export interface ToolNoteContext {
  root: string;
  session: string;
  tool: string;
  /** Files the agent just changed, relative to the root. */
  files: string[];
}

export interface BeesExtension {
  /** A short name, shown by `bees doctor`. */
  name: string;
  /** The extension API major version it was written for (EXTENSION_API). */
  api: number;
  version?: string;
  /** New commands: `bees <name> ...`. */
  commands?: Record<string, ExtensionCommand>;
  /** Before the core handles a hook event (for example: download other machines' work at session start). */
  beforeHook?(ctx: HookContext): Promise<void> | void;
  /** After the core handled it and wrote its output (for example: upload changes). */
  afterHook?(ctx: HookContext): Promise<void> | void;
  /** A note for the agent after it changed files, or null. Returned to tools that show hook output to the agent. */
  toolNote?(ctx: ToolNoteContext): string | null;
  /** Extra sections for the session-start handoff (markdown, starting with a "## " heading), or "". */
  handoffSection?(root: string): string;
  /** Extra lines for `bees status`. */
  statusLines?(root: string): string[];
  /** Extra lines for `bees doctor`, each starting with "ok  ", "FAIL" or "info". */
  doctorLines?(root: string): string[];
  /** Help text appended under the core's commands. */
  help?: string;
  /** This build comes with a commercial license for bees (AgentBees Pro does): bees then skips its commercial-use notice. */
  includesCommercialLicense?: boolean;
}

// One registry per process, shared by every copy of this module: a bundler can emit a module more than once (Bun
// does for the Node build), and extensions must be visible to all of them.
const shared = ((globalThis as Record<symbol, unknown>)[Symbol.for("agentbees.extensions")] ??= {
  registry: [] as BeesExtension[],
  skipped: [] as string[],
  problems: [] as string[],
}) as { registry: BeesExtension[]; skipped: string[]; problems: string[] };
const registry = shared.registry;
const skipped = shared.skipped;
const loadProblems = shared.problems;

/** Add an extension. Ones written for another API major are skipped (and named by `bees doctor`). */
export function registerExtension(ext: BeesExtension): void {
  if (!ext || typeof ext.name !== "string") return;
  if (ext.api !== EXTENSION_API) {
    skipped.push(`${ext.name} (written for extension API ${ext.api}, this bees has ${EXTENSION_API})`);
    return;
  }
  if (registry.some((e) => e.name === ext.name)) return;
  registry.push(ext);
}

export function extensions(): readonly BeesExtension[] {
  return registry;
}

export function skippedExtensions(): readonly string[] {
  return skipped;
}

/** For tests. */
export function clearExtensions(): void {
  registry.length = 0;
  skipped.length = 0;
  loadProblems.length = 0;
}

/** Module paths from BEES_EXTENSIONS and ~/.config/bees/extensions.json. */
export function extensionPaths(): string[] {
  const fromEnv = (process.env.BEES_EXTENSIONS ?? "").split(delimiter).map((p) => p.trim()).filter(Boolean);
  const file = readJson<{ extensions?: unknown }>(join(globalDir(), "extensions.json"), {});
  const fromFile = Array.isArray(file.extensions) ? file.extensions.filter((p): p is string => typeof p === "string") : [];
  return [...new Set([...fromEnv, ...fromFile])];
}

/** Load the listed extension modules. Problems are collected, never thrown: the CLI and hooks must keep working. */
export async function loadExtensions(paths = extensionPaths()): Promise<string[]> {
  const problems: string[] = [];
  for (const path of paths) {
    if (!isAbsolute(path) || !existsSync(path)) {
      problems.push(`extension not found: ${path}`);
      continue;
    }
    try {
      const mod = (await import(pathToFileURL(path).href)) as { default?: unknown };
      const found = Array.isArray(mod.default) ? mod.default : [mod.default];
      for (const ext of found) registerExtension(ext as BeesExtension);
    } catch (error) {
      problems.push(`extension failed to load: ${path} (${(error as Error).message})`);
    }
  }
  loadProblems.push(...problems);
  return problems;
}

// ---------- calls from the core, each guarded ----------

function guard<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

async function guardAsync(fn: () => Promise<void> | void, timeoutMs: number): Promise<void> {
  // A plain timer, cleared as soon as the extension finishes. (An unref'd timer can fail to fire on Windows
  // when nothing else is pending, which would leave the hook waiting forever on an extension that hangs.)
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([Promise.resolve().then(fn), new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))]);
  } catch {
    /* an extension never breaks a hook */
  } finally {
    clearTimeout(timer);
  }
}

/** Run every extension's beforeHook at once, waiting at most `timeoutMs` in total. */
export async function runBeforeHook(ctx: HookContext, timeoutMs = 3500): Promise<void> {
  await Promise.all(registry.filter((e) => e.beforeHook).map((e) => guardAsync(() => e.beforeHook!(ctx), timeoutMs)));
}

export async function runAfterHook(ctx: HookContext, timeoutMs = 3500): Promise<void> {
  await Promise.all(registry.filter((e) => e.afterHook).map((e) => guardAsync(() => e.afterHook!(ctx), timeoutMs)));
}

export function toolNotes(ctx: ToolNoteContext): string | null {
  const notes = registry.map((e) => (e.toolNote ? guard(() => e.toolNote!(ctx), null) : null)).filter((n): n is string => !!n);
  return notes.length ? notes.join("\n\n") : null;
}

export function handoffSections(root: string): string {
  return registry.map((e) => (e.handoffSection ? guard(() => e.handoffSection!(root), "") : "")).join("");
}

export function statusLines(root: string): string[] {
  return registry.flatMap((e) => (e.statusLines ? guard(() => e.statusLines!(root), []) : []));
}

export function doctorLines(root: string): string[] {
  const lines = registry.map((e) => `info extension loaded: ${e.name}${e.version ? ` ${e.version}` : ""}`);
  lines.push(...skipped.map((s) => `FAIL extension skipped: ${s}`));
  lines.push(...loadProblems.map((p) => `FAIL ${p}`));
  return [...lines, ...registry.flatMap((e) => (e.doctorLines ? guard(() => e.doctorLines!(root), []) : []))];
}

export function extensionCommand(name: string): ExtensionCommand | undefined {
  for (const e of registry) {
    const command = e.commands?.[name];
    if (command) return command;
  }
  return undefined;
}

export function extensionHelp(): string {
  return registry
    .flatMap((e) => [e.help, ...Object.values(e.commands ?? {}).map((c) => c.help)])
    .filter((h): h is string => !!h)
    .map((h) => (h.endsWith("\n") ? h : `${h}\n`))
    .join("");
}

/** True when a loaded extension says this build includes a commercial license for bees. */
export function commerciallyLicensed(): boolean {
  return shared.registry.some((e) => e.includesCommercialLicense === true);
}
