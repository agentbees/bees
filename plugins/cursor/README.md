# AgentBees plugin: Cursor

Hooks for the Cursor IDE and the Cursor `agent` CLI, which share `hooks.json`.

## Install

```bash
bees init --cursor
```

Adds AgentBees entries to your user-level `~/.cursor/hooks.json` and the `bees` MCP server to
`~/.cursor/mcp.json`, keeping everything else (and refusing to touch a file that is not valid JSON).
The project's `.cursor/hooks.json` is AI-DLC's merge target, so AgentBees stays out of it; the user-level
hooks do nothing in repos without AgentBees. Restart Cursor afterwards.

Optional: copy [rules/agentbees.mdc](rules/agentbees.mdc) to `.cursor/rules/` so the agent always knows
to save the handoff. Manual install: merge [hooks.json](hooks.json) and [mcp.snippet.json](mcp.snippet.json)
(needs `bees` on PATH).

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
