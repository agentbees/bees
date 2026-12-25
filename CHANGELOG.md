# Changelog

## 0.1.15 (2026-12-24)

- **`bees login` no longer gives up after 15 seconds.** The first request to AgentBees after a quiet spell can take
  half a minute while its database wakes up, and `bees login` stopped with "The operation was aborted due to
  timeout". It now waits up to a minute, says "Connecting to AgentBees…" if the first answer takes more than a few
  seconds, and explains a real timeout or a missing connection in plain words.
- **The Free plan is 1 computer**, with handoff between all six coding tools on it (0.1.14 said 2). More computers,
  with your work synced between them, need a paid plan. `bees login` and the docs say so.

## 0.1.14 (2026-12-24)

- **An optional free account, no credit card.** `bees login` now lives in the free CLI: it opens agentbees.ai in
  your browser with a short code to check against your terminal (nothing to paste), and signs this computer in
  once you confirm. `bees init` offers it once, at a terminal; the answer is No unless you type yes, and bees keeps
  working fully locally either way. The Free plan covers 2 computers. `bees whoami` and `bees logout` too.
  AgentBees Pro uses the same sign-in (same credentials file), so upgrading turns sync on without logging in again.
  `bees login --api <url> --token <t>` still works for cloud sessions and scripts.

- **Opt-in anonymous usage counts.** `bees init` asks once, at a terminal, whether to share a weekly report: a
  random install ID, the bees version, the OS and CPU type, and which coding tools have sent bees hooks. Never
  code, prompts, file or repo names, paths or anything from the handoff. The answer is No unless you type yes;
  scripts and CI are never asked, and `BEES_TELEMETRY=off` or a CI environment turns it off regardless.
  `bees config telemetry on|off` changes it. Sent from a background process, never holding up a tool.
  PRIVACY.md describes exactly what's sent.

## 0.1.13 (2026-12-22)

- **Saving the brief no longer stops Claude Code for a safety prompt.** When the `bees_save_handoff` tool isn't
  available, bees used to ask the agent to run `bees brief --save` with JSON in a heredoc. Claude Code's shell
  safety check flags that ("brace with quote character") and stops the turn for a person to answer; without one
  (`claude -p`, scripts) the save just failed. Now the agent writes the same JSON to `.bees/brief-draft.json` with
  its ordinary file tool, and bees saves it as the agent's brief at the next hook and deletes the file. Writing it
  isn't logged as a project change, and the file is git-ignored. `bees brief --save` still works for people and
  scripts.

## 0.1.12 (2026-12-22)

- **`bees doctor --live`** lists, per tool, which hook events bees has really received in this repo (with the last
  time) and which it never has, so support seen working can be told apart from support built from a tool's docs.
  Events that only fire sometimes (compaction, failed tools) are listed separately. It only reads: nothing changes.
- **Two Codex terminals on one repo no longer close each other in the log.** Codex has no session-end hook, so a new
  session closed the previous one even while it was still running. bees now notes each session's tool process and
  closes an older session only once its process has exited, or when the same process starts a new conversation.
  Kiro and Antigravity had the same gap and get the same fix. On Windows, or where the process can't be found, the
  previous session is closed as before. The notes are kept in `.bees/open-sessions.json` (local, not committed).
- **`bees resume`** shows where the work stopped (for example "Claude Code hit its usage limit") and offers the
  other coding tools installed on this machine; pick one, or name it (`bees resume codex`), and it opens there with
  the handoff loaded. Without a terminal it prints the commands instead.
- **A hint after a usage-limit stop.** `bees status` adds one line, for example "Claude Code stopped on a usage limit
  20 min ago. Continue in Codex: bees resume codex", naming only installed tools. A suggestion only: bees never
  switches by itself. Turn it off per repo with `bees config switch-hint off`.
