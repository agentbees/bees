#!/usr/bin/env bun
/**
 * Standalone `bees` binaries: no Node or Bun needed on the machine. Bun compiles the CLI with its runtime into
 * one executable per platform, cross-compiling from any machine.
 *
 *   bun scripts/build-binaries.ts            all platforms, into dist/bin/
 *   bun scripts/build-binaries.ts darwin-arm64 linux-x64
 *
 * Writes dist/bin/bees-<platform>[.exe] and dist/bin/SHA256SUMS. The pip package (python/) and the GitHub
 * release ship these files.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Platform name → Bun compile target. Linux builds use glibc (manylinux). */
export const PLATFORMS: Record<string, string> = {
  "darwin-arm64": "bun-darwin-arm64",
  "darwin-x64": "bun-darwin-x64",
  "linux-x64": "bun-linux-x64-baseline",
  "linux-arm64": "bun-linux-arm64",
  "windows-x64": "bun-windows-x64-baseline",
};

const root = join(import.meta.dir, "..");
const out = join(root, "dist", "bin");
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PLATFORMS);
for (const name of wanted) if (!PLATFORMS[name]) throw new Error(`unknown platform ${name}; use one of ${Object.keys(PLATFORMS).join(", ")}`);
mkdirSync(out, { recursive: true });

const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
const sums: string[] = [];
for (const name of wanted) {
  const file = `bees-${name}${name.startsWith("windows") ? ".exe" : ""}`;
  const outfile = join(out, file);
  const proc = Bun.spawnSync(["bun", "build", join(root, "src", "bees.ts"), "--compile", "--minify", `--target=${PLATFORMS[name]}`, `--outfile=${outfile}`], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    process.stderr.write(proc.stderr.toString());
    throw new Error(`build failed for ${name}`);
  }
  const hash = createHash("sha256").update(readFileSync(outfile)).digest("hex");
  sums.push(`${hash}  ${file}`);
  console.log(`${file}  ${(statSync(outfile).size / 1048576).toFixed(1)} MB`);
}
writeFileSync(join(out, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(`bees ${version} binaries in ${out}`);
