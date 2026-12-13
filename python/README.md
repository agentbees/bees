# AgentBees for Python (`pip install agentbees`)

Installs the standalone `bees` command, so you can use AgentBees without Node. It works in projects in any
language: AgentBees reads your coding tools' hooks, not your code.

```bash
pipx install agentbees        # recommended: isolated, on your PATH
# or
pip install agentbees
```

Then, in a repository:

```bash
bees init                     # add --codex --gemini --agy --kiro --cursor for other tools
bees ui --open                # the local dashboard
```

AgentBees lets you switch between Claude Code, Codex, Gemini CLI, Antigravity CLI, Kiro and Cursor without
starting over: every new session gets the prompts, decisions and spec progress from the last one, and the full
conversations and project knowledge stay searchable. Everything stays local. Free for personal use, education and research.

- Documentation and source: https://github.com/agentbees/bees
- User guide: https://github.com/agentbees/bees/blob/main/docs/guide.md
- Privacy (what is recorded, what leaves your machine): https://github.com/agentbees/bees/blob/main/PRIVACY.md

The package contains one prebuilt binary for your platform (macOS arm64/x86-64, Linux x86-64/arm64 with
glibc 2.17+, Windows x86-64). License: PolyForm Noncommercial 1.0.0 (free for personal use, education and research;
commercial use needs a license from AgentBees: https://agentbees.ai). See LICENSE.
