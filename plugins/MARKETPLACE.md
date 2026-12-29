# AgentBees plugins

The plugin marketplace for **AgentBees**: move to another coding tool, change machines or hand over to a teammate,
and the next session continues where the last left off. Your prompts, decisions and spec progress travel between
Claude Code, Codex, Cursor, Grok Build, Antigravity, Kiro and Gemini CLI.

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

Antigravity installs plugins from its own marketplace or a local folder. The bees CLI sets it up:

```bash
bees init --agy
```

It installs the AgentBees plugin in `~/.gemini/config/plugins/agentbees/`; check it under Plugins → Installed, or
with `agy plugin list`.

Or install the plugin from this repository by hand (its hooks run its own copy of bees with Node; its MCP server
needs `bees` on your PATH):

```bash
git clone https://github.com/agentbees/bees-marketplace.git
agy plugin install ./bees-marketplace/plugins/antigravity
```

## Codex, Kiro and Gemini CLI

`bees init` finds them and sets them up: `bees init --codex`, `bees init --kiro`, `bees init --gemini`.

## License

Free for personal use, education and research under the
[PolyForm Noncommercial License 1.0.0](https://github.com/agentbees/bees-marketplace/blob/main/LICENSE). For commercial use, contact AgentBees at
[agentbees.ai](https://agentbees.ai).

This repository was called `agentbees/claude-marketplace`; that address still works. It is updated automatically by
each bees release.
