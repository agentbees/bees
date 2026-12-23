// Prints one version's section of CHANGELOG.md, for the GitHub release notes, so changes are written once (in the
// changelog) and the release says what changed instead of pointing at the file.
//   bun scripts/changelog-section.ts 0.1.13 [CHANGELOG.md]
// Exits 1, printing nothing, when the version has no section, so a release can't go out with empty notes by mistake.
import { readFileSync } from "node:fs";

/** The body under "## <version> (...)" up to the next "## " heading, trimmed; null when there's no such section. */
export function changelogSection(changelog: string, version: string): string | null {
  const lines = changelog.replace(/\r\n/g, "\n").split("\n");
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const heading = new RegExp(`^## \\[?v?${escaped}\\]?(\\s|\\(|$)`);
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return null;
  let end = lines.findIndex((line, i) => i > start && /^## /.test(line));
  if (end < 0) end = lines.length;
  const body = lines.slice(start + 1, end).join("\n").trim();
  return body || null;
}

if (import.meta.main) {
  const [version, file = "CHANGELOG.md"] = process.argv.slice(2);
  if (!version) {
    process.stderr.write("Usage: bun scripts/changelog-section.ts <version> [CHANGELOG.md]\n");
    process.exit(2);
  }
  const section = changelogSection(readFileSync(file, "utf8"), version.replace(/^v/, ""));
  if (!section) {
    process.stderr.write(`No "## ${version}" section in ${file}.\n`);
    process.exit(1);
  }
  process.stdout.write(`${section}\n`);
}
