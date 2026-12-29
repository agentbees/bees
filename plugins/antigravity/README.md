# AgentBees plugin: Antigravity (desktop app and `agy` CLI)

One plugin for both Antigravity surfaces. It bundles:

- `hooks.json`: maps Antigravity's hook events to `bees`;
- `mcp_config.json`: the local `bees` MCP server (`bees_save_handoff`, `bees_get_handoff`, `bees_status`, …);
- `rules/AGENTS.md`: an always-on rule to keep the handoff current;
- `skills/handoff`: the handoff skill.

It does nothing in repos without AgentBees.

## Install

```bash
bees init --agy
```

Writes the plugin to `~/.gemini/config/plugins/agentbees/` (`%USERPROFILE%\.gemini\config\plugins\agentbees\` on
Windows), with hooks and MCP pointing at your installed `bees`. The Antigravity desktop app and `agy` both load
it from there. Earlier versions of bees put an `"agentbees"` entry in `~/.gemini/config/hooks.json` and the
`bees` server in `mcp_config.json`, which the desktop app did not run; `bees init --agy` moves those into the
plugin (backup: `*.bees-backup`) so nothing runs twice.

Check it:

- desktop app: **Plugins → Installed** lists AgentBees, switched on (restart the app if it is not listed yet);
- CLI: `agy plugin list` shows `agentbees (enabled)`; `agy plugin validate --strict ~/.gemini/config/plugins/agentbees`.

Turn it off or on under Plugins, or with `agy plugin disable agentbees` / `agy plugin enable agentbees`.

This folder is the same plugin with its own copy of bees (`scripts/bees.js`, added by `bun run build:plugin`), so
its hooks need only Node. Its MCP server runs `bees` from PATH.

## Events

| Antigravity event | Effect |
| --- | --- |
| `SessionStart` | Injects the brief + changes since as a system message (`injectSteps`); closes the previous Antigravity conversation on this machine (Antigravity has no session end) |
| `PostToolUse` | Logs `write_file` / `edit_file` (args `Path`), `run_command` (`CommandLine`) and MCP calls; skips read-only tools; marks failures |
| `Stop` | Once enough changes are unbriefed, asks the agent once to save the brief (`decision: "continue"`); `continuationActive` prevents loops |

## Notes

- Antigravity has no compression event, so the handoff is not re-sent after a condense. Agents can call
  `bees_get_handoff` at any time.
- Plugin hooks run with the plugin folder as their working directory (`sh -c` on macOS and Linux, `cmd /c` on
  Windows); `bees` takes the project folder from `workspacePaths[0]` in the payload.
