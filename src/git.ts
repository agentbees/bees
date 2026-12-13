// Small, fast git lookups that read .git directly (no git process): hooks run on every tool call.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** The .git folder for the repository containing `dir` (following a worktree's "gitdir:" file), or null. */
export function gitDirFor(dir: string): string | null {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const dotGit = join(d, ".git");
    if (existsSync(dotGit)) {
      try {
        if (statSync(dotGit).isDirectory()) return dotGit;
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
        if (m) return isAbsolute(m[1]!.trim()) ? m[1]!.trim() : resolve(d, m[1]!.trim());
      } catch {
        return null;
      }
    }
    if (dirname(d) === d) return null;
  }
}

/** The checked-out branch for the repository containing `dir` ("detached@<sha>" when detached), or undefined. */
export function branchAt(dir: string): string | undefined {
  const gitDir = gitDirFor(dir);
  if (!gitDir) return undefined;
  try {
    const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    if (ref) return ref[1];
    return /^[0-9a-f]{7,}$/.test(head) ? `detached@${head.slice(0, 7)}` : undefined;
  } catch {
    return undefined;
  }
}

/** The branch a change belongs to: the repository holding its first file (in a workspace), else the root's. */
export function branchFor(root: string, file?: string): string | undefined {
  return branchAt(file ? dirname(join(root, file)) : root);
}
