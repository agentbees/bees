// The bees SDK: what extensions build on (import from "@agentbees-cli/bees/sdk"). Everything here is part of the
// public, versioned surface; the extension API's major version is EXTENSION_API. AgentBees Pro uses only this.

// Running the CLI with extensions registered up front (a build that bundles them).
export { main, VERSION } from "./cli.ts";
export {
  EXTENSION_API,
  extensions,
  loadExtensions,
  registerExtension,
  type BeesExtension,
  type CommandContext,
  type ExtensionCommand,
  type HookContext,
  type ToolNoteContext,
} from "./extensions.ts";

// The repository, its settings and the handoff store.
export { repoRoot, projectRoot, workspaceFor } from "./aidlc.ts";
export { loadConfig, openStore, toolName, ago, type Config } from "./handoff.ts";
export { type ChangeRecord, type FileRef, type Kind, renderBrief, Store } from "./store.ts";
export { branchAt, branchFor, gitDirFor } from "./git.ts";
export { beesLaunch, launchFor } from "./init.ts";
export { beesOn, globalDir } from "./global.ts";
export { ensureDir, machineId, now, readJson, sha, writeFileAtomic, writeJsonAtomic } from "./util.ts";

// Where work stopped, which tools are installed and ready, and opening one with the handoff (AgentBees Pro auto mode).
export { continueIn, installedTargets, lastStop, parseTarget, switchHint, TARGETS, type Stop, type Target } from "./switch.ts";
export { readiness, readinessLine, type Readiness } from "./readiness.ts";
export { openCommand, openMessage, toolBinary } from "./open.ts";
export { handoff } from "./handoff.ts";
export { readHooksSeen } from "./live.ts";
export type { StopReason } from "./store.ts";
