import { openStore, toolName } from "./handoff.ts";
import { isSecretFile } from "./mask.ts";
import type { ChangeRecord, Store } from "./store.ts";

/**
 * `bees stats`: how often work actually moves between tools and machines, read from this repo's own change log.
 * Computed on the spot from local files; nothing is counted elsewhere and nothing leaves the machine.
 */

export interface Handoff {
  ts: string;
  from: string;
  to: string;
  machineSwitch: boolean;
}

/** Every point where a session started after a session in another tool or on another machine. Exported for tests. */
export function handoffsIn(records: ChangeRecord[]): Handoff[] {
  const starts = records.filter((r) => r.kind === "session_start").sort((a, b) => a.ts.localeCompare(b.ts));
  const out: Handoff[] = [];
  for (let i = 1; i < starts.length; i++) {
    const prev = starts[i - 1]!;
    const cur = starts[i]!;
    if (prev.session === cur.session) continue;
    const machineSwitch = prev.machine !== cur.machine;
    if (prev.tool !== cur.tool || machineSwitch) out.push({ ts: cur.ts, from: prev.tool, to: cur.tool, machineSwitch });
  }
  return out;
}

function weekOf(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

export function secretFilesSkipped(store: Store): number {
  return store.recordsSince(0).filter((r) => r.kind === "file_edit" && r.summary.split(/[\s,]+/).some((w) => w.includes(".") && isSecretFile(w))).length;
}

export function statsReport(root: string): { text: string; json: Record<string, unknown> } {
  const { store } = openStore(root);
  // Archived records too: a brief moves older records out of the live log.
  const records = [...store.recordsSince(0), ...store.remoteRecords()];
  const handoffs = handoffsIn(records);
  const sessions = new Set(records.filter((r) => r.kind === "session_start").map((r) => `${r.tool}:${r.session}`));
  const tools = [...new Set(records.map((r) => r.tool).filter((t) => t !== "aidlc" && t !== "bees"))];
  const machines = new Set(records.map((r) => r.machine));
  const stops = records.filter((r) => r.kind === "audit" && r.summary.startsWith("Stopped:"));
  const byWeek = new Map<string, number>();
  for (const h of handoffs) byWeek.set(weekOf(h.ts), (byWeek.get(weekOf(h.ts)) ?? 0) + 1);
  const pairs = new Map<string, number>();
  for (const h of handoffs) if (h.from !== h.to) pairs.set(`${h.from} → ${h.to}`, (pairs.get(`${h.from} → ${h.to}`) ?? 0) + 1);
  const weeks = [...byWeek.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const json = {
    sessions: sessions.size,
    tools,
    machines: machines.size,
    handoffs: handoffs.length,
    toolSwitches: handoffs.filter((h) => h.from !== h.to).length,
    machineSwitches: handoffs.filter((h) => h.machineSwitch).length,
    stoppedByErrorOrLimit: stops.length,
    perWeek: Object.fromEntries(weeks),
    pairs: Object.fromEntries([...pairs.entries()].sort((a, b) => b[1] - a[1])),
  };
  const lines = [
    `Work item ${store.intent}: ${sessions.size} sessions in ${tools.map(toolName).join(", ") || "no tools yet"}, on ${machines.size} machine${machines.size === 1 ? "" : "s"}`,
    `handoffs: ${handoffs.length} (tool switches ${json.toolSwitches}, machine switches ${json.machineSwitches})`,
    `turns that ended on a usage limit or error: ${stops.length}`,
    weeks.length ? `per week (Monday): ${weeks.map(([w, n]) => `${w} ${n}`).join(", ")}` : "per week: none yet",
    pairs.size ? `tool pairs: ${[...pairs.entries()].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p.split(" → ").map(toolName).join(" → ")} ${n}`).join(", ")}` : "tool pairs: none yet",
    "Read from this repo's change log on this machine; nothing is sent anywhere.",
  ];
  return { text: lines.join("\n"), json };
}
