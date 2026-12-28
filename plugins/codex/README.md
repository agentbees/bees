# AgentBees plugin: Codex CLI

Maps Codex hook events to `bees` commands and registers the local `bees` MCP server.

## Where it installs, and why

AI-DLC owns the project's `.codex/hooks.json` (its setup stops with a conflict if that file
changes), so AgentBees installs **user-level** hooks in `~/.codex/hooks.json`, which Codex also
runs. They run in every repo and do nothing where AgentBees is not set up (no `.bees/config.json`).

## Install

```bash
bees init --codex        # merges hooks.json and adds [mcp_servers.bees] to ~/.codex/config.toml
```

Then, in Codex: type `/hooks`, press `t` to trust all, then `Esc`. Codex runs new hooks only
after you trust them. Start Codex from the project folder: hooks run in the session's folder.

Manual install: merge [hooks.json](hooks.json) into `~/.codex/hooks.json` and add
[config.snippet.toml](config.snippet.toml) to `~/.codex/config.toml` (needs `bees` on PATH).

## Events

| Codex event | Command | Effect |
| --- | --- | --- |
| `UserPromptSubmit` | `bees hook codex UserPromptSubmit` | Records your prompt in full (sub-agent briefs skipped) |
| `SessionStart` | `bees hook codex SessionStart` | Injects the brief + changes since; closes the previous Codex session on this machine (Codex has no SessionEnd) |
| `PostToolUse` | `bees hook codex PostToolUse` | Logs `apply_patch` edits (paths from the patch), shell commands, plan steps, questions, sub-agents |
| `PreCompact` | `bees hook codex PreCompact` | Logs the condense; the brief is injected again after it |
| `Stop` | `bees hook codex Stop` | Asks the agent once to save the brief when enough changes are unbriefed |

Codex can deliver one event twice; `bees` ignores a repeat seen in the last 5 minutes.