- **For extensions (SDK):** where work stopped (`lastStop`), installed tools (`installedTargets`), each tool's
  readiness in a repo (`readiness`: installed, folder trusted, signed in, hooks seen working; read-only, bees never
  writes a tool's files), and opening a tool with the handoff (`openCommand`, `openMessage`). AgentBees Pro's auto
  mode builds on these.
- **Stop reasons and spec progress as structured fields.** "Stopped: …" records now carry `stop: {reason}`
  (`usage_limit`, `billing`, `auth`, `server_error`, `out_of_tokens` or `other`), and the workflow plan records for
  a Kiro spec or the AI-DLC plan carry `progress: {spec, done, total}`. The Board and AgentBees Pro read these
  instead of parsing the English summary. Counts and names only: no conversation text. Both schemas
  (`schema/handoff-v1.schema.json`, `docs/schemas/change-record.schema.json`) list the new fields.

## 0.1.11 (2026-12-19)

- **Codex verified in a live session.** Session start (with the handoff), prompts, file edits, the task list,
  replies and decisions all reach bees. Two bugs it found are fixed:
  - A `DECISION(id)` line written with the label in backticks or bold (`` `DECISION(x):` ``, as Codex does) is now
    recorded.
  - When the agent saved its notes partway through a turn, files it had already edited were logged a second time as
    "changed outside the edit tools". This affected every tool.
- **Kiro CLI verified in a live session** (kiro-cli 2.35 on the v3 engine). Its Stop hook carries no reply, so the
  agent's reply and decisions were lost; bees now reads them from Kiro's session file
  (`~/.kiro/sessions/…/messages.jsonl`), which Kiro writes before the hook runs.
- **Antigravity CLI verified in a live session** (agy 1.6.1). Session start, prompts, file edits and commands
  arrived; two gaps are fixed:
  - agy's task-list tool, `update_steps`, is now recorded as the plan.
  - agy's transcript (`transcript_full.jsonl`) marks steps by type, not role, so its reply and decisions were missed;
    bees now reads `USER_INPUT`, `PLANNER_RESPONSE` and tool-result steps.
- **Cursor verified in a live session** (cursor-agent 2026.12.15). Three fixes:
  - Cursor also runs Claude Code plugin hooks, so with the bees Claude Code plugin installed every Cursor event was
    logged twice, once as Claude Code. Those hooks are now recorded as Cursor, and skipped when Cursor has its own bees
    hooks.
  - Cursor's to-do tool sends no hook; bees reads the turn's to-do calls from Cursor's transcript at the end of the
    turn, including updates that carry only an id and a status.
  - Cursor sends `stop` and `afterAgentResponse` at the same moment, which logged the reply and decisions twice.
- Writes to the log now take a short lock, so hooks running at the same moment (two tools, or two events of one tool)
  can't give two records the same number or both add the same reply or decision.
- Gemini CLI support stays but is not verified live: its Google sign-in now refuses personal accounts, which Google
  moved to Antigravity CLI. The README says so and points individual developers to Antigravity CLI.
- Decisions stated in progress notes earlier in a turn are recorded too, not only those in the final reply.
- For testing with real tools: `.bees/hooks-seen.json` keeps the last time each hook event arrived (local, not
  committed), and `BEES_CAPTURE=<folder>` saves every hook payload, secrets masked. `scripts/live/` makes a test repo
  and checks what arrived.

## 0.1.10 (2026-12-17)

- **`bees init` sets up every coding tool you use.** It asks before looking for Claude Code, Codex, Gemini CLI,
  Antigravity, Cursor and Kiro in the repository and your user folder, then lists the files it would change and asks
  again. No to either changes nothing. Before,
  it set up only Claude Code, even where Claude Code wasn't used.
- **Run it again to add a tool.** Tools already set up stay exactly as they are; the new one is added and starts with
  the handoff already saved in the repository. Hooks that point to a bees that was moved or removed are repaired.
- `bees init --yes` answers both questions and `--only claude,codex` chooses the tools. Scripts without either work as
  before: Claude Code in the repository, and nothing changed for your user.
- Auto-enable adds Kiro's hooks in repositories that have a `.kiro` folder.
- `.bees-backup` files keep your settings from before bees; running setup again no longer overwrites them. Codex,
  Cursor and Antigravity hook files get a backup too.
- `bees doctor` accepts Claude Code hooks installed for your user, and repositories that don't use Claude Code.
- Releases: re-running a release keeps the GitHub release that already exists, and the automatic Homebrew and Scoop
  commit is signed off.

## 0.1.9 (2026-12-16)

- **Closing a tool no longer loses the goal.** When a session ended without saved notes, the next tool got the changed
  files but not what you had asked for or the task list. Now it gets both, plus your decisions and the agent's last
  reply. The task list is part of the automatic brief; your prompts are read from the local log, so they never reach
  the committed brief.
- **Notes sent as lists are kept.** `bees brief --save` crashed (`trim is not a function`) when an agent sent decisions
  or other sections as a list, and the `bees_save_handoff` tool dropped them. Both now turn them into bullets.
- `bees brief --save` credits the tool that worked last, instead of always Claude Code (`--tool` still sets it).
- The README lists only the installs that are available today: the install scripts, npm, Homebrew, Scoop and JBang.
- Releases: the GitHub release no longer waits for PyPI to succeed, so the install scripts always get the new version.

## 0.1.8 (2026-12-15)

- The handoff survives a stopped agent, in all six tools:
  - **Replies:** the agent's last reply of each turn is recorded (secrets masked, up to 8,000 characters) in Claude
    Code, Codex, Gemini CLI, Cursor, Kiro and Antigravity, and the next tool's handoff shows it as
    "<Tool> → You". Replies follow the same privacy rule as prompts when syncing.
  - **Plans:** each tool's task list (TodoWrite / TaskCreate, update_plan, write_todos, Cursor's todos, Kiro's
    todo_list) is recorded whenever it changes, and the handoff opens with it as a checklist.
    Claude Code loads its task tools itself (ToolSearch), so no setting is needed; each session's TaskCreate list
    starts fresh and is recorded by its short titles.
  - **Workflow plans:** with AI-DLC, the handoff carries its stage checklist, the step plan in progress (with its
    next step) and the requirements and design documents to read; each step checked off is logged. Kiro specs
    keep their tasks, requirements and design, and both report their progress to the Pro board. Read from the
    workflow's files only. Newer AI-DLC state files (stage named only under "In Progress") are understood.
  - **Decisions:** `DECISION(id)` / `RATIONALE(id)` / `STATUS(id)` lines in replies become decisions;
    `bees init --decisions` teaches every tool to write them. Your answers to the agent's questions are recorded
    as decisions, and a short reply ("yes, do it") keeps the request it answers.
  - **Nothing lost:** files changed by shell commands are caught at the end of each turn; compaction summaries
    are kept; a turn that ended on a usage limit or error is recorded as where the work stopped.
