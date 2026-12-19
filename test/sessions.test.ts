import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { sessionStart } from "../src/hooks.ts";
import { startSession, toolProcess, type ProcessInfo } from "../src/sessions.ts";
import { Store } from "../src/store.ts";
import { INTENT, makeRepo } from "./helpers.ts";

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

/** Start a session the way the Codex hook does, with its tool process given. */
function start(root: string, session: string, pid: number | null, alive: number[]): string {
  startSession(root, "codex", session, "Codex", { pid, alive: (p) => alive.includes(p) });
  return sessionStart(root, "codex", session, "startup", { record: true });
}

/** Sessions closed in the log, including records a rebuilt brief moved to the archive. */
function ended(root: string): string[] {
  const store = new Store(root, INTENT);
  const archived = existsSync(store.archiveDir)
    ? readdirSync(store.archiveDir)
        .filter((f) => f.startsWith("events-"))
        .flatMap((f) => readFileSync(join(store.archiveDir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)))
    : [];
  return [...archived, ...store.records()].filter((r) => r.kind === "session_end").map((r) => r.session);
}

describe("sessions of tools without a session-end hook", () => {
  test("two Codex terminals on one repo: the second does not close the first", () => {
    const root = beesRepo();
    start(root, "x1", 100, [100, 200]);
    const out = start(root, "x2", 200, [100, 200]);
    expect(ended(root)).toEqual([]);
    expect(out).toContain("still open in Codex");
  });

  test("a session whose terminal has exited is closed when the next one starts", () => {
    const root = beesRepo();
    start(root, "x1", 100, [100]);
    const out = start(root, "x2", 200, [200]);
    expect(ended(root)).toEqual(["x1"]);
    expect(new Store(root, INTENT).lock()?.session).toBe("x2");
    expect(out).not.toContain("still open");
  });

  test("a new conversation in the same Codex process closes the old one", () => {
    const root = beesRepo();
    start(root, "x1", 100, [100]);
    start(root, "x2", 100, [100]);
    expect(ended(root)).toEqual(["x1"]);
  });

  test("an open session is closed later, once its terminal has exited", () => {
    const root = beesRepo();
    start(root, "x1", 100, [100, 200]);
    start(root, "x2", 200, [100, 200]);
    start(root, "x3", 300, [200, 300]);
    expect(ended(root)).toEqual(["x1"]);
  });

  test("where the tool process can't be found, the previous session is closed as before", () => {
    const root = beesRepo();
    start(root, "x1", null, []);
    start(root, "x2", null, []);
    expect(ended(root)).toEqual(["x1"]);
  });

  test("toolProcess walks up to the coding tool's own process", () => {
    const tree: Record<number, { ppid: number; name: string }> = {
      50: { ppid: 40, name: "sh" },
      40: { ppid: 30, name: "codex" },
      30: { ppid: 1, name: "zsh" },
    };
    const info: ProcessInfo = (pid) => tree[pid];
    expect(toolProcess("codex", info, 50)).toBe(40);
    expect(toolProcess("kiro", info, 50)).toBeUndefined();
    expect(toolProcess("claude", info, 50)).toBeUndefined();
  });
});
