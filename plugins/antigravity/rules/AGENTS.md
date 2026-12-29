# AgentBees handoff

In repos set up with AgentBees, the handoff for the current work is given to you when a conversation starts.

- At each checkpoint, and before you finish a long piece of work, call `bees_save_handoff` with where,
  decisions, rejected, questions and next. Keep each section short.
- Call `bees_get_handoff` if you need the handoff again.
- If the person says they will switch tools, save the handoff first.
- If another session changed files you are about to touch, re-read them before editing and keep their changes.
