import { execFileSync } from "node:child_process";
import { basename, join } from "node:path";
import { openStore, rebuildBrief } from "./handoff.ts";
import { base } from "./hooks.ts";
import { machineId, now, readJson, writeJsonAtomic } from "./util.ts";

/**
 * Codex, Kiro and Antigravity send no hook when a session ends, so bees closes a session in the log when the next
 * one starts. With two terminals open on one repo that closed a session that was still running. So each session
 * notes the tool process it runs in (found by walking up the hook's parent processes), and a new session closes an
 * older one only when that process has exited, or when it is the same process (it moved on to a new conversation).
 * Where the process can't be found (Windows, or a process name bees doesn't know), the older session is closed as
 * before. Kept in .bees/open-sessions.json, which is local and not committed.
 */
type OpenSessions = Record<string, { tool: string; session: string; pid?: number; since: string }>;

const PROCESS_NAMES: Record<string, RegExp> = {
  codex: /^codex/i,
  kiro: /^kiro/i,
  antigravity: /^(agy|antigravity)/i,
};

function openSessionsPath(root: string): string {
  return join(root, ".bees", "open-sessions.json");
}

const key = (tool: string, session: string) => `${tool}\n${session}`;

/** Parent of a process and its name, or undefined. Tests replace this. */
export type ProcessInfo = (pid: number) => { ppid: number; name: string } | undefined;

export const psInfo: ProcessInfo = (pid) => {
  if (process.platform === "win32") return undefined;
  try {
    const line = execFileSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    const match = /^(\d+)\s+(.+)$/.exec(line);
    return match ? { ppid: Number(match[1]), name: basename(match[2]!.trim()) } : undefined;
  } catch {
    return undefined;
  }
};

/** The coding tool's own process: the nearest ancestor of this hook whose name matches the tool. */
export function toolProcess(tool: string, info: ProcessInfo = psInfo, start = process.ppid): number | undefined {
  const name = PROCESS_NAMES[tool];
  if (!name) return undefined;
  let pid = start;
  for (let depth = 0; depth < 8 && pid > 1; depth++) {
    const found = info(pid);
    if (!found) return undefined;
    if (name.test(found.name)) return pid;
    pid = found.ppid;
  }
  return undefined;
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface SessionOptions {
  /** The new session's tool process; found with ps when left out. */
  pid?: number | null;
  alive?: (pid: number) => boolean;
}

/**
 * A session of a tool without a session-end hook has started: close the tool's earlier sessions on this machine
 * that have finished, and note this one. `label` names the tool in the log ("Codex").
 */
export function startSession(root: string, tool: string, session: string, label: string, options: SessionOptions = {}): void {
  const pid = options.pid === undefined ? toolProcess(tool) : (options.pid ?? undefined);
  const alive = options.alive ?? processAlive;
  const path = openSessionsPath(root);
  const open = readJson<OpenSessions>(path, {});
  const { store, state } = openStore(root);
  const lock = store.lock();
  const finished = (entry: { pid?: number } | undefined) => !entry?.pid || !pid || entry.pid === pid || !alive(entry.pid);

  const toClose = new Set<string>();
  for (const entry of Object.values(open)) {
    if (entry.tool === tool && entry.session !== session && finished(entry)) toClose.add(entry.session);
  }
  // The lock holder from before bees noted processes (or from a session it lost track of).
  if (lock && lock.tool === tool && lock.session !== session && lock.machine === machineId() && finished(open[key(tool, lock.session)])) {
    toClose.add(lock.session);
  }
  for (const old of toClose) {
    store.append(base(tool, old, "session_end", `${label} session ended (seen when the next one started)`, state.stageSlug));
    store.releaseLock(old);
    delete open[key(tool, old)];
  }
  if (toClose.size && !store.brief()) rebuildBrief(store, state, { tool, session: [...toClose].at(-1)! });
  open[key(tool, session)] = { tool, session, ...(pid ? { pid } : {}), since: open[key(tool, session)]?.since ?? now() };
  try {
    writeJsonAtomic(path, open);
  } catch {
    // the log is what matters; a lost note only means a session is closed later
  }
}
