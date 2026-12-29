# AgentBees plugin: Cursor

Hooks for the Cursor IDE and the Cursor `agent` CLI, which share `hooks.json`.

## Install

Either the plugin, or `bees init --cursor` (if both are present, the plugin stands aside).

**Plugin** (Cursor, and the Grok Build desktop app, which reads Cursor's plugin format): add
`agentbees/claude-marketplace` as a plugin marketplace and install **agentbees**. It bundles its own copy of bees
(`scripts/bees.js`, so its hooks need only Node), `hooks/hooks.json`, the `bees` MCP server in `mcp.json` (needs
`bees` on PATH), the always-on rule [rules/agentbees.mdc](rules/agentbees.mdc) and the handoff skill.

**bees init**:

```bash
bees init --cursor
```

Adds AgentBees entries to your user-level `~/.cursor/hooks.json` and the `bees` MCP server to
`~/.cursor/mcp.json`, keeping everything else (and refusing to touch a file that is not valid JSON).
The project's `.cursor/hooks.json` is AI-DLC's merge target, so AgentBees stays out of it; the user-level
hooks do nothing in repos without AgentBees. Restart Cursor afterwards. Manual install: merge
[hooks.snippet.json](hooks.snippet.json) and [mcp.json](mcp.json) (needs `bees` on PATH).

The `grok` CLI runs these `~/.cursor/hooks.json` entries only when `[features] cursor_hook_entries` is on; use
`bees init --grok` for it instead.

## Events

| Cursor event | Effect |
| --- | --- |
| `sessionStart` | Adds the brief + changes since as `additional_context` |
| `beforeSubmitPrompt` | Records your prompt in full |
| `postToolUse` | Logs `Write` / `Edit` / `StrReplace` edits, `Shell` commands and `Task` sub-agents; skips reads |
| `postToolUseFailure` | Logs the failed call, marked "(failed)" |
| `preCompact` | Logs the condense |
| `stop` | Once enough changes are unbriefed, sends one `followup_message` asking the agent to save the brief (`loop_limit: 1`; Cursor's stop cannot block) |
| `sessionEnd` | Logs the end, releases the lock, rebuilds a brief if none exists |
