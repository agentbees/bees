# AgentBees plugin: Claude Code

Switch AI coding tools without starting over. Move to another tool, change machines or hand over to a teammate,
and the next session continues where the last left off: every new Claude session starts with the prompts,
decisions and spec progress from your last session in Claude Code, Codex, Kiro, Cursor, Gemini CLI or
Antigravity. Works in the Claude Code CLI, the Code tab of Claude Desktop (local sessions) and the IDE
extensions.

The plugin bundles the bees CLI (`scripts/bees.js`), so there is nothing else to install: its hooks run it under
Node or Bun, whichever is on your PATH, and its MCP server (the `bees_*` tools) starts it with Node 18 or later. Its hooks run `bees hook claude <Event> --plugin`:

| Claude Code event | Command | Effect |
| --- | --- | --- |
| `SessionStart` | `bees hook claude SessionStart` | Injects the brief + changes since, takes the lock |
| `UserPromptSubmit` | `bees hook claude UserPromptSubmit` | Records your prompt in full |
| `PostToolUse` | `bees hook claude PostToolUse` | Appends one change record (read-only tools skipped) |
| `PreCompact` | `bees hook claude PreCompact` | Logs the condense; the brief is re-injected after it |
| `Stop` | `bees hook claude Stop` | Asks the agent once to save the brief when 25+ changes are unbriefed |
| `SessionEnd` | `bees hook claude SessionEnd` | Logs the end, releases the lock, rebuilds a brief if none exists |

## Install

In Claude Code:

```
/plugin marketplace add agentbees/claude-marketplace
/plugin install agentbees@agentbees
```

Or from a shell: `claude plugin marketplace add agentbees/claude-marketplace`, then
`claude plugin install agentbees@agentbees`. Restart Claude Code afterwards so it loads the hooks.

**In the Claude desktop app:**

1. Open **Plugins**, then **Add → Add marketplace**.
2. In **URL**, enter `agentbees/claude-marketplace` (or the full address, `https://github.com/agentbees/claude-marketplace`) and click **Sync**.
3. Install **AgentBees** from the list, and check it shows as enabled. You can also manage it from a local Code
   session with **+ → Plugins**.

Add only the `agentbees/claude-marketplace` marketplace: it's where each release publishes the plugin. To update later, refresh
the marketplace and update the plugin (`claude plugin marketplace update agentbees`, then
`claude plugin update agentbees@agentbees`).

Then turn AgentBees on in each repo you want it in. The plugin does nothing anywhere else:

```bash
npx @agentbees-cli/bees init --no-claude --no-mcp
```

`--no-claude --no-mcp` because the plugin provides the Claude Code hooks and the MCP server. If a repo was
already set up with plain `bees init` (hooks in `.claude/settings.local.json`), the plugin stands aside
there, so nothing is recorded twice. `bees doctor` reports which one is active.

Update with `claude plugin marketplace update agentbees`.

## Cloud sessions

For Claude Code on the web, add this marketplace on claude.ai (Add → Add marketplace) and set the
environment variables described in the CLI README under "Cloud sessions" (`BEES_API`, a network secret for
the token, `BEES_MACHINE_ID`). Whether plugin hooks run in cloud sessions is not documented by Anthropic yet:
check with `bees doctor` and `bees status` in a cloud session.

## Development

`scripts/bees.js` is built from the CLI source (`src/`): run `bun run build:plugin` at the repo root after changing it (CI
checks it). Try local changes without installing: `claude --plugin-dir ./plugins/claude-code`.

Keep executables in `scripts/`, not a top-level `bin/`: claude.ai refuses to install plugins that have one.
