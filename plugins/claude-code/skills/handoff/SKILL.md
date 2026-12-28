---
name: handoff
description: Save or read the AgentBees handoff so work can continue in another session or coding tool, in repos where AgentBees is turned on (.bees/config.json exists). Use at AI-DLC checkpoints, before stopping, or when the person says they will switch tools (Codex, Kiro, Cursor, Gemini CLI).
---

# AgentBees handoff

AgentBees works only in repos the person turned it on in (they ran `bees init`, so `.bees/config.json`
exists). Elsewhere the bees tools answer that it is not turned on: then skip this skill entirely and do not
mention handoffs unless the person asks. Never create `.bees/` yourself.

Where it is on, the session-start hook already loaded the latest handoff into your context. Keep it current:

1. At each approved AI-DLC checkpoint, and before you stop, call `bees_save_handoff` with:
   - `where`: current stage, Unit and what is done
   - `decisions`: decisions made and why
   - `rejected`: options turned down and why
   - `questions`: anything still open
   - `next`: the very next step
2. If the person says they will switch tools, save the handoff first, then tell them to run
   `bees handoff <tool>`.
3. Sub-agents that need the context call `bees_get_handoff`.
4. When you settle something that should outlast this work item (a decision and why, a convention, how part of
   the system works, a gotcha), keep it with `bees_remember`: one fact per call. Optionally pass `learnings`
   to `bees_save_handoff`.
5. Before asking the person something an earlier session may already have settled, in this or another coding
   tool, call `bees_search`. Read an earlier conversation with `bees_get_transcript`.

Keep each section short: bullets, no code.
