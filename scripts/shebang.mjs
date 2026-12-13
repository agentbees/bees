// Make dist/bees.js runnable as the npm "bees" command.
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
const path = new URL("../dist/bees.js", import.meta.url);
const code = readFileSync(path, "utf8").replace(/^#!.*\n/, "");
writeFileSync(path, `#!/usr/bin/env node\n${code}`);
chmodSync(path, 0o755);
