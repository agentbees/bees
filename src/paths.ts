// Where AgentBees keeps settings that apply to every repository for this user. No imports from the rest of bees,
// so any module can use it without creating an import cycle (which the bundler would duplicate modules over).
import { homedir } from "node:os";
import { join } from "node:path";

export function globalDir(): string {
  return process.env.BEES_CONFIG_DIR || join(homedir(), ".config", "bees");
}
