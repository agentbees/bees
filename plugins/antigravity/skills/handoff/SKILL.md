---
name: handoff
description: Save or read the AgentBees handoff so work can continue in another session or coding tool. Use at checkpoints, before stopping, or when the person says they will switch tools (Claude Code, Codex, Gemini CLI, Kiro, Cursor).
---

# AgentBees handoff

The session-start hook already loaded the latest handoff into your context. Keep it current:

1. At each approved AI-DLC checkpoint, and before you stop, call `bees_save_handoff` with:
   - `where`: current stage, Unit and what is done
   - `decisions`: decisions made and why
   - `rejected`: options turned down and why
   - `questions`: anything still open
   - `next`: the very next step
2. If the person says they will switch tools, save the handoff first, then tell them to run
   `bees handoff <tool>`.
3. Sub-agents that need the context call `bees_get_handoff`.

Keep each section short: bullets, no code.
