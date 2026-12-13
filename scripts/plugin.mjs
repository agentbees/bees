// Copies the Node build of the CLI into the Claude plugin, puts the license in every plugin folder (each is
// installed on its own), and keeps the plugin's version in step.
// Run with: bun run build:plugin (after build:npm).
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const plugins = join(root, "plugins");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
copyFileSync(join(root, "dist", "bees.js"), join(plugins, "claude-code", "scripts", "bees.js"));
for (const dir of readdirSync(plugins, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  copyFileSync(join(root, "LICENSE"), join(plugins, dir.name, "LICENSE"));
}
const manifestPath = join(plugins, "claude-code", ".claude-plugin", "plugin.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.version = version;
manifest.license = "PolyForm-Noncommercial-1.0.0";
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Claude plugin updated to bees ${version}`);
