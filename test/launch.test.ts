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
