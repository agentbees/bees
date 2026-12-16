# Roadmap

Where AgentBees is heading. This is direction, not a schedule: items move as we learn what people need. Every
item links to an issue; 👍 the ones you want, and comment with your use case. Ideas are welcome in
[Discussions](https://github.com/agentbees/bees/discussions).

Status: ✅ done · 🚧 in progress · 📋 planned · 💡 idea

## Now: first public releases (0.1.x)

The goal: anyone can install AgentBees, read what it does, and use it free for personal use, education and research.

- ✅ Handoff between Claude Code, Codex, Gemini CLI, Antigravity CLI, Kiro and Cursor
- ✅ Works with AI-DLC, with Kiro specs, or with neither
- ✅ Full conversation archive, project knowledge and search, all local
- ✅ Local dashboard, `bees ui`: events from every tool, work items, conversations, knowledge, search
- 🚧 Public repository: source-available core (PolyForm Noncommercial: free for personal use, education and research) with an extension API (AgentBees Pro builds on it)
- 🚧 npm releases through trusted publishing, with provenance

## Next: make it solid

The goal: reliable enough to recommend to a whole team.

- 🚧 **Install without Node.** AgentBees already works in projects in any language (Python, Java, Go, Rust, …):
  it reads the coding tools' hooks, not your code; only installing it needed Node.
  - ✅ a standalone `bees` binary for macOS, Linux and Windows on every GitHub release;
  - 📋 `pipx install agentbees` / `pip install agentbees` for Python developers: built and tested, not on PyPI yet;
  - ✅ Homebrew for macOS and Linux, served from this repository (`brew tap agentbees/bees <repo URL>`);
  - ✅ Scoop on Windows, from this repository;
  - 📋 winget on Windows: manifest ready, not submitted to Microsoft yet;
  - ✅ a one-command install script for every platform (`install.sh`, `install.ps1`);
  - ✅ JBang for Java and JVM developers (`jbang app install bees@agentbees/bees`);
  - 📋 SDKMAN! (`sdk install bees`): packages ready, not listed yet;

- 📋 **Live-verify every tool.** Claude Code and the Kiro IDE are tested in real sessions; Codex, Gemini CLI,
  Antigravity CLI, Cursor and Kiro CLI are built from their documented hook formats and need real-session runs,
  especially conversation capture for Antigravity and Cursor, whose transcript formats are undocumented.
- 📋 **Windows.** `bees init` and every hook on Windows (CI already runs the tests there).
- 📋 **Archive size.** `bees prune` to cap or expire old conversations; today the archive keeps everything.
- 📋 **Knowledge upkeep.** Edit or remove a fact, and mark a decision as replaced by a newer one.
- 📋 **Dashboard.** Live refresh while you work; a light/dark switch; links from an event to its conversation.
- 📋 **`bees doctor --fix`.** Repair the hook and MCP setup it finds broken.

## Later: meet developers where they are

- 💡 **More coding tools**, chosen by votes: open or 👍 an issue for the tool you use (for example GitHub Copilot
  CLI, Windsurf, Aider).
- 💡 **One-step setup:** `bees init --all`, which finds the coding tools you have installed and sets up each.
- 💡 **Editor panel:** the dashboard inside VS Code and JetBrains IDEs.
- 💡 **Exports:** a work item's full story (prompts, decisions, conversations) as Markdown for a pull request
  description or a design review.

## Paid: AgentBees cloud

Everything above stays free for personal use, education and research (commercial use needs a license, included with any paid plan). Working across several machines or as a team is a paid AgentBees
product, AgentBees Pro ([agentbees.ai](https://agentbees.ai)), built on this core through the extension API; its
code is not part of this repository.

- ✅ Continue the same work on another machine, or hand over to a teammate
- ✅ Hosted team dashboard and cloud history
- 📋 Conversation archive across machines, single sign-on, organization policies, audit export, retention
  controls

## How items get on this list

From issues and discussions with the most interest, from problems people hit (bug reports and `bees doctor`
output), and from changes in the coding tools themselves. Want to work on something? Comment on its issue first,
then see [CONTRIBUTING.md](CONTRIBUTING.md).
