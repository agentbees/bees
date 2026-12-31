# Changelog

## 0.1.28 (2026-12-31)

AgentBees now works with **8 coding tools**: Claude Code, Codex, Cursor, Grok Build, Antigravity, Kiro, OpenCode
(new) and Gemini CLI. Set up any of them with `bees init`; the README lists where each works and how it is verified.

- **OpenCode support.** `bees init --opencode` installs the AgentBees plugin for OpenCode 2.x in
  `~/.config/opencode/plugins/agentbees/`, loaded by the OpenCode desktop app and the `opencode` terminal. It adds the
  bees MCP server, records prompts, file edits, commands, replies and session ends as OpenCode, and gives the agent the
  handoff and notes about other sessions' changes through the system prompt. `bees init` and `bees init --global` find
  OpenCode and offer to set it up; `bees doctor` and `bees doctor --live` report it.

## 0.1.27 (2026-12-30)

- The Claude Code, Antigravity and Cursor plugins now start on Node 18 too. Their bundled bees failed to load there ("Cannot use import statement outside a module"), so the plugin's MCP server showed "Connection closed".

## 0.1.26 (2026-12-30)

- **`bees init` tells Grok Build desktop users to trust the folder.** Until a folder is trusted, the desktop app
  asks before every project hook; `bees init --grok` and `--cursor` in a project install now say to send `/hooks-trust`
  in a Grok chat on the project (Grok's own command for this).

## 0.1.25 (2026-12-30)

- **AgentBees now works in the Grok Build desktop app.** The desktop app runs Cursor's agent: it reads Cursor's
  `hooks.json` and `mcp.json`, not the grok plugin, so `bees init --grok` now also sets up those files. Its events are
  recorded as Grok Build, not Cursor (each desktop chat has a folder under `~/.grok/agent-host-daemon/sessions`), and
  the handoff is sent again with the agent's first tool result, since a new desktop chat did not start with it.
  `bees doctor` and `bees doctor --live` report the desktop app and the grok terminal separately.
- **Project installs set up Cursor and Grok Build desktop completely, inside the project.** With bees in the project's
  `node_modules` (`npm install --save-dev @agentbees-cli/bees`), `bees init --cursor` or `--grok` writes the project's
  own `.cursor/hooks.json` and `.cursor/mcp.json`, naming bees relative to the project (`${workspaceFolder}` in
  `mcp.json`), so they work for every teammate after `npm install` and nothing is written to `~/.cursor`. `bees init`
  run again finds them set up, and `bees doctor` passes for a Cursor or Grok-only project without Claude Code. User-level
  Cursor hooks now carry `--user` and stand aside in a project that has its own, so no event is recorded twice.
- **`npx bees init` in a project install is recognized as one.** `npx` puts the project's `node_modules/.bin` on PATH,
  which made bees take itself for a global install and write user-wide files pointing into the project.
- **`bees <command> --help` prints help.** `bees init --help` used to run `bees init`.

## 0.1.24 (2026-12-29)

- **Step-by-step Antigravity desktop install in the marketplace README**: run `bees init --agy`, restart Antigravity,
  and check AgentBees under Plugins → Installed; plus how to turn it off or remove it, the `agy` CLI checks and the
  by-hand install from a clone.

## 0.1.23 (2026-12-29)

- **The plugin marketplace is now `agentbees/bees-marketplace`** (it was `agentbees/claude-marketplace`, which still
  redirects, so existing installs keep working). Besides the Claude Code and Cursor plugins it now carries the
  Antigravity plugin, for `agy plugin install` from a clone; its README gives the install steps for every coding tool.

## 0.1.22 (2026-12-29)

- **AgentBees now works in the Antigravity desktop app, as a plugin.** `bees init --agy` installs an AgentBees plugin
  in `~/.gemini/config/plugins/agentbees/` with the hooks, the bees MCP server, an always-on handoff rule and the
  handoff skill. The Antigravity desktop app and the `agy` CLI both load it, and it shows under Plugins, where it can
  be turned off and on. Earlier versions put the hooks in `~/.gemini/config/hooks.json`, which the desktop app did not
  run; `bees init --agy` moves those entries into the plugin so nothing runs twice. Sessions are labelled
  "Antigravity" instead of "Antigravity CLI".
- **Grok Build support.** `bees init --grok` installs an AgentBees plugin for Grok Build (the `grok` CLI, which now
  also answers to `agent` and `cursor-agent`) from `~/.agentbees/grok-plugin/` and turns it on, with hooks for every
  Grok event, the bees MCP server and the handoff skill. Grok passes a session-start hook's output only to the person,
  so the handoff reaches the agent with its first tool result. Grok sessions are recorded as Grok Build. Grok also runs
  Claude Code hooks; bees now recognises those runs as Grok instead of logging them as Claude Code.
- **An AgentBees plugin for Cursor.** The `agentbees/claude-marketplace` repository now also lists a Cursor-format
  plugin (`.cursor-plugin/marketplace.json`), for Cursor and the Grok Build desktop app: hooks with their own copy of
  bees, the bees MCP server, the handoff rule and skill. Its README gives the install steps for every coding tool.

## 0.1.21 (2026-12-28)

- **A new session is no longer told the work is "still open" in a tool that has quit.** After you quit Codex (or Kiro,
  or Antigravity, which send no end signal), the next tool's session-start handoff still warned that the work was open
  there, for up to ten minutes, and the agent stopped to ask instead of continuing. The warning now checks that the
  other tool is still running, as `bees status` already did.

## 0.1.20 (2026-12-28)

- **The npm package no longer includes the source.** It carries the built CLI (`dist/bees.js`), the SDK for
  extensions as a minified `dist/sdk.js`, and type definitions in `dist/types/`. `import … from
  "@agentbees-cli/bees/sdk"` works as before, with types, on Node and Bun.

## 0.1.19 (2026-12-28)

- **New homes for downloads and the Claude Code plugin.** Release files, the install scripts, the Homebrew tap, the
  Scoop bucket, the JBang catalog and the user docs are now in
  [agentbees/bees-releases](https://github.com/agentbees/bees-releases), and the Claude Code plugin in
  [agentbees/claude-marketplace](https://github.com/agentbees/claude-marketplace). If you installed with Homebrew,
  run `brew tap --custom-remote agentbees/bees https://github.com/agentbees/bees-releases`; with Scoop,
  `scoop bucket rm agentbees` then `scoop bucket add agentbees https://github.com/agentbees/bees-releases`; with
  JBang, `jbang app install --force bees@agentbees/bees-releases`; for the Claude Code plugin,
  `/plugin marketplace add agentbees/claude-marketplace`. npm, PyPI and the agentbees.ai install scripts need
  nothing.

## 0.1.18 (2026-12-28)

- **Two agents in one repo now hear about each other's file changes.** With Claude Code and Codex open in the same
  repo, the session-start warning only said that another session was open; when one agent changed a file, the other
  didn't know, so it could edit over the change or say "I didn't change it" and write that into the brief. Now
  bees follows the change log in order: at each prompt and after each tool call, the agent is told which files
  another session changed that it hasn't heard about yet, with the tool and time, so it hears within its next step,
  even in the middle of a turn, and nothing is said twice. It's asked to mention it to the person in one line,
  re-read those files, and not count those changes as its own. Right after it edits a file another session changed
  in the last two hours, it's told so again. When two sessions changed files, the brief request asks whose changes
  are whose. When another session is in the middle of a turn (its prompt is logged and its reply isn't yet), the
  agent is told at its prompt that that tool is working right now, and on what, and to ask the person whether to wait
  if its task touches the same files (or, when it runs unattended and can't ask, to go ahead but re-read each of those
  files right before editing it and say in its final reply which changes it saw). Mid-turn notes add that the other
  session is still working, so its changes and test results may not be final; agents are asked to say what they
  replaced when they change something the other session just changed. `bees status` shows a `working:` line.
  Information only: nothing is blocked. Claude Code, Codex, Gemini CLI, Cursor and Antigravity get the
  note straight away; Kiro, which shows hook output only at prompts, at its next prompt.
- **`bees pr` lists each test command once.** Claude Code records add the agent's note on a command in brackets
  ("npm test (Run test suite)"), so the same command showed up several times under "Tests run". The note is now
  left out.

## 0.1.17 (2026-12-28)

- **Two tools in one repo: the second one ending no longer frees the repo.** With Codex open and Claude Code started
  in the same repo, Claude Code was warned that the work was open in Codex, but when it ended the lock was released
  and `bees status` showed the repo as free while Codex kept working, so a third tool got no warning. The lock now
  remembers the session it replaced while that one is still open, and gives the repo back to it when the newer
  session ends (if its tool is still running or it was active recently). Sessions that end out of order just leave
  the chain.

## 0.1.16 (2026-12-27)

- **`bees pr`: a pull request description from the handoff.** Prints Markdown that reviewers can read: a summary
  (where the work is, and spec progress), the files changed on this branch (from git, against the default branch;
  `--base` for another), the decisions, the rejected options, the open questions, and the test commands the agents
  ran. Secrets are masked as in the handoff. Prompts are left out unless you add `--prompts`, and the small
  "Handoff notes by AgentBees" line only appears with `--credit`. `--copy` also puts it on the clipboard. Plain
  Markdown, so it pastes the same into GitHub and GitLab.
- **Hooks keep working when the bees package changes.** An npm install wrote the resolved file of its own package
  (…/node_modules/@agentbees-cli/bees/dist/bees.js) into every tool's hooks and MCP settings, so replacing the
  free CLI with AgentBees Pro (or back) broke them all. bees now writes npm's `bin/bees` link, which whichever
  package is installed provides.
- **`bees init --codex` updates an outdated MCP entry.** It used to keep any existing `[mcp_servers.bees]` in
  `~/.codex/config.toml`, even one pointing at a file that no longer exists. An entry bees wrote is now updated to
  this bees (other settings in it are kept, with a backup); an entry you wrote yourself is still left alone.
- **An empty settings file counts as no settings yet.** Antigravity creates `mcp_config.json` empty, and
  `bees init` refused it as "not valid JSON". Broken JSON is still refused and left untouched.
- **An ended Codex session no longer shows as open.** Codex (like Kiro and Antigravity) sends no hook when a
  session ends, so `bees status` and the local dashboard said "Open now in Codex" after you quit. They now check
  whether that session's process is still running on this machine, and show the session as ended.
- **The local dashboard updates itself.** `bees ui` checks every few seconds while the page is open and redraws what
  changed: new events, conversations and facts, and sessions opening or ending. An event you opened stays open.
- **`bees status` outside a set-up folder says so.** In a folder without AgentBees (a home folder, a folder that
  isn't a repo) it showed an empty status; it now says AgentBees isn't set up there, exits 1, and creates nothing.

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
