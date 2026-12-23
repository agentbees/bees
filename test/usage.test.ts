// Opt-in anonymous usage counts: off unless the person says yes, at most one report a week, never anything that
// identifies the person, the code or the repo, and always off in CI or with BEES_TELEMETRY=off.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { globalSettingsPath } from "../src/global.ts";
import { DEFAULT_CONFIG } from "../src/handoff.ts";
import { noteHookSeen } from "../src/live.ts";
import { sendUsage, setUsage, USAGE_INTERVAL_MS, usageAnswered, usageDue, usageOn, usageReport, usageSettings } from "../src/usage.ts";
import { makeRepo } from "./helpers.ts";

const CI_VARS = ["CI", "GITHUB_ACTIONS", "BUILDKITE", "GITLAB_CI", "BEES_TELEMETRY"] as const;
const saved: Record<string, string | undefined> = {};
let server: ReturnType<typeof Bun.serve>;
const received: unknown[] = [];

beforeAll(() => {
  for (const name of CI_VARS) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      received.push(await req.json());
      return new Response("{}", { status: 202 });
    },
  });
  process.env.BEES_USAGE_URL = `http://127.0.0.1:${server.port}/v1/usage`;
});
afterAll(() => {
  server.stop(true);
  delete process.env.BEES_USAGE_URL;
  for (const name of CI_VARS) if (saved[name] !== undefined) process.env[name] = saved[name];
});
beforeEach(() => {
  rmSync(globalSettingsPath(), { force: true });
  received.length = 0;
});

function beesRepo(): string {
  const root = makeRepo({});
  mkdirSync(join(root, ".bees"), { recursive: true });
  writeFileSync(join(root, ".bees", "config.json"), JSON.stringify(DEFAULT_CONFIG));
  return root;
}

describe("usage counts", () => {
  test("off and unasked by default: nothing is sent", async () => {
    expect(usageOn()).toBe(false);
    expect(usageAnswered()).toBe(false);
    expect(usageDue()).toBe(false);
    expect(await sendUsage("0.1.14")).toBe(false);
    expect(received).toHaveLength(0);
  });

  test("a no is remembered and still sends nothing", async () => {
    setUsage(false);
    expect(usageAnswered()).toBe(true);
    expect(usageSettings().installId).toBeUndefined();
    expect(await sendUsage("0.1.14")).toBe(false);
    expect(received).toHaveLength(0);
  });

  test("a yes sends one report: a random ID, version, OS and tools, and nothing about the repo or person", async () => {
    const root = beesRepo();
    noteHookSeen(root, "claude", "SessionStart");
    noteHookSeen(root, "codex", "Stop");
    setUsage(true);
    const id = usageSettings().installId!;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(usageDue()).toBe(true);
    expect(await sendUsage("0.1.14", root)).toBe(true);
    expect(received).toHaveLength(1);
    const report = received[0] as Record<string, unknown>;
    expect(Object.keys(report).sort()).toEqual(["arch", "installId", "os", "tools", "version"]);
    expect(report).toMatchObject({ installId: id, version: "0.1.14", tools: ["claude", "codex"] });
    expect(JSON.stringify(report)).not.toContain(root);
    // Then not again for a week.
    expect(usageDue()).toBe(false);
    expect(usageDue(Date.now() + USAGE_INTERVAL_MS + 1000)).toBe(true);
    expect(usageReport("x").installId).toBe(id); // the same ID next time
  });

  test("CI and BEES_TELEMETRY=off turn it off whatever the setting", () => {
    setUsage(true);
    expect(usageOn({})).toBe(true);
    expect(usageOn({ CI: "true" })).toBe(false);
    expect(usageOn({ GITHUB_ACTIONS: "true" })).toBe(false);
    expect(usageOn({ BEES_TELEMETRY: "off" })).toBe(false);
    expect(usageOn({ BEES_TELEMETRY: "0" })).toBe(false);
  });

  test("bees config telemetry on|off works without a repo, and bees config shows it", () => {
    const bees = (cwd: string, ...args: string[]) =>
      spawnSync(process.execPath, [join(import.meta.dir, "..", "src", "bees.ts"), ...args], { cwd, env: { ...process.env, BEES_ROOT: cwd }, encoding: "utf8" });
    const root = beesRepo();
    expect(bees(root, "config", "telemetry").stdout).toContain("telemetry       off");
    expect(bees(root, "config", "telemetry", "on").status).toBe(0);
    expect(usageSettings().enabled).toBe(true);
    expect(bees(root, "config").stdout).toContain("telemetry       on (this user, all repos)");
    expect(bees(root, "config", "telemetry", "off").stdout).toContain("Usage counts are off");
    expect(usageOn()).toBe(false);
  });
});
