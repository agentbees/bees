import { afterEach, describe, expect, test } from "bun:test";
import { beesLaunch } from "../src/init.ts";

const saved = process.env.BEES_LAUNCHER;
afterEach(() => {
  if (saved === undefined) delete process.env.BEES_LAUNCHER;
  else process.env.BEES_LAUNCHER = saved;
});

describe("the command hooks run", () => {
  test("under Bun or Node, hooks run the runtime with the real script", () => {
    delete process.env.BEES_LAUNCHER;
    const launch = beesLaunch();
    expect(launch.command).toBe(process.execPath);
    expect(launch.args).toHaveLength(1);
  });

  test("a wrapper such as the pip package's `bees` command names itself, and hooks call it", () => {
    process.env.BEES_LAUNCHER = "/home/pat/.local/bin/bees";
    expect(beesLaunch()).toEqual({ command: "/home/pat/.local/bin/bees", args: [], shell: "/home/pat/.local/bin/bees" });
    process.env.BEES_LAUNCHER = "/Users/Pat Lee/venv/bin/bees";
    expect(beesLaunch().shell).toBe('"/Users/Pat Lee/venv/bin/bees"');
  });

  test("a relative BEES_LAUNCHER is ignored (hooks run from other folders)", () => {
    process.env.BEES_LAUNCHER = "bees";
    expect(beesLaunch().command).toBe(process.execPath);
  });
});

describe("Scoop installs", () => {
  test("hooks call Scoop's current link, not the versioned folder that scoop update deletes", async () => {
    const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { stableBinaryPath } = await import("../src/init.ts");
    const scoop = join(mkdtempSync(join(tmpdir(), "bees-scoop-")), "scoop", "apps", "bees");
    for (const dir of ["0.1.8", "current"]) {
      mkdirSync(join(scoop, dir), { recursive: true });
      writeFileSync(join(scoop, dir, "bees.exe"), "");
    }
    expect(stableBinaryPath(join(scoop, "0.1.8", "bees.exe"))).toBe(join(scoop, "current", "bees.exe"));
    expect(stableBinaryPath(join(scoop, "current", "bees.exe"))).toBe(join(scoop, "current", "bees.exe"));
    expect(stableBinaryPath("/usr/local/bin/bees")).toBe("/usr/local/bin/bees");
    expect(stableBinaryPath(join(scoop, "..", "other", "1.0", "x.exe"))).toBe(join(scoop, "..", "other", "1.0", "x.exe")); // no current link: unchanged
  });
});
