// Every change record carries the git branch it was made on (AgentBees Pro's overlap warnings compare it).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../src/handoff.ts";
import { branchAt } from "../src/git.ts";

let repo = "";
const saved = { ...process.env };

function git(args: string[], cwd = repo) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "bees-branch-")));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  process.env.BEES_ROOT = repo;
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

describe("the branch on every change", () => {
  test("records carry the checked-out branch", () => {
    git(["checkout", "-q", "-b", "feat/search"]);
    expect(branchAt(repo)).toBe("feat/search");
    const { store } = openStore(repo);
    const record = store.append({ tool: "claude-code", session: "s", agent: "main", kind: "file_edit", summary: "edit", files: [{ path: "src/a.ts" }] });
    expect(record.branch).toBe("feat/search");
  });

  test("in a workspace, a change takes the branch of the repository holding its file", () => {
    const ws = realpathSync(mkdtempSync(join(tmpdir(), "bees-ws-")));
    mkdirSync(join(ws, ".bees"), { recursive: true });
    writeFileSync(join(ws, ".bees", "config.json"), JSON.stringify({ workspace: true }));
    execFileSync("git", ["init", "-q", "-b", "feat/api-thing"], { cwd: (mkdirSync(join(ws, "api"), { recursive: true }), join(ws, "api")) });
    const { store } = openStore(ws);
    const record = store.append({ tool: "codex", session: "s", agent: "main", kind: "file_edit", summary: "edit", files: [{ path: "api/src/routes.ts" }] });
    expect(record.branch).toBe("feat/api-thing");
  });
});

describe("paths named through a symlink", () => {
  test("a file under a linked folder is still recorded relative to the repo", async () => {
    const { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { relPath } = await import("../src/hooks.ts");
    const base = realpathSync(mkdtempSync(join(tmpdir(), "bees-link-")));
    const real = join(base, "real-repo");
    mkdirSync(join(real, "src"), { recursive: true });
    writeFileSync(join(real, "src", "items.ts"), "x");
    symlinkSync(real, join(base, "linked"));
    expect(relPath(real, join(base, "linked", "src", "items.ts"))).toBe("src/items.ts");
    expect(relPath(join(base, "linked"), join(real, "src", "items.ts"))).toBe("src/items.ts");
    expect(relPath(real, join(base, "linked", "src", "deleted.ts"))).toBe("src/deleted.ts");
    expect(relPath(real, "/somewhere/else.ts")).toBe("/somewhere/else.ts");
  });
});
