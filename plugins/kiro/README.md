# AgentBees plugin: Kiro

Hooks for **Kiro IDE 1.x** and **Kiro CLI on its v3 engine** (`kiro-cli --v3`), which both run
`.kiro/hooks/*.json` files in Kiro's v2 hook schema. Kiro CLI's v2 engine runs none of these files.

## Install

```bash
bees init --kiro
```

- Writes `.kiro/hooks/agentbees.json` beside AI-DLC's own `aidlc-*.json` hooks (AI-DLC owns only
  its files). It holds this machine's path to `bees`, so it is git-ignored; each developer runs
  `bees init --kiro`. With `bees` on PATH you can commit [hooks/agentbees.json](hooks/agentbees.json) instead.
- Adds the `bees` MCP server to `~/.kiro/settings/mcp.json` (backup first).
- Optional: copy [steering/agentbees.md](steering/agentbees.md) to `.kiro/steering/` so the agent
  always knows to save the handoff.

Kiro runs these hooks only in a **trusted** folder (Kiro's log says `hooks.v2.executionDisabledUntrustedWorkspace`
otherwise): trust the folder (Manage Workspace Trust), then run Developer: Reload Window and start a new chat.

In Kiro IDE the hooks appear in the Agent Hooks panel; switching one off there writes
`"enabled": false` into the file.

## Events

| Kiro trigger | Effect |
| --- | --- |
| `SessionStart` | Prints the handoff (Kiro passes plain stdout to the agent); closes the previous Kiro session on this machine (Kiro has no session end) |
| `UserPromptSubmit` | Starts the handoff on a chat's first prompt (Kiro IDE may skip SessionStart); later prompts get a one-line reminder when the brief is due |
| `PostToolUse` | Logs writes (path from the input, or from the result text when Kiro leaves the input empty), shell commands and sub-agents; reads are excluded by the matcher so the IDE shows no hook card for them |
| `Stop` | Writes an automatic brief if none exists (Kiro ignores Stop output and cannot block a turn) |
