# AgentBees plugin: Gemini CLI

Gemini CLI extension that maps Gemini CLI hook events (v0.26.0+) to `bees` commands, registers
the local `bees` MCP server, and adds a `/handoff` command.

> Google replaced Gemini CLI with Antigravity CLI (`agy`) for consumer accounts on June 18, 2026.
> Gemini CLI still serves organizations on Standard and Enterprise licenses. Antigravity CLI
> support is planned as a separate adapter.

## Install

Option 1, user settings (works today): `bees init --gemini` merges the hooks and MCP server into
`~/.gemini/settings.json` (backup: `settings.json.bees-backup`). They do nothing in repos without
AgentBees. If that file holds comments, `bees` leaves it alone; add [hooks/hooks.json](hooks/hooks.json) by hand.

Option 2, extension: `gemini extensions install <path-or-repo>` with this folder (needs `bees` on PATH).
The extension docs do not show the top-level shape of `hooks/hooks.json`; this package uses the
same `{"hooks": {...}}` shape as settings.json, to be confirmed in a live Gemini CLI.

Check in Gemini CLI with `/hooks` that the `agentbees-*` hooks are enabled.

## Events

| Gemini CLI event | Effect |
| --- | --- |
| `SessionStart` | Injects the brief + changes since, takes the lock |
| `AfterTool` | Logs `write_file` / `replace` edits, `run_shell_command`, todo steps, questions; skips read-only tools |
| `PreCompress` | Logs the condense and marks the handoff to be re-sent |
| `BeforeAgent` | After a condense, re-sends the handoff with the next prompt (Gemini has no compact SessionStart) |
| `AfterAgent` | Once enough changes are unbriefed, asks the agent once (`decision: deny`) to save the brief |
| `SessionEnd` | Logs the end, releases the lock, rebuilds a brief if none exists |
