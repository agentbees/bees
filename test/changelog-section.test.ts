// The release notes come from CHANGELOG.md: the right version's section, nothing from the next one, and no notes
// at all (a failed release step) when the version has no section.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { changelogSection } from "../scripts/changelog-section.ts";

const sample = `# Changelog

## Unreleased

- Not out yet.

## 0.1.13 (2026-12-22)

- **Brief fix.** Line one
  continues here.

## 0.1.12 (2026-12-22)

- Older change.
`;

describe("changelog section for release notes", () => {
  test("takes the version's section and stops at the next heading", () => {
    expect(changelogSection(sample, "0.1.13")).toBe("- **Brief fix.** Line one\n  continues here.");
    expect(changelogSection(sample, "0.1.12")).toBe("- Older change.");
  });
  test("doesn't mistake a longer version for a shorter one", () => {
    expect(changelogSection("## 0.1.130 (x)\n\n- no\n", "0.1.13")).toBeNull();
  });
  test("missing or empty sections give null, so the release step fails instead of publishing empty notes", () => {
    expect(changelogSection(sample, "9.9.9")).toBeNull();
    expect(changelogSection("## 1.0.0 (x)\n\n## 0.9.0\n- y\n", "1.0.0")).toBeNull();
  });
  test("the real changelog has a section for the current package version", () => {
    const version = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")).version;
    expect(changelogSection(readFileSync(join(import.meta.dir, "..", "CHANGELOG.md"), "utf8"), version)).toBeTruthy();
  });
});
