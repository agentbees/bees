import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { mask } from "../src/mask.ts";
import { briefSections, Store } from "../src/store.ts";
import { makeRepo } from "./helpers.ts";

// Fake keys, assembled at run time so secret scanners do not flag the source.
const FAKE_AWS = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");

const rec = (summary: string) => ({ tool: "claude-code", session: "s1", agent: "main", kind: "command" as const, summary });

describe("mask", () => {
  test("hides common secret shapes", () => {
    const out = mask(
      `export AWS=${FAKE_AWS} token=abc123secret Authorization: Bearer eyJhbGciOiJIUzI1 https://bob:hunter22@git.example.com sk-ant-0123456789abcdefXYZ`,
    );
    expect(out).not.toContain(FAKE_AWS);
    expect(out).not.toContain("abc123secret");
    expect(out).not.toContain("eyJhbGciOiJIUzI1");
    expect(out).not.toContain("hunter22");
    expect(out).not.toContain("0123456789abcdef");
    expect(out).toContain("token=****");
  });

  test("leaves ordinary text alone", () => {
    expect(mask("bun test --watch src/items")).toBe("bun test --watch src/items");
  });
});

describe("change log", () => {
  test("appends with rising seq and an intact hash chain", () => {
    const store = new Store(makeRepo(), "i1");
    const a = store.append(rec("one"));
    const b = store.append(rec("two"));
    expect([a.seq, b.seq]).toEqual([1, 2]);
    expect(a.prev).toBe("");
    expect(b.prev).not.toBe("");
    expect(store.verify()).toMatchObject({ ok: true, count: 2 });
  });

  test("detects an edited record", () => {
    const store = new Store(makeRepo(), "i1");
    store.append(rec("one"));
    store.append(rec("two"));
    store.append(rec("three"));
    const text = readFileSync(store.eventsPath, "utf8").replace('"two"', '"TWO"');
    writeFileSync(store.eventsPath, text);
    const result = store.verify();
    expect(result.ok).toBe(false);
    expect(result.problems.join(" ")).toContain("chain broken at seq 3");
  });

  test("recovers the head when head.json is lost", () => {
    const store = new Store(makeRepo(), "i1");
    store.append(rec("one"));
    writeFileSync(store.headPath, "not json");
    expect(store.append(rec("two")).seq).toBe(2);
    expect(store.verify().ok).toBe(true);
  });
});

describe("brief", () => {
  test("covers every record so far and rotates them to the archive", () => {
    const store = new Store(makeRepo(), "i1");
    for (let i = 0; i < 4; i++) store.append(rec(`change ${i}`));
    const brief = store.saveBrief(
      { where: "Unit 2 code plan approved", decisions: "- Use DynamoDB", next: "Write handlers" },
      { tool: "kiro", session: "s1", source: "agent" },
    );
    expect(brief.meta.covers_seq).toBe(4);
    expect(store.records()).toHaveLength(0);
    store.append(rec("after brief"));
    expect(store.records(brief.meta.covers_seq).map((r) => r.summary)).toEqual(["after brief"]);
    expect(store.verify()).toMatchObject({ ok: true, count: 5 });
  });

  test("round-trips sections and keeps only the last two archived briefs", () => {
    const store = new Store(makeRepo(), "i1");
    for (let i = 1; i <= 4; i++) {
      store.append(rec(`c${i}`));
      store.saveBrief({ where: `w${i}`, next: `n${i}` }, { tool: "claude-code", session: "s", source: "agent" });
    }
    const brief = store.brief()!;
    expect(brief.meta.covers_seq).toBe(4);
    expect(brief.meta.written_by_tool).toBe("claude-code");
    expect(briefSections(brief.body)).toEqual({ where: "w4", next: "n4" });
    const archived = require("node:fs").readdirSync(store.archiveDir).filter((f: string) => f.startsWith("brief-"));
    expect(archived).toHaveLength(2);
  });
});

describe("lock", () => {
  test("is live until stale and only released by its owner", () => {
    const store = new Store(makeRepo(), "i1");
    const lock = store.takeLock("kiro", "s-kiro");
    expect(store.isLive(lock)).toBe(true);
    expect(store.isLive(lock, Date.now() + 11 * 60 * 1000)).toBe(false);
    store.releaseLock("someone-else");
    expect(store.lock()?.session).toBe("s-kiro");
    store.releaseLock("s-kiro");
    expect(store.lock()).toBeNull();
  });
});
