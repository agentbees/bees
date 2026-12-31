# AgentBees plugins

The plugin marketplace for **AgentBees**: move to another coding tool, change machines or hand over to a teammate,
and the next session continues where the last left off. Your prompts, decisions and spec progress travel between
Claude Code, Codex, Cursor, Grok Build, Antigravity, OpenCode, Kiro and Gemini CLI.

Each plugin is active only in repos you turn on with `bees init`, and everything stays on your machine. Install the
bees CLI first: see [agentbees.ai](https://agentbees.ai).

## Claude Code

```
/plugin marketplace add agentbees/bees-marketplace
/plugin install agentbees@agentbees
```

From a shell: `claude plugin marketplace add agentbees/bees-marketplace`, then
`claude plugin install agentbees@agentbees`. In the **Claude desktop app**: Customize → Plugins → Add marketplace,
enter `agentbees/bees-marketplace` and click **Sync**.

## Grok Build (the `grok` CLI, also `agent` and `cursor-agent`)

```bash
grok plugin marketplace add agentbees/bees-marketplace
grok plugin install agentbees --trust
```

Or let the bees CLI set it up: `bees init --grok`.

## Cursor and the Grok Build desktop app

Add this repository as a plugin marketplace (Customize → Plugins → Browse Marketplace → add
`agentbees/bees-marketplace`), then install **agentbees**. It brings the AgentBees hooks, the `bees` MCP server
(needs `bees` on your PATH), an always-on handoff rule and the handoff skill.

Or let the bees CLI set it up: `bees init --cursor`. Use one or the other; if both are present, the plugin stands
aside.

## Antigravity (desktop app and `agy`)

One plugin covers both the Antigravity desktop app and the `agy` CLI: they load plugins from the same folder,
`~/.gemini/config/plugins/` (`%USERPROFILE%\.gemini\config\plugins\` on Windows). Antigravity's Plugins page installs
only from Google's marketplace, so the AgentBees plugin is installed from a terminal.

### Antigravity desktop app

1. Install the bees CLI (see [agentbees.ai](https://agentbees.ai)), then, in a terminal, run this in your project:

   ```bash
   bees init --agy
   ```

   It writes the AgentBees plugin to `~/.gemini/config/plugins/agentbees/` (hooks, the `bees` MCP server, an
   always-on handoff rule and the handoff skill) and turns AgentBees on in this repo.
2. Quit and reopen Antigravity, so it picks up the new plugin.
3. Open **Plugins → Installed**. **AgentBees** is listed and switched on. If it isn't listed, restart Antigravity again.
4. Open your project folder and start a conversation. The handoff from your last session (in any coding tool) is
   given to the agent at the start; say "Continue." to pick up where it left off.

To turn AgentBees off, switch it off on its card under **Plugins → Installed**; to remove it, delete the
`~/.gemini/config/plugins/agentbees/` folder. It does nothing in repos where AgentBees isn't turned on.

### `agy` CLI

`bees init --agy` sets up the CLI too. Check it with `agy plugin list` (it shows `agentbees (enabled)`); turn it off
or on with `agy plugin disable agentbees` / `agy plugin enable agentbees`.

### By hand, from this repository

The plugin is also in [plugins/antigravity](https://github.com/agentbees/bees-marketplace/tree/main/plugins/antigravity). Its hooks run its own copy of bees with Node; its
MCP server needs `bees` on your PATH.

```bash
git clone https://github.com/agentbees/bees-marketplace.git
agy plugin install ./bees-marketplace/plugins/antigravity
```

Then restart the desktop app and check **Plugins → Installed** as above.

## OpenCode (desktop app and `opencode`)

OpenCode 2.x loads plugins from its own folder, so the AgentBees plugin for it comes with the bees CLI, not from this
marketplace:

```bash
bees init --opencode
```

It writes `~/.config/opencode/plugins/agentbees/index.js`. Restart OpenCode; the bees MCP tools then show in a
session, and the agent starts with the handoff. To remove it, delete that folder.

## Codex, Kiro and Gemini CLI

`bees init` finds them and sets them up: `bees init --codex`, `bees init --kiro`, `bees init --gemini`.

## License

Free for personal use, education and research under the
[PolyForm Noncommercial License 1.0.0](https://github.com/agentbees/bees-marketplace/blob/main/LICENSE). For commercial use, contact AgentBees at
[agentbees.ai](https://agentbees.ai).

This repository was called `agentbees/claude-marketplace`; that address still works. It is updated automatically by
each bees release.
