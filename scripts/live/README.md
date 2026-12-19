# Live tests with real coding tools

Unit tests use the payloads bees expects; these scripts check what a real tool actually sends.

```bash
scripts/live/new-repo.sh codex /tmp/bees-live-codex     # a throwaway repo with bees set up for one tool
export BEES_CAPTURE=/tmp/bees-live-codex/.bees/capture   # optional: keep every hook payload (secrets masked)
# start the tool in that folder, trust its hooks, paste the task from TASK.md, let it finish, quit
bun scripts/live/check.ts /tmp/bees-live-codex codex     # which events arrived and what bees recorded
```

Tools that read hooks from your user folder (Codex, Antigravity) get them there; to keep your own settings
untouched, point the tool at a separate folder first (for Codex: `export CODEX_HOME=/tmp/codex-test`, then sign in
once with `codex login`).

`check.ts` exits 1 when a required piece is missing: a hook event that should fire every session, or a session
start, prompt, file edit, task list, reply or decision in the change log.

Results so far: Claude Code and Kiro IDE (earlier), Codex 0.151, Kiro CLI 2.35 on v3 (all required events and records; Kiro's agent wrote its task list as text rather than with its todo tool, so no plan was recorded that run).
