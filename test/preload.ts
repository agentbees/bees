// Loaded before every test file (bunfig.toml): point the user-level settings AgentBees reads at throwaway
// folders, so tests never read or change the real ~/.claude, ~/.config/bees and tool settings of whoever runs them.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = mkdtempSync(join(tmpdir(), "bees-test-home-"));
process.env.CLAUDE_CONFIG_DIR = join(base, "claude");
process.env.BEES_CONFIG_DIR = join(base, "bees-config");
process.env.BEES_CREDENTIALS = join(base, "bees-config", "credentials.json");
