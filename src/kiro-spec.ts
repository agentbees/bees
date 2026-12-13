import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Kiro specs as handoff knowledge. Kiro's spec-driven workflow keeps one folder per feature at
 * `.kiro/specs/<feature>/` with `requirements.md`, `design.md` and `tasks.md` (checkbox tasks).
 * Without AI-DLC, the spec changed most recently is the work item, and its documents travel in the
 * handoff so the next tool starts knowing the requirements, the design and the next task.
 */

export const SPEC_FILES = ["requirements.md", "design.md", "tasks.md"] as const;

export interface SpecTask {
  id: string; // "4" or "4.1": the number Kiro writes, else the line position
  title: string;
  label: string; // the task text exactly as written, e.g. "2.1 Encode the cursor" or "1. Create the table"
  done: boolean;
  inProgress: boolean;
  depth: number;
}

export interface KiroSpec {
  name: string;
  dir: string; // repo-relative, e.g. .kiro/specs/items-api
  phase: "Requirements" | "Design" | "Tasks";
  requirements?: string;
  design?: string;
  tasksText?: string;
  tasks: SpecTask[];
  done: number;
  total: number;
  next?: SpecTask;
}

/** The spec folder changed most recently (BEES_SPEC picks one by name), or null. */
export function findSpec(root: string): { name: string; dir: string } | null {
  const base = join(root, ".kiro", "specs");
  if (!existsSync(base)) return null;
  const forced = process.env.BEES_SPEC;
  let best: { name: string; mtime: number } | null = null;
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const files = SPEC_FILES.map((f) => join(base, entry.name, f)).filter((f) => existsSync(f));
    if (!files.length) continue;
    if (forced && forced === entry.name) return { name: entry.name, dir: join(".kiro", "specs", entry.name) };
    const mtime = Math.max(...files.map((f) => statSync(f).mtimeMs));
    if (!best || mtime > best.mtime) best = { name: entry.name, mtime };
  }
  return best ? { name: best.name, dir: join(".kiro", "specs", best.name) } : null;
}

/** Every spec folder with at least one spec file, by name. */
export function listSpecs(root: string): Array<{ name: string; dir: string }> {
  const base = join(root, ".kiro", "specs");
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && SPEC_FILES.some((f) => existsSync(join(base, e.name, f))))
    .map((e) => ({ name: e.name, dir: join(".kiro", "specs", e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Parse `- [ ] 1. Title`, `- [x] 2.1 Title`, `- [-] 3 Title` lines (nested by indentation). */
export function parseTasks(text: string): SpecTask[] {
  const tasks: SpecTask[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^(\s*)[-*]\s+\[([ xX\-~])\]\s+(.*)$/);
    if (!m) continue;
    const label = m[3]!.trim();
    const numbered = label.match(/^(\d+(?:\.\d+)*)\.?\s+(.*)$/);
    tasks.push({
      id: numbered ? numbered[1]! : String(tasks.length + 1),
      title: numbered ? numbered[2]!.trim() : label,
      label,
      done: m[2]!.toLowerCase() === "x",
      inProgress: m[2] === "-" || m[2] === "~",
      depth: Math.floor(m[1]!.replace(/\t/g, "  ").length / 2),
    });
  }
  return tasks;
}

export function readSpec(root: string, found: { name: string; dir: string }): KiroSpec {
  const read = (f: string) => {
    const path = join(root, found.dir, f);
    return existsSync(path) ? readFileSync(path, "utf8").trim() : undefined;
  };
  const requirements = read("requirements.md");
  const design = read("design.md");
  const tasksText = read("tasks.md");
  const tasks = tasksText ? parseTasks(tasksText) : [];
  const done = tasks.filter((t) => t.done).length;
  const next = tasks.find((t) => t.inProgress) ?? tasks.find((t) => !t.done);
  return {
    name: found.name,
    dir: found.dir,
    phase: tasksText ? "Tasks" : design ? "Design" : "Requirements",
    requirements,
    design,
    tasksText,
    tasks,
    done,
    total: tasks.length,
    next,
  };
}

export function taskLabel(task: SpecTask): string {
  return task.label;
}

/** Headings of a Markdown document, for when the full text does not fit the handoff. */
export function headings(text: string): string[] {
  return text
    .split("\n")
    .filter((l) => /^#{1,3}\s/.test(l))
    .map((l) => l.trim());
}
