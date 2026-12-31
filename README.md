<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/agentbees-logo-dark.png">
    <img src="assets/agentbees-icon.png" alt="AgentBees" width="120">
  </picture>
</p>

# AgentBees: switch AI coding tools without starting over

Start in one AI coding tool, continue in another. `bees` gives every new session the prompts, decisions and
spec progress from the last one, in **Claude Code**, **Codex**, **Kiro**, **Cursor**, **Gemini CLI**,
**Antigravity**, **Grok Build** and **OpenCode**, on this machine or any other. Works with AI-DLC, with Kiro specs, or with neither.

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE), and local: on one machine everything
stays in your repo, and `bees` makes no network calls. Free for personal use, education, research, non-profits and
government; use at work or for a business needs a commercial license (included with any paid AgentBees plan). AgentBees Pro, a paid add-on built on this core, adds sync across machines and teammates, the team board
and overlap warnings. How it works: [docs/how-it-works.md](docs/how-it-works.md).
What it records and what never leaves your machine: [PRIVACY.md](PRIVACY.md).

## Documentation

**[User guide](docs/guide.md)**: install, set up each tool, everyday use, switching tools, the local dashboard,
knowledge and search, troubleshooting. More in [docs/](docs/README.md).

**[Walkthrough](WALKTHROUGH.md)**: 20 screenshots of one real task that Claude Code starts and Codex finishes.
Try it yourself with the [demo repository](https://github.com/agentbees/agentbees-demo).

## Supported coding tools

| Tool | Where it works | Set up with | Status |
| --- | --- | --- | --- |
| Claude Code | terminal, desktop app, IDE extensions | `bees init`, or the plugin from [bees-marketplace](https://github.com/agentbees/bees-marketplace) | verified live |
| Codex | `codex` CLI | `bees init --codex` | verified live |
| Cursor | Cursor IDE, `agent` CLI | `bees init --cursor`, or the Cursor plugin | verified live |
| Grok Build | `grok` CLI, Grok Build desktop app | `bees init --grok` | verified live |
| Antigravity | desktop app, `agy` CLI | `bees init --agy` (installs the Antigravity plugin) | verified live |
| Kiro | Kiro IDE, `kiro-cli --v3` | `bees init --kiro` in each repo | verified live |
| OpenCode | desktop app, `opencode` terminal (2.x) | `bees init --opencode` | verified live (new in 0.1.28) |
| Gemini CLI | `gemini` CLI | `bees init --gemini` | built from its hook reference, not run live |

`bees init` finds the tools installed here and asks before setting them up. Run it again after installing another
tool: it adds only the new one. How each tool is handled: the "How it behaves in …" sections and the known limits
below.

## Install

One command, on any machine (no Node, Python or Java needed):

```bash
curl -fsSL https://agentbees.ai/install.sh | sh                 # macOS, Linux
```

```powershell
irm https://agentbees.ai/install.ps1 | iex                       # Windows
```

Or use the package manager you already have; each gives you the same `bees` command. AgentBees works in projects in
any language (Python, Java, Go, …): it reads your coding tools' hooks, not your code.

```bash
npm install -g @agentbees-cli/bees     # with Node 18 or newer
brew tap agentbees/bees https://github.com/agentbees/bees-releases && brew install bees    # Homebrew
scoop bucket add agentbees https://github.com/agentbees/bees-releases; scoop install agentbees/bees   # Windows, with Scoop
jbang app install bees@agentbees/bees-releases  # with JBang (Java)
```

Or download the standalone binary for your platform (macOS, Linux, Windows; no Node or Python needed) from the
[latest release](https://github.com/agentbees/bees-releases/releases/latest), check it against `SHA256SUMS`, and put it on
your PATH as `bees`.

Then turn AgentBees on in a repository (details and other levels in [Set up](#set-up)):

```bash
cd your-repo && bees init   # asks, finds your coding tools, sets them up
```

Run it before you open your coding tool: tools load the hooks when they start. The first time you open Codex, it
asks you to review the new hooks: choose **Trust all and continue**, or Codex won't receive the handoff.

## Set up

```bash
cd your-repo && bees init
```

`bees init` asks before it looks for Claude Code, Codex, Gemini CLI, Antigravity, Cursor, Kiro, Grok Build and OpenCode in this repository
(`.claude`, `.kiro`, ...) and your user folder. Then it lists what it found and the files it would change, and asks
again before setting them up. If you say no to either, nothing changes. Nothing it looks at leaves your computer.

**Installed another tool later? Run `bees init` again.** Tools already set up stay exactly as they are, the new one is
added, and it starts with the handoff already saved in the repository.

In scripts, use `bees init --yes`, or `bees init --only claude,codex` to choose the tools. Without a terminal and
without either, `bees init` sets up Claude Code in the repository and changes nothing for your user.

To turn on many repositories at once:

```bash
bees init --global --auto-enable    # every git repo turns on the first time a coding tool runs there
cd ~/work/product && bees init --workspace   # repos inside this folder share one handoff
```

### Install levels

| Level | What it means | How |
| --- | --- | --- |
| **Machine (your user)** | Hooks for each coding tool, installed once. They run in every folder but do nothing until AgentBees is on there | `bees init --global` (or per tool: `--codex`, `--gemini`, `--agy`, `--cursor`; the Claude Code plugin) |
| **Repository** | The "on" switch and the handoff: `.bees/` in the repo. One git repo is one handoff; every subfolder shares it, so monorepos work | `bees init` in the repo, or auto-enable |
| **Workspace** | Several repos in one folder share one handoff, conversations and knowledge (a repo with its own `.bees` keeps its own) | `bees init --workspace` in the parent folder |
| **Every repo** | Auto-enable turns on each git repo the first time a coding tool runs there; leave one out with `bees auto-enable ignore` | `bees init --global --auto-enable`, or `bees auto-enable on` |

Where each tool's hooks live: Claude Code in `~/.claude/settings.json` (with `--global`) or the repo's
`.claude/settings.local.json` (plain `bees init`); Codex in `~/.codex`; Gemini CLI in `~/.gemini/settings.json`;
Antigravity in `~/.gemini/config`; Cursor in `~/.cursor`. Kiro reads hooks only from each project, so
`bees init` adds them in each repo (its MCP server is per user); with auto-enable, repos that have `.kiro` get them too. When more than one set of Claude Code hooks exists,
the closest one acts: the repo's, then your user's, then the plugin's, so nothing is recorded twice. The
[user guide](docs/guide.md) walks through every tool, everyday use and troubleshooting.

Using the Claude Code plugin instead? In Claude Code run `/plugin marketplace add agentbees/bees-marketplace` and
`/plugin install agentbees@agentbees`. In the Claude desktop app: **Plugins → Add → Add marketplace**, enter
`agentbees/bees-marketplace` (or `https://github.com/agentbees/bees-marketplace`), click **Sync**, then install **AgentBees**. Then turn
each repo on with `bees init --no-claude --no-mcp` (or `npx @agentbees-cli/bees init --no-claude --no-mcp`, or use
auto-enable). The plugin stands aside where user or repo hooks exist. Details:
[plugins/claude-code](plugins/claude-code/README.md).

For Codex, `bees init` installs user-level hooks in `~/.codex/hooks.json` and the MCP
server in `~/.codex/config.toml` (AI-DLC owns the project's `.codex/hooks.json`). Then in Codex type
`/hooks`, press `t` to trust all, and `Esc`. See [plugins/codex](plugins/codex/README.md).

For Gemini CLI, add `--gemini` once: it merges the hooks and MCP server into `~/.gemini/settings.json`
(left untouched if that file has comments). See [plugins/gemini-cli](plugins/gemini-cli/README.md).

For Antigravity CLI (`agy`), add `--agy` once: it adds an `agentbees` entry to `~/.gemini/config/hooks.json`
and the MCP server to `~/.gemini/config/mcp_config.json`. See [plugins/antigravity](plugins/antigravity/README.md).

For Kiro (IDE 1.x, or Kiro CLI started with `kiro-cli --v3`), add `--kiro`: it writes `.kiro/hooks/agentbees.json`
beside AI-DLC's own hooks (git-ignored) and the MCP server to `~/.kiro/settings/mcp.json`. See [plugins/kiro](plugins/kiro/README.md).

For Cursor (IDE or `agent` CLI), add `--cursor`: it adds entries to `~/.cursor/hooks.json` and `~/.cursor/mcp.json`.
Restart Cursor afterwards. See [plugins/cursor](plugins/cursor/README.md).


## Commands

| Command | What it does |
| --- | --- |
| `bees init --global [--auto-enable] [--only <tools>]` | Set up every installed coding tool once for your user; `--auto-enable` turns on every git repo by itself |
| `bees init [--yes] [--only <tools>]` | Turn AgentBees on in this repo and set up the coding tools it finds; run it again to add a new tool |
| `bees init [--codex] [--gemini] [--agy] [--kiro] [--cursor]` | Claude Code plus the named tools, writing their hooks again |
| `bees init --workspace [--name <name>]` | Make this folder a workspace: the repos inside it share one handoff |
| `bees overlap [--staged] [--json]` | Files on this branch (or staged) that teammates are also changing on other branches (Pro and up) |
| `bees overlap --git-hook` | Add a pre-commit hook that warns about those files; it never blocks a commit (Pro) |
| `bees auto-enable on\|off\|status\|ignore` | Turn on every git repo automatically, or leave one out |
| `bees status` | Work item, AI-DLC stage, changes since the brief, lock owner; after a usage-limit stop, which installed tool could continue |
| `bees context [--full]` | Print what a new session would receive; `--full` lifts the size limit |
| `bees pr [--copy]` | A pull request description from the handoff, in Markdown: summary, files changed on the branch, decisions, rejected options, open questions and tests run. Secrets masked; prompts only with `--prompts`; a small "Handoff notes by AgentBees" line only with `--credit`; `--base <branch>` to compare with another branch |
| `bees handoff <tool> [--rebuild]` | Safe-point check, optional automatic brief, release the lock, next steps |
| `bees handoff <tool> --dry-run` | Exactly what that tool would receive, and what was trimmed, left out or masked |
| `bees handoff <tool> --open` | Start that tool here with the handoff loaded (its own documented command line) |
| `bees resume [tool]` | Where the work stopped (for example a usage limit), then continue it in another installed tool: pick one, or name it |
| `bees import --from <tool> [--latest\|--session <id>] [--dry-run]` | Bring in sessions from before AgentBees was set up, read-only (`claude-code`, `codex`, `gemini-cli`) |
| `bees export` | The handoff as JSON, in the published format ([schema/handoff-v1.schema.json](schema/handoff-v1.schema.json), [docs/handoff-format.md](docs/handoff-format.md)) |
| `bees stats [--json]` | How often work moved between tools and machines in this repo, read from the local log |
| `bees init --decisions` | Teach every tool to state decisions as `DECISION(id)` lines (a marked block in `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.kiro/steering/agentbees.md`) |
| `bees brief --rebuild` | Brief from AI-DLC state and the change log, keeping the agent's earlier notes |
| `bees brief --save` | Brief from JSON on stdin (`where`, `decisions`, `rejected`, `questions`, `next`). Agents without the bees MCP tools write the same JSON to `.bees/brief-draft.json` instead, and bees saves it |
| `bees search <words>` | Search the project knowledge, every archived conversation and the change log |
| `bees transcripts [<session>]` | List archived conversations, or print one in full (`--from N --limit N`) |
| `bees remember <category> "<fact>"` | Keep a lasting fact: `decision`, `rejected`, `architecture`, `convention`, `gotcha`, `fact`, `question` |
| `bees knowledge` | Print the project knowledge |
| `bees ui [--port N] [--open]` | Local AgentBees dashboard: events from every tool, work items, briefs, conversations, knowledge, search |
| `bees config [prompt-sharing on\|off]` | Show this repo's settings, or set whether prompt text syncs (your organization must allow it too: Organization page, Business and up) |
| `bees config switch-hint on\|off` | After a usage-limit stop, `bees status` suggests another installed tool (default on) |
| `bees login` | Optional free AgentBees account, no credit card: confirm a short code in the browser and this computer is signed in (Free: 1 computer; paid plans add more computers and sync, with the same sign-in). `bees whoami`, `bees logout` |
| `bees config telemetry on\|off` | Opt-in anonymous usage counts, one report a week (default off; see [PRIVACY.md](PRIVACY.md)) |
| `bees doctor` | Check hooks, MCP registration, sync settings and change-log hash chain |
| `bees doctor --live` | Also list which hook events each tool has really sent in this repo, and which it never has (read only) |
| `bees hook <tool> <Event>` | Hook entry point (`claude`, `codex`, `gemini`, `agy`, `kiro`, `cursor`) |
| `bees mcp [--plugin]` | Local MCP server: `bees_get_handoff`, `bees_save_handoff`, `bees_status`, `bees_remember`, `bees_get_knowledge`, `bees_search`, `bees_get_transcript` (`--plugin`: only in repos set up with `bees init`) |

## Prompts and AI-DLC decisions

Every prompt you send is recorded **in full** (secrets masked), and AI-DLC's own decisions (gate approvals and
rejections with your reply, answered questions, plan approvals, review verdicts, scope changes, learned rules) are
copied in full from its audit trail. The next agent sees them in the handoff; `bees context --full` shows
everything with no size limit.

## The handoff is always ready

Nothing has to run at the moment you switch: the hooks record as you work, so whenever a session ends, a tool
crashes or you move to another tool, machine or teammate, the handoff is already on disk.

| What is recorded | Claude Code | Codex | Gemini CLI | Cursor | Kiro | Antigravity CLI |
| --- | --- | --- | --- | --- | --- | --- |
| Your prompts | Yes | Yes | Yes | Yes | Yes | Yes |
| The agent's reply each turn | Yes | Yes | Yes | Yes (`afterAgentResponse`) | When Kiro sends it | Yes (transcript) |
| Task plan, as a checklist | `TodoWrite`, `TaskCreate`/`TaskUpdate` | `update_plan` | `write_todos` | todo tool | `todo_list` (Kiro CLI 2) | not documented |
| Your answers to its questions | `AskUserQuestion` | `request_user_input` | `ask_user` | not hookable yet | no question tool | `ask_question` (when answered) |
| `DECISION(id)` lines in replies | Yes | Yes | Yes | Yes | Yes | Yes |
| Files changed by shell commands | Turn end | Turn end | Turn end | Turn end | Turn end | Turn end |
| Compaction summary | `PostCompact` | `PostCompact` (rollout) | no summary sent | no summary sent | `PostCompact` (Kiro CLI 3.1+) | no event |
| Stopped on a usage limit or error | `StopFailure` | not sent | not sent | `stop` status error | not sent | `terminationReason` |

How each was checked: Claude Code and Kiro: live runs; all six: hook-payload tests (`test/parity.test.ts`) and the
end-to-end run in the AgentBees repo. Where a tool's documentation doesn't name a field, AgentBees reads it loosely
and records nothing rather than guessing.

**Workflow plans.** Besides the agent's own task list, the handoff carries the plan of the workflow you use, read from
its files and never changed:

| Workflow | What travels |
| --- | --- |
| AI-DLC | The stage checklist from `aidlc-state.md` (done, in progress, awaiting approval, revising, still to do), the step plan in progress (the newest `*-plan.md` with open steps, in the unit being built) with its next step, and the requirements and design documents to read. Each step checked off is logged once. |
| Kiro spec | `tasks.md` with the next task, plus `requirements.md` and `design.md` (in full when they fit). Each task checked off is logged once. |

On AgentBees Pro's board, each work item shows its progress: "AI-DLC: 15 of 22 stages · now functional-design · u2-access code-generation: 3 of 9 steps", or "Kiro spec items-api: 2 of 5 tasks · next: …".

`bees init --decisions` adds a short, marked block to each tool's instruction file asking the agent to state settled
decisions as `DECISION(id)`, `RATIONALE(id)` and `STATUS(id)` lines; text outside the block is never touched.
A short reply such as "yes, do it" is recorded with the request it answers.

## Nothing is lost: full conversations and project knowledge

Switch from Claude Code to Codex after two hours and Codex can reach everything that was said, not just a summary.

- **Full conversation archive.** At the end of every turn (and before the chat is condensed), bees copies what is
  new in the tool's own transcript into `.bees/transcripts/`: your messages, the agent's replies, its tool calls and
  short results, secrets masked. Claude Code, Codex, Gemini CLI, Antigravity CLI and Cursor hand their hooks a
  transcript file; Kiro doesn't, so its conversation is kept from your prompts and its last reply each turn. The
  archive stays on this machine (git-ignored). Turn it off with `"archiveTranscripts": false` in `.bees/config.json`.
- **Project knowledge.** Lasting facts in `.bees/knowledge/` (`KNOWLEDGE.md` for people, `entries.jsonl` as the
  record): decisions, rejected options, architecture, conventions, gotchas. It is filled from:
  - agents, with `bees_remember` (and `learnings` in `bees_save_handoff`);
  - every saved brief's decisions and rejected options;
  - **AI-DLC's audit trail**: gate approvals (with your reply), requested changes (as rejected options), answered
    questions, plan approvals, scope changes, review verdicts and learned rules (as conventions). Open questions
    and stage completions stay in the change log only;
  - **Kiro specs**: one entry per spec in `.kiro/specs/`, active or not, with its files, phase, task progress and
    the requirements and design headings, updated as tasks finish.
  It is committed to git (merged as a union), so it also reaches other machines and teammates, and it outlasts the
  work item: once an intent or spec is done, its decisions are still in front of every new session.
- **What the next tool sees.** Its session start carries the knowledge (within the size budget) and a list of the
  archived conversations. Two hours of chat doesn't fit in one context, so the rest is one call away:
  `bees_search` finds any detail in the knowledge, every conversation and the change log, and
  `bees_get_transcript` reads a conversation page by page.

## Local dashboard

```bash
bees ui --open
```

Opens the AgentBees dashboard for this repo in your browser: a timeline of events from every coding tool
(filter by tool, event type or words; click an event for the full prompt or decision), work items with their
AI-DLC stage or Kiro spec progress and latest brief, every archived conversation, the project knowledge, and
search across all of it. It runs on your machine only: it listens on `127.0.0.1`, needs the one-time link it
prints, reads `.bees/` without changing anything, and makes no outside requests.

![The AgentBees local dashboard: a timeline of events from Claude Code, Codex, Gemini CLI, Cursor and AI-DLC](assets/screenshots/timeline.png)

<details>
<summary>More screenshots: work items, conversations, knowledge, search</summary>

**Work items**: AI-DLC intents and Kiro specs with their stage or task progress and the latest brief.

![Work items](assets/screenshots/work-items.png)

**Conversations**: every archived session as a chat, here Codex continuing work started in Claude Code.

![Conversations](assets/screenshots/conversations.png)

**Knowledge**: lasting facts from agents, briefs, AI-DLC decisions and Kiro specs.

![Knowledge](assets/screenshots/knowledge.png)

**Search**: across the knowledge, every conversation and every event.

![Search](assets/screenshots/search.png)

</details>

## Without AI-DLC: Kiro specs

bees works with or without AI-DLC. Without it, a Kiro spec (`.kiro/specs/<feature>/` with `requirements.md`,
`design.md`, `tasks.md`) is the work item: the spec changed most recently is current, and each spec has its own
handoff. The spec travels as knowledge: the handoff opens with
`Kiro spec items-api · Tasks · 2 of 5 tasks done · next: 2. …`, then the task list (next task marked) and the full
requirements and design. When they do not fit, their headings and file paths are given instead (`--full` shows
all). Edits to the spec files and newly checked tasks are logged as they happen, whichever tool made them. With
neither AI-DLC nor a Kiro spec, work goes under a `default` work item. AI-DLC wins when both are present.

Every tool supports all three kinds of project (tested for each, through its own hook payloads and output):

| Tool | With AI-DLC | Kiro spec, no AI-DLC | Neither |
| --- | --- | --- | --- |
| Claude Code | Yes (live) | Yes (live) | Yes |
| Codex | Yes | Yes | Yes |
| Gemini CLI | Yes | Yes | Yes |
| Antigravity CLI | Yes | Yes | Yes |
| Kiro | Yes (live) | Yes | Yes |
| Cursor | Yes | Yes | Yes |

"Live" means verified in a real session of that tool; the rest is covered by tests that drive each tool's
documented hook payloads.

## Team sync (AgentBees Pro)

These commands come with **AgentBees Pro**, a paid build of `bees` with the Pro features added through the
[extension API](docs/extensions.md) (see [agentbees.ai](https://agentbees.ai)). Without Pro, `bees` explains where to get them.

```bash
bees login --api <url> --token <token>   # turns sync on for this repo
bees sync                                # push this machine's changes, pull other machines' work
bees board                               # the team's work items across repos
```

Once logged in, hooks download other machines' newest brief and later changes at session start (waiting at
most 3 seconds, never blocking if the server is down), upload in the background after changes, and upload at
the end of each turn and session. The handoff marks work from other machines, and warns when the same work is
open on another machine. Prompt text is withheld unless both the repo (`"syncPromptText": true`) and the org
allow it. The token lives in `~/.config/bees/credentials.json` (mode 600), never in the repo. Sync uses the
AgentBees cloud service ([agentbees.ai](https://agentbees.ai)). Exactly what Pro sends and receives is documented
in [docs/sync-protocol.md](docs/sync-protocol.md), so you can review it.

Each machine is activated the first time it runs `bees login`, and shows under Machines in the dashboard
with the tools used from it. Name it with `BEES_MACHINE_NAME` (default: the host name). The same work
continues on any activated machine, in any of the six tools; the handoff says when it is still open on
another of your machines, by name. A machine deactivated in the dashboard stops syncing but keeps its
local handoff.

### Overlap warnings: before two branches collide

When a teammate (or you, on another machine) has changed a file recently on another branch, AgentBees says so
before you commit, not after a painful merge:

- **While the agent works:** the moment Claude Code edits such a file, the agent is told who changed it, on which
  branch, with which tool and how long ago, and passes it on to you (once per file per session).
- **At session start, in every tool:** the handoff lists this branch's files that others are also changing.
- **Before a commit:** `bees overlap --git-hook` adds a pre-commit hook that prints the same list for the staged
  files. It never blocks the commit.
- **Any time:** `bees overlap` (this branch's files) or `bees overlap --staged`.

```text
AgentBees: 1 file(s) on feat/search are also being changed elsewhere. Check with them (or pull their changes) before you commit:
  src/items.ts
      Pat on pat-laptop (branch feat/payments, Codex, 30 min ago)
```

Overlap warnings use team sync (Pro and up). AgentBees cloud works out who changed which files on which branch,
from the change records your team already syncs (paths, branches, tools and times only, never file contents).
Changes from the last 14 days count. The pre-commit hook is added with `bees overlap --git-hook`.

## Cloud sessions (Claude Code on the web and other CI-style machines)

A fresh cloud VM has no `bees login`. Set environment variables instead; they take priority over a saved login:

| Variable | Value |
| --- | --- |
| `BEES_API` | The AgentBees API URL. Setting it turns sync on for the session |
| `BEES_TOKEN` | A CLI token from the dashboard (Settings). Leave it unset when a network proxy adds the `Authorization: Bearer` header for the API host, as claude.ai network secrets do: then the token never appears in the session |
| `BEES_MACHINE_ID` | A fixed id such as `claude-cloud`, so every fresh VM counts as one machine instead of a new one each session |
| `BEES_MACHINE_NAME` | Optional display name, such as `Claude Code on the web` |
| `BEES_SYNC=off` | Turns sync off even when `BEES_API` is set |

In Claude Code on the web: put `BEES_API`, `BEES_MACHINE_ID` and `BEES_MACHINE_NAME` in the environment's
variables, add the token as a **network secret** (Bearer) for the API host rather than as `BEES_TOKEN`, and
allow that host in the environment's network access. With environment credentials, bees keeps the repo id in
memory and never writes it into `.bees/config.json`, so the clone stays clean. `bees doctor` shows the
setting in use.

## How it behaves in Claude Code

| Event | Behaviour |
| --- | --- |
| SessionStart | Injects the brief plus every change since (about 2,000 tokens max), warns if another live session holds the work, takes the lock |
| PostToolUse | Appends one change record for edits, shell commands, sub-agents and MCP tools; skips read-only tools; masks secrets; about 70 ms |
| PreCompact | Logs the condense; the brief is injected again when the session restarts after it |
| Stop | Once 25 changes are unbriefed (5 before the first brief), asks the agent once to call `bees_save_handoff` |
| SessionEnd | Logs the end, releases the lock, rebuilds a brief if none exists (with the task list; prompts stay in the local log, and the next session on this machine still gets them) |

Hooks never fail the tool call: errors go to `.bees/bees.log` and the hook exits 0.

## How it behaves in Codex

Same as Claude Code, with these differences: file edits are read from `apply_patch` (paths from
the patch text), plan steps, questions and `spawn_agent` sub-agents are logged, a repeated
delivery is ignored, and since Codex has no SessionEnd, the next Codex session on the machine
closes the previous one (logs its end, releases its lock, rebuilds a brief if none exists).

## How it behaves in Gemini CLI

For teams that still run Gemini CLI on a Standard or Enterprise license, an API key or Vertex AI; personal
accounts now use [Antigravity CLI](#how-it-behaves-in-antigravity-cli).

Same core, mapped to Gemini's events: `SessionStart` injects the handoff, `AfterTool` logs
`write_file` / `replace` edits, `run_shell_command`, todo steps and questions, `AfterAgent` asks for a
brief with `decision: deny`, and `SessionEnd` closes the session. Gemini has no compact session
start, so after `PreCompress` the handoff is re-sent once with the next prompt (`BeforeAgent`).

## How it behaves in Antigravity CLI

`SessionStart` injects the handoff as a system message (`injectSteps`), `PostToolUse` logs `write_file` /
`edit_file` and `run_command` from the `toolCall` object (PascalCase args such as `Path`, `CommandLine`),
and `Stop` asks for a brief with `decision: "continue"`. agy has no session end or compression event,
so a new agy conversation closes the previous one, and the handoff is not re-sent after a condense.

## How it behaves in Kiro

Kiro passes a hook's plain stdout to the agent only at `SessionStart` and `UserPromptSubmit`, so the
handoff is printed as text there, and Kiro IDE (which may skip `SessionStart`) gets it on a chat's first
prompt. Later prompts carry a one-line reminder when the brief is due. `PostToolUse` reads the written
path from the result text when Kiro leaves the input empty. `Stop` cannot block in Kiro IDE, so it only
keeps an automatic brief on disk. Kiro has no session end: the next Kiro session closes the previous one.

## How it behaves in Cursor

`sessionStart` adds the handoff as `additional_context`; `postToolUse` and `postToolUseFailure` log `Write` /
`Edit` / `StrReplace`, `Shell` and `Task` calls; `stop` cannot block in Cursor, so when the brief is due it sends
one `followup_message` (`loop_limit: 1`); `sessionEnd` closes the session.

## How it behaves in OpenCode

`bees init --opencode` writes one plugin file, `~/.config/opencode/plugins/agentbees/index.js`, which the OpenCode
desktop app and the `opencode` terminal load at startup (OpenCode 2.x). The plugin adds the bees MCP server, sends
the person's prompts, changing tool calls (`write`, `edit`, `bash`, `task`, and code-mode `execute` scripts that call
other tools), the reply and the end of each turn to
`bees hook opencode`, and puts the handoff in the system prompt of every model request of the session, with notes
about other sessions' changes for the current turn. OpenCode can't keep the agent going after a turn, so when the
brief is due the reminder reaches the agent with the next prompt. OpenCode keeps a session after its window closes, so
it can be resumed, and reports no end until the session is deleted or OpenCode stops: an OpenCode session therefore
holds the repo only while it is working, from each prompt to the end of that turn.

## Known limits (v0.1.28)

- Active intent is the AI-DLC intent whose `aidlc-state.md` changed last (override with `BEES_INTENT`).
- AI-DLC state is read best-effort from `aidlc-state.md` field names; review detection uses the `Status` field.
- Writes to the log take a short lock, so hooks that fire at the same moment don't clash; if the lock is held for more than 3 seconds the write goes ahead without it.
- Codex support is verified live (codex-cli 0.151): session start with the handoff, prompts, file edits, task list, replies and decisions all arrive. Compaction events (PreCompact, PostCompact) have not been seen live yet.
- Codex, Kiro and Antigravity send no hook when a session ends, so bees closes a session when the next one starts. It checks first whether the older session's tool process is still running (two terminals on one repo), and leaves it open if so. On Windows, or where the process can't be found, the older session is closed as before.
- Gemini CLI support is built from its published hook reference and not run live: Google moved personal accounts to Antigravity CLI, and Gemini CLI's Google sign-in now refuses them, so a live test needs a Standard or Enterprise license, an API key or Vertex AI. The extension's `hooks/hooks.json` shape is unconfirmed. Individual developers should use Antigravity CLI, which is verified.
- Antigravity CLI is verified in a live agy 1.6.1 session, with the hooks in the repo's own `.agents/hooks.json`; the user-level `~/.gemini/config/hooks.json` that `bees init --agy` writes uses the same entry but has not been run live.
- Kiro support is verified live in Kiro IDE (handoff delivered on the first prompt, changes logged, double start fixed); Kiro CLI on the v3 engine is verified live too (kiro-cli 2.35, `kiro-cli --v3`): session start, prompts, file edits, commands, the reply and decisions arrive; the reply is read from Kiro's own session file, since its Stop hook doesn't carry it. Kiro runs the hooks only in a trusted folder: trust it, then reload the window.
- Cursor is verified in a live cursor-agent 2026.12.15 session, with the hooks in the repo's own `.cursor/hooks.json`: session start, prompts, file edits, commands, the to-do list (read from Cursor's transcript, since its to-do tool sends no hook), the reply and decisions. The user-level `~/.cursor/hooks.json` that `bees init --cursor` writes has not been run live. Cursor also runs Claude Code plugin hooks (Third-Party Imports); bees records those as Cursor, and only when Cursor has no bees hooks of its own.
- OpenCode is verified live with OpenCode 2.7.0 on macOS, in the desktop app and with `opencode run`: the handoff in the system prompt, the bees MCP tools, prompts, file edits, the reply and the session end. A session is recorded as ended only when it is deleted or OpenCode stops; it holds the repo only during a turn. Not yet run on Windows. OpenCode 1.x plugins use another API and are not supported.
- `.mcp.json` and `settings.local.json` hold this machine's absolute path to `bees`; use the plugin to share a setup.
- Archived conversations stay on the machine they were recorded on; cloud sync (Pro) does not carry them yet. The project knowledge travels through git.
- Cursor transcript files are read by a format-tolerant parser (its entry shapes are not documented); Kiro conversations hold prompts and final replies, not tool calls.

## Uninstall

Remove the hooks first (`bees init` added them to `.claude/settings.local.json`, `.mcp.json` and, for other tools,
their own settings), run `bees logout` if you used the cloud, then uninstall with the tool you installed with:
`rm ~/.local/bin/bees` (install script on macOS or Linux), `npm uninstall -g @agentbees-cli/bees`,
`brew uninstall bees`, `scoop uninstall bees` or `jbang app uninstall bees`. Installed with the script on Windows?
In PowerShell:

```powershell
Remove-Item "$env:LOCALAPPDATA\Programs\AgentBees" -Recurse -Force
$p = [Environment]::GetEnvironmentVariable('Path','User'); [Environment]::SetEnvironmentVariable('Path', (($p -split ';') | Where-Object { $_ -and $_ -notlike '*\Programs\AgentBees\bin*' }) -join ';', 'User')
```

Then open a new terminal: `bees --version` should no longer be found. Step by step, file by file:
[user guide, section 13](docs/guide.md#13-turn-it-off-or-uninstall).

## Feedback and bug reports

Open an issue in this repository: <https://github.com/agentbees/bees-releases/issues>. Report security problems privately: [SECURITY.md](SECURITY.md). Changes in each release: [CHANGELOG.md](CHANGELOG.md).

## License

bees is **free for personal use, education and research** under the [PolyForm Noncommercial License 1.0.0](LICENSE), a standard license from
the [PolyForm Project](https://polyformproject.org/licenses/noncommercial/1.0.0). In short:

| Use | Allowed? |
| --- | --- |
| Personal use: your own projects, study, hobby work, research and experiments with no commercial purpose | ✅ Free |
| Schools, universities and other educational institutions, public research organizations, charities, and government institutions | ✅ Free |
| At work, for a business, for paid client work, or in a product or service | Needs a commercial license from AgentBees, included with any paid plan ([agentbees.ai](https://agentbees.ai)) |

You may use, change and share bees for these noncommercial purposes, as long as everyone who gets a copy also
gets the license and its `Required Notice` line. The license text is what counts; this table is only a summary.
It is not an open-source license, because commercial use is not included.

AgentBees Pro (sync across machines and teammates, the team board, overlap warnings) is a separate, paid product
built on this core through the [extension API](docs/extensions.md). Anyone can build their own extensions the
same way.

"AgentBees", "bees" as the name of this tool, and the AgentBees logo are trademarks of AgentBees and are not
licensed under the PolyForm Noncommercial License: modified versions must use a different name and logo. See
[TRADEMARKS.md](TRADEMARKS.md).
