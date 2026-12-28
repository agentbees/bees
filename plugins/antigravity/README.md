# AgentBees plugin: Antigravity CLI (agy)

Maps Antigravity CLI hook events to `bees` commands and registers the local `bees` MCP server.
Antigravity CLI replaced Gemini CLI for consumer accounts on June 18, 2026.
Reference: https://antigravity.google/docs/hooks/

## Install

Option 1, user config (works today): `bees init --agy` adds an `"agentbees"` entry to
`~/.gemini/config/hooks.json` and the `bees` server to `~/.gemini/config/mcp_config.json`, keeping
everything else. agy does not load hooks from `~/.gemini/antigravity-cli/settings.json`. The hooks do
nothing in repos without AgentBees. Check them in agy with `/hooks`.

Option 2, plugin: install this folder with `agy plugin install` (needs `bees` on PATH). It bundles
`hooks.json`, `mcp_config.json` and the `handoff` skill. Validate with `agy plugin validate --strict .`.

## Events

| agy event | Effect |
| --- | --- |
| `SessionStart` | Injects the brief + changes since as a system message (`injectSteps`); closes the previous agy conversation on this machine (agy has no session end) |
| `PostToolUse` | Logs `write_file` / `edit_file` (args `Path`), `run_command` (`CommandLine`) and MCP calls; skips read-only tools; marks failures |
| `Stop` | Once enough changes are unbriefed, asks the agent once to save the brief (`decision: "continue"`); `continuationActive` prevents loops |

## Open points (no live agy run yet)

- The docs show `SessionStart` and `Stop` handlers listed directly under the event, but the schema text
  mentions a `hooks` array. This package follows the example; switch if agy rejects it.
- agy has no compression event, so the handoff is not re-sent after a condense. Agents can call
  `bees_get_handoff` at any time.
- Environment variables for hook processes are not documented; `bees` takes the project folder from
  `workspacePaths[0]` in the payload.
