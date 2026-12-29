# AgentBees plugin: Grok Build (`grok`, also run as `agent` and `cursor-agent`)

## Install

```bash
bees init --grok
```

Writes the AgentBees plugin to `~/.agentbees/grok-plugin/`: `hooks/hooks.json`, the `bees` MCP server in `.mcp.json`
and the handoff skill, with commands pointing at your installed `bees`, then registers it with
`grok plugin install ~/.agentbees/grok-plugin --trust` (Grok keeps a reference to that folder, so later
`bees init --grok` runs update it in place). Check it with `grok plugin list` or `/plugins` in Grok. It does nothing
in repos without AgentBees.

## Events

| Grok event | Effect |
| --- | --- |
| `SessionStart` | Shows a one-line note; Grok gives a session-start hook's output only to the person, so the brief + changes since are held and reach the agent with its first tool result (`PostToolUse` `additionalContext`). The agent can also call `bees_get_handoff` |
| `UserPromptSubmit` | Records your prompt |
| `PostToolUse` / `PostToolUseFailure` | Logs `search_replace` / `write` / `Delete` edits, `run_terminal_command` commands and `spawn_subagent`; skips reads |
| `PreCompact` | Logs the compaction |
| `Stop` | Records the reply (`lastAssistantMessage`); once enough changes are unbriefed, asks the agent once to save the brief. The `Stop` Grok also fires at session end is ignored |
| `StopFailure` | Logs that the turn stopped on an error |
| `SessionEnd` | Logs the end and releases the lock |

## Notes

- Grok also runs Claude Code hooks from `~/.claude/settings.json` and a trusted project's `.claude/settings*.json`,
  with its own payload. bees recognises a Grok session there (`GROK_SESSION_ID`) and records it as Grok Build, or
  leaves it to this plugin when the plugin is installed, so a session is never logged twice or as Claude Code.
- Grok runs Cursor's own `hooks.json` entries (how bees hooks into Cursor) only when `[features] cursor_hook_entries`
  is on, which is off by default. Use this plugin for Grok.
