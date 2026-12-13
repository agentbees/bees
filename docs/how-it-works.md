# How bees works

bees is a small CLI that each coding tool runs as its **hooks** and as a local **MCP server**. Everything it
keeps lives in the repository's `.bees/` folder, so any tool opened in the same repo can pick up where the
last one stopped.

## The loop

1. **Session start.** The tool runs `bees hook <tool> SessionStart`. bees answers with the handoff: the latest
   brief, every change since, your prompts, AI-DLC's decisions or the Kiro spec, the project knowledge, and a
   list of earlier conversations. The tool puts that in the agent's context.
2. **While working.** Prompt and tool hooks append records to the work item's change log
   (`.bees/handoffs/<work item>/events.jsonl`): prompts in full, file edits, commands, sub-agents, AI-DLC
   stage moves and decisions, Kiro task progress. Each record is hash-chained to the one before.
3. **End of each turn.** bees copies what is new in the tool's transcript into `.bees/transcripts/`, and when
   enough changes are not yet summarised it asks the agent to save a brief (`bees_save_handoff`). The brief's
   decisions and rejected options also go into the project knowledge.
4. **Next session, any tool.** Back to step 1. If the agent needs a detail that is not in the handoff, it calls
   `bees_search` or `bees_get_transcript`.

A lock records which tool and session hold the work, so a second tool opened on the same work is warned.

## The work item

bees picks it in this order: the AI-DLC intent changed most recently; otherwise the Kiro spec changed most
recently (`spec-<name>`); otherwise `default`. `BEES_INTENT` and `BEES_SPEC` override.

## Per-tool adapters

Each coding tool sends different hook payloads; one adapter per tool turns them into the same calls
(`src/hooks.ts`). Claude Code, Codex, Gemini CLI, Antigravity CLI, Kiro and Cursor are supported; the README
lists how each one is installed and how it behaves.

## The MCP tools

| Tool | What it does |
| --- | --- |
| `bees_get_handoff` | The handoff (`full=true` for everything) |
| `bees_save_handoff` | Save a brief: where, decisions, rejected, questions, next (and optional learnings) |
| `bees_status` | Work item, stage, changes since the brief, lock |
| `bees_remember` | Keep a lasting fact in the project knowledge |
| `bees_get_knowledge` | Read the project knowledge |
| `bees_search` | Search the knowledge, every archived conversation and the change log |
| `bees_get_transcript` | Read an archived conversation, page by page |

## Design decisions

- [ADR 0001: build on AI-DLC unchanged](adr/0001-build-on-aidlc-unchanged.md)
- [ADR 0002: local-first handoff](adr/0002-local-first-handoff.md)

Optional sync between machines: [sync-protocol.md](sync-protocol.md). What is recorded and what leaves the
machine: [../PRIVACY.md](../PRIVACY.md).
