---
inclusion: always
---

# AgentBees handoff

This project hands work between coding tools with AgentBees. The handoff for the current work
item is given to you at the start of a chat.

- At each checkpoint, and before you finish a long piece of work, call `bees_save_handoff` with
  where, decisions, rejected, questions and next. Keep each section short.
- Call `bees_get_handoff` if you need the handoff again.
- If the person says they will switch tools, save the handoff first.