- Stronger masking (`.env`-style secret assignments, JWTs and more token formats); secret files (`.env`, keys,
  credentials) never enter file lists.
- `bees handoff <tool> --dry-run` shows exactly what the next tool receives and what was trimmed or masked;
  `bees handoff <tool> --open` starts that tool here with the handoff loaded.
- `bees import --from claude-code|codex|gemini-cli` brings in sessions from before AgentBees was set up
  (read-only). `bees export` prints the handoff in the published format (`schema/handoff-v1.schema.json`).
- `bees stats`: how often work moved between tools and machines in this repo, from the local change log.
- New hooks: Claude Code StopFailure and PostCompact, Codex PostCompact, Cursor afterAgentResponse. Run
  `bees init` again (or `bees init --global`) to add them.
- Overlap warnings (Pro and up): when a teammate, or you on another machine, changed the same file recently on
  another branch, the agent hears it right after the edit (in Kiro, with your next prompt), every tool's handoff lists it at session start,
  and `bees overlap` and an optional pre-commit hook (`bees overlap --git-hook`) show it before you commit.
- Every change record now carries the git branch it was made on.
- `bees init` and `bees doctor` show a one-line note: bees is free for personal use, education and research, and
  commercial use needs a license (included with every paid plan). Builds that include a commercial license
  (AgentBees Pro) don't show it.
- Windows: file paths are stored with "/" like everywhere else, workspaces resolve, the Claude plugin's MCP
  server starts, a hook can no longer wait forever on a hung extension, and hooks written by a Scoop install
  survive `scoop update`.
- Files named through a symlink (for example macOS `/var` → `/private/var`, or a linked projects folder) are
  recorded relative to the repo, as other files are, instead of as absolute paths.
- Set up once per machine: `bees init --global` finds the coding tools you have installed and sets each one up
  for your user (Claude Code hooks now work at user level too). Repositories stay off until turned on.
- Auto-enable (`bees auto-enable on`): every git repository turns on by itself the first time a coding tool runs
  there; leave one out with `bees auto-enable ignore`.
- Workspaces (`bees init --workspace`): several repositories in one folder share one handoff, conversations and
  knowledge.
- When a repo, your user and the plugin all have Claude Code hooks, only the closest set acts, so nothing is
  recorded twice.
- Install with one command on any machine: `curl -fsSL https://agentbees.ai/install.sh | sh`
  (macOS, Linux) or `irm https://agentbees.ai/install.ps1 | iex` (Windows).
- Install without Node: standalone `bees` binaries for macOS (Apple Silicon, Intel), Linux (x86-64, arm64)
  and Windows on each GitHub release, `pipx install agentbees` / `pip install agentbees`, and
  Homebrew and Scoop (both served from this repository), on Windows `winget install AgentBees.Bees` or Scoop, and for Java developers
  `sdk install bees` (SDKMAN!) or `jbang app install bees@agentbees/bees`.
- Local dashboard, `bees ui`: events from every coding tool, work items, briefs, conversations, project
  knowledge and search, on 127.0.0.1 only and read-only.
- First release from the public repository, source-available under the PolyForm Noncommercial License 1.0.0:
  free for personal use, education, research, non-profits and government; commercial use needs a license from
  AgentBees (included with any paid plan). Published with npm provenance.
- Extension API (`src/extensions.ts`) and SDK entry (`@agentbees-cli/bees/sdk`): add-ons add commands, react to
  hook events, add handoff sections and notes for the agent. AgentBees Pro (sync, team board, overlap warnings)
  is now a separate paid build on top of it; the free `bees` makes no network calls.

## 0.1.7

- Full conversation archive: every turn's messages, replies and tool calls from all six coding tools, kept in
  `.bees/transcripts/` (local, git-ignored, secrets masked).
- Project knowledge in `.bees/knowledge/`: from agents (`bees_remember`), saved briefs, AI-DLC's decisions and
  learned rules, and one entry per Kiro spec.
- New MCP tools `bees_remember`, `bees_get_knowledge`, `bees_search`, `bees_get_transcript`, and commands
  `bees search`, `bees transcripts`, `bees remember`, `bees knowledge`.
- Masking covers Stripe, npm, GitLab and AgentBees tokens.
