# AgentBees handoff

This project uses AgentBees to hand work between coding tools (Gemini CLI, Claude Code, Codex,
Kiro, Cursor). The handoff for the current work item is loaded at session start.

- At each checkpoint, and before you finish a long piece of work, call `bees_save_handoff` with
  where, decisions, rejected, questions and next. Keep each section short.
- If you need the handoff again, call `bees_get_handoff`.
- If the person says they will switch tools, save the handoff first (or they can run `/handoff`).
