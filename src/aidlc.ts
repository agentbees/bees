import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { slug } from "./util.ts";

/**
 * Where AgentBees keeps this work: BEES_ROOT if set; otherwise the project (Claude Code's or Gemini's project
 * dir, else the git top level of the hook's cwd, else that folder), or the workspace around it when the project
 * has no .bees of its own and a parent folder was set up with `bees init --workspace`.
 */
export function repoRoot(hint?: string): string {
  if (process.env.BEES_ROOT) return process.env.BEES_ROOT;
  const project = projectRoot(hint);
  return workspaceFor(project) ?? project;
}

/** The project itself: the tool's project dir, the git top level, or the folder. */
export function projectRoot(hint?: string): string {
  const explicit = process.env.CLAUDE_PROJECT_DIR || process.env.GEMINI_PROJECT_DIR;
  if (explicit) return explicit;
  const start = hint || process.cwd();
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: start,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return resolve(top); // on Windows git answers C:/Users/...: make it a normal C:\Users\... path
  } catch {
    return start;
  }
}

/**
 * The nearest parent folder set up as a workspace (.bees/config.json with "workspace": true), for a project
 * that has no .bees of its own: then every repository inside it shares one handoff. Null otherwise.
 */
export function workspaceFor(project: string): string | null {
  if (existsSync(join(project, ".bees", "config.json"))) return null;
  for (let dir = dirname(project); ; dir = dirname(dir)) {
    const config = join(dir, ".bees", "config.json");
    if (existsSync(config)) {
      try {
        if ((JSON.parse(readFileSync(config, "utf8")) as { workspace?: unknown }).workspace === true) return dir;
      } catch {
        /* unreadable config: not a workspace */
      }
    }
    if (dirname(dir) === dir) return null;
  }
}

export interface Intent {
  id: string;
  statePath: string | null;
}

/**
 * The active AI-DLC intent: BEES_INTENT if set, otherwise the intent whose
 * aidlc-state.md changed most recently under aidlc/spaces/<space>/intents/.
 * Without AI-DLC, everything goes under the "default" intent.
 */
export function findIntent(root: string): Intent {
  const forced = process.env.BEES_INTENT;
  const spaces = join(root, "aidlc", "spaces");
  let best: { id: string; statePath: string; mtime: number } | null = null;
  if (existsSync(spaces)) {
    for (const space of safeList(spaces)) {
      const intents = join(spaces, space, "intents");
      for (const id of safeList(intents)) {
        const statePath = join(intents, id, "aidlc-state.md");
        if (!existsSync(statePath)) continue;
        if (forced && forced === id) return { id, statePath };
        const mtime = statSync(statePath).mtimeMs;
        if (!best || mtime > best.mtime) best = { id, statePath, mtime };
      }
    }
  }
  if (forced) return { id: forced, statePath: null };
  return best ? { id: best.id, statePath: best.statePath } : { id: "default", statePath: null };
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

export interface AidlcState {
  phase?: string;
  stage?: string;
  stageSlug?: string;
  scope?: string;
  next?: string;
  status?: string;
  reviewPending: boolean;
  /** aidlc-state.md, when AI-DLC runs here: its stage checklist and step plans travel in the handoff. */
  statePath?: string;
  /** Set when the work item is a Kiro spec (no AI-DLC): its documents travel in the handoff. */
  spec?: import("./kiro-spec.ts").KiroSpec;
}

/** Best-effort read of the fields AgentBees needs from aidlc-state.md. Never throws. */
export function readState(statePath: string | null): AidlcState {
  if (!statePath) return { reviewPending: false };
  let text = "";
  try {
    text = readFileSync(statePath, "utf8");
  } catch {
    return { reviewPending: false };
  }
  const field = (...names: string[]): string | undefined => {
    for (const name of names) {
      const match = text.match(new RegExp(`\\*\\*${name}\\*\\*\\s*:\\s*(.+)`, "i"));
      if (match?.[1]) return match[1].trim();
    }
    return undefined;
  };
  // Newer AI-DLC versions name the stage in progress only in the execution plan summary ("In Progress").
  const stage = field("Current Stage", "Current stage", "In Progress Stage", "In Progress");
  const status = field("Status");
  return {
    phase: field("Lifecycle Phase", "Current Phase"),
    stage,
    stageSlug: stage ? slug(stage) : undefined,
    scope: field("Scope", "Workflow Profile"),
    next: field("Next Action", "Next Stage", "Next action"),
    status,
    reviewPending: !!status && /review/i.test(status) && /pending|awaiting|waiting|in progress/i.test(status),
    statePath,
  };
}

/** Which AI-DLC harnesses look installed in the repo, by their engine directories. */
export function installedHarnesses(root: string): string[] {
  const found: string[] = [];
  if (existsSync(join(root, ".claude"))) found.push("claude-code");
  if (existsSync(join(root, ".codex"))) found.push("codex");
  if (existsSync(join(root, ".kiro"))) found.push("kiro");
  if (existsSync(join(root, ".cursor"))) found.push("cursor");
  if (existsSync(join(root, ".gemini"))) found.push("gemini-cli");
  return found;
}
