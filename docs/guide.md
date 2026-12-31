# AgentBees user guide

AgentBees lets you switch between AI coding tools (Claude Code, Codex, Cursor, Grok Build, Antigravity, Kiro,
OpenCode and Gemini CLI) without starting over. Every new session, in any of them, starts with what the last one did: your
prompts, the decisions made, the AI-DLC stage or Kiro spec progress, and the next step. Nothing earlier is lost:
the full conversations and the project's lasting knowledge stay searchable.

This guide covers installing, setting up each tool, everyday use, the local dashboard, and fixing problems.

- [1. Install](#1-install)
- [2. Turn it on (per machine, repository, workspace)](#2-turn-it-on)
- [3. Set up each coding tool](#3-set-up-each-coding-tool)
- [4. Everyday use](#4-everyday-use)
- [5. Switching tools](#5-switching-tools)
- [6. The local dashboard](#6-the-local-dashboard)
- [7. Project knowledge and search](#7-project-knowledge-and-search)
- [8. With AI-DLC or Kiro specs](#8-with-ai-dlc-or-kiro-specs)
- [9. What goes in git](#9-what-goes-in-git)
- [10. Settings](#10-settings)
- [11. Several machines and teams (paid)](#11-several-machines-and-teams-paid)
- [12. Troubleshooting](#12-troubleshooting)
- [13. Turn it off or uninstall](#13-turn-it-off-or-uninstall)

## 1. Install

Pick whichever fits your machine; each gives you the same `bees` command. Your projects can be in any
language: AgentBees reads your coding tools' hooks, not your code.

| You have | Install with |
| --- | --- |
| Anything (macOS, Linux) | `curl -fsSL https://agentbees.ai/install.sh \| sh` |
| Anything (Windows) | `irm https://agentbees.ai/install.ps1 \| iex` |
| Node 18 or newer | `npm install -g @agentbees-cli/bees` |
| Homebrew (macOS or Linux) | `brew tap agentbees/bees https://github.com/agentbees/bees-releases && brew install bees` |
| Java, with JBang | `jbang app install bees@agentbees/bees-releases` |
| Windows, with Scoop | `scoop bucket add agentbees https://github.com/agentbees/bees-releases; scoop install agentbees/bees` |
| Or by hand | The standalone binary from the [latest release](https://github.com/agentbees/bees-releases/releases/latest) |

**Install script:** it downloads the standalone binary for your machine from the latest GitHub release, checks it
against `SHA256SUMS`, and installs it as `~/.local/bin/bees` (Windows: `%LOCALAPPDATA%\Programs\AgentBees\bin`,
added to your user PATH). Run it again to upgrade. Set `BEES_VERSION=0.1.8` for a specific version or
`BEES_INSTALL_DIR` for another folder. Read it first if you like: [install.sh](../install.sh),
[install.ps1](../install.ps1). (`agentbees.ai/install.sh` and `agentbees.ai/install.ps1` redirect to those files in
this repository; `https://raw.githubusercontent.com/agentbees/bees-releases/main/install.sh` works too.)

**Standalone binary:** download the file for your platform (`bees-darwin-arm64` for Apple Silicon Macs,
`bees-darwin-x64` for Intel Macs, `bees-linux-x64`, `bees-linux-arm64`, `bees-windows-x64.exe`), check it against
`SHA256SUMS` (`shasum -a 256 -c SHA256SUMS --ignore-missing`), rename it to `bees` (`bees.exe` on Windows), make it
executable (`chmod +x bees`) and move it to a folder on your PATH.

**JBang:** the `bees` command is a small Java launcher. On first run it downloads the standalone binary for your
platform from the GitHub release, checks it against `SHA256SUMS`, and keeps it in `~/.agentbees/bin`. Hooks call
that binary directly, so your coding tools don't start Java on every event. On macOS, a binary downloaded with a browser may
be blocked the first time: allow it in System Settings → Privacy & Security, or download it with `curl`.

Check the install with `bees --version`.

**Claude Code users** can install the plugin instead of (or as well as) the npm package. In Claude Code:

```
/plugin marketplace add agentbees/bees-marketplace
/plugin install agentbees@agentbees
```

In the Claude desktop app: **Plugins → Add → Add marketplace**, enter `agentbees/bees-marketplace` (or
`https://github.com/agentbees/bees-marketplace`), click **Sync**, then install **AgentBees**. Restart Claude Code after
installing.

The plugin is active only in repositories you turn on (next step); everywhere else it does nothing. With the
plugin, turn a repository on with `npx @agentbees-cli/bees init --no-claude --no-mcp`: the plugin already
provides the Claude Code hooks and MCP server.

## 2. Turn it on

AgentBees has two parts: **hooks** in your coding tools, set up once per machine, and an **on switch** per
repository (`.bees/`), where the handoff is kept. Hooks do nothing in folders where AgentBees is off.

### Turn on a repository

```bash
cd your-repo
bees init
```

`bees init` asks before it looks for your coding tools, then lists the files it would change and asks again:

```
bees will look for your coding tools in this repo and your user folder.
It only checks whether their folders and commands exist and reads their hook settings. Nothing leaves this computer.
Look for coding tools? [Y/n]

Found 3 coding tools:
  Claude Code  .claude/settings.local.json, .mcp.json (this repo)
  Codex        ~/.codex/hooks.json, config.toml (your user)
  Kiro         .kiro/hooks/agentbees.json (this repo), ~/.kiro/settings/mcp.json (your user)

Set up Claude Code, Codex, Kiro? [Y/n]
```

Yes to both creates `.bees/` (settings and the handoff), adds its private parts to `.gitignore`, and sets up
each tool; your own settings in those files are kept. No to either changes nothing. Claude Code asks you once to
approve the MCP server.

**Adding a tool later:** install it, then run `bees init` again. Tools already set up stay exactly as they are,
the new one is added, and its first session starts with the handoff already saved in the repository. `bees init`
never reads a tool's earlier sessions; if you want the last one from Claude Code, Codex or Gemini CLI in the
handoff, run `bees import --from codex --latest` (or `claude-code`, `gemini-cli`).

`--yes` answers both questions and `--only claude,codex` chooses the tools. In a script with neither, `bees
init` sets up Claude Code in the repository and changes nothing for your user.

One git repository is one handoff. Every subfolder of it shares that handoff, so a monorepo works as one project;
inside it, each AI-DLC intent or Kiro spec is its own work item.

### Or: set up your coding tools for every repository

```bash
bees init --global
```

This finds the coding tools you have installed and sets each one up for your user: Claude Code (hooks in
`~/.claude/settings.json`, and the `bees` MCP server through `claude mcp add --scope user`), Codex, Gemini CLI,
Antigravity, Cursor, Grok Build, OpenCode, and Kiro's MCP server. Tools it doesn't find are listed as skipped; install them and run it
again. `--only claude,codex` limits it to some tools.

Then run `bees init` in each repository, or turn them all on:

### Or: turn on every git repository automatically

```bash
bees auto-enable on          # or: bees init --global --auto-enable
```

Every git repository then turns on by itself the first time a coding tool runs in it, with Kiro's hooks where it
has a `.kiro` folder (folders that aren't git repositories, and your home folder, never do). Leave one
repository out with `bees auto-enable ignore` inside it, check with `bees auto-enable status`, and stop with
`bees auto-enable off` (repositories already on stay on).

### Or: share one handoff across several repositories

When one piece of work spans several repositories (an API and a web app, say), keep them in one folder and make it
a workspace:

```bash
cd ~/work/product            # holds api/, web/, …
bees init --workspace --name product
```

Every repository inside it that has no `.bees` of its own now shares the workspace's handoff, conversations and
knowledge (file paths in the change log start with the repository's folder, like `api/src/routes.ts`). A
repository that has its own `.bees` keeps its own handoff. Workspaces need the tool hooks from
`bees init --global`. For cloud sync, use the same `--name` on every machine. The workspace folder is usually
not a git repository, so its brief and knowledge aren't committed anywhere.

Check where you are with `bees status` (it names the workspace, if any) and `bees doctor`.

## 3. Set up each coding tool

`bees init` covers every tool it finds. To set up one tool, or write its hooks again, add its flag:

| Tool | Level | Command | Then |
| --- | --- | --- | --- |
| Claude Code | Your user, or one repo | `bees init --global --only claude`, or plain `bees init` for one repo | Approve the `bees` MCP server when Claude Code asks |
| Codex | Your user | `bees init --codex` | In Codex: type `/hooks`, press `t` to trust all, then `Esc` |
| Gemini CLI | Your user | `bees init --gemini` | Nothing; restart Gemini CLI if it is open |
| Antigravity (desktop app and `agy`) | Your user | `bees init --agy` | Restart Antigravity; check Plugins → Installed shows AgentBees |
| Kiro (IDE, or `kiro-cli --v3`) | Each repo (MCP server: your user) | `bees init --kiro` in each repo | Trust the folder in Kiro, then reload the window |
| Cursor (IDE or `agent` CLI) | Your user | `bees init --cursor` | Restart Cursor |
| Grok Build (`grok` CLI and desktop app) | Your user | `bees init --grok` | Restart Grok Build; in the desktop app, send `/hooks-trust` once in a chat on the project |
| OpenCode (desktop app and `opencode`, 2.x) | Your user | `bees init --opencode` | Restart OpenCode (desktop app, or quit `opencode`) |

If Claude Code has more than one set of AgentBees hooks (a repo's, your user's, the plugin's), only the closest one
acts: the repo's, then your user's, then the plugin's. Details for each tool: [plugins/](../plugins/).

## 4. Everyday use

Mostly you do nothing: just work in your coding tool. Behind the scenes:

1. **When a session starts**, the agent receives the handoff: the latest brief, every change since, your
   prompts, decisions, the project knowledge, and a list of earlier conversations.
2. **While you work**, each prompt, file edit, command and decision is added to the work item's change log.
3. **At the end of each turn**, the conversation is archived, and when enough has changed the agent is asked to
   save a short brief: where things stand, decisions, rejected options, open questions, next step.

Useful commands:

```bash
bees status                 # the work item, stage, changes since the brief, who has it open
bees context                # exactly what a new session would receive
bees context --full         # the same, with no size limit
bees ui --open              # the local dashboard (section 6)
```

## 5. Switching tools

Want to continue in Codex? Open it in the same repository and keep going: its first message already has the
handoff. Nothing to copy or paste.

If you want a clean hand-over point first:

```bash
bees handoff codex          # or claude-code, gemini-cli, antigravity, kiro, cursor
```

It checks it's a safe point, writes a brief if the agent didn't, releases the lock and tells you what to do in
the next tool. If the same work is still open in another tool, the new session is warned so two agents don't
edit the same files.

## 6. The local dashboard

```bash
bees ui --open
```

Opens the AgentBees dashboard for the current repository in your browser. It runs only on your machine
(`127.0.0.1`), needs the one-time link the command prints, reads `.bees/` without changing anything, and makes
no outside requests. Stop it with Ctrl-C. Use `--port 8800` for a fixed port.

**Timeline**: every event from every tool, newest first. Filter by tool, event type or words; click an event for
the full prompt, decision or file list.

![Timeline](../assets/screenshots/timeline.png)

**Work items**: each AI-DLC intent or Kiro spec, with its stage or task progress, the tools used and the latest
brief.

![Work items](../assets/screenshots/work-items.png)

**Conversations**: every archived session, as a chat: your messages, the agent's replies and its tool calls.

![Conversations](../assets/screenshots/conversations.png)

**Knowledge**: the lasting facts kept from every tool's sessions (section 7).

![Knowledge](../assets/screenshots/knowledge.png)

**Search**: across the knowledge, every conversation and every event.

![Search](../assets/screenshots/search.png)

Each tab has its own link to share or bookmark: `#items`, `#conversations`, `#knowledge`, `#search=words`.

The **Enterprise** button in the top bar opens [agentbees.ai](https://agentbees.ai) in a new tab, for plans with several
machines, teams and single sign-on. It's an ordinary link: nothing is sent until you click it, and it doesn't
pass on the dashboard's address.

## 7. Project knowledge and search

The project knowledge (`.bees/knowledge/`) holds facts every later session should know: decisions and why,
rejected options, how the architecture works, conventions and gotchas. It fills itself from:

- agents, with the `bees_remember` tool (Claude and the others are told about it at session start);
- every saved brief's decisions and rejected options;
- AI-DLC's audit trail: approvals with your reply, requested changes, answered questions, learned rules;
- Kiro specs: one entry per spec, kept current as tasks finish.

You can add or read facts yourself:

```bash
bees remember convention "Money is integer cents; format only at the edge"
bees remember gotcha "Stripe webhooks need the raw request body" "Verify before parsing JSON."
bees knowledge              # print it all (also in .bees/knowledge/KNOWLEDGE.md)
```

Categories: `decision`, `rejected`, `architecture`, `convention`, `gotcha`, `fact`, `question`.

Search everything earlier sessions left:

```bash
bees search refund webhook
bees transcripts                         # list archived conversations
bees transcripts <session> --from 40     # read one, from message 40
```

Agents do the same with the `bees_search` and `bees_get_transcript` tools, so the next tool can find a detail
that didn't fit in the handoff.

## 8. With AI-DLC or Kiro specs

AgentBees works with AI-DLC, with Kiro specs, or with neither. It picks the work item automatically:

1. **AI-DLC** set up: the intent you're working on. The handoff carries the phase and stage, every gate
   approval and rejection with your reply, and tells the next tool to run `/aidlc` to resume.
2. **Kiro spec**, no AI-DLC: the spec changed most recently. The handoff carries its requirements, design and
   tasks, with the next task marked; tasks checked off are logged by whichever tool did them.
3. **Neither**: one `default` work item for the repository.

Force a choice with `BEES_INTENT=<intent id>` or `BEES_SPEC=<spec name>`.

## 9. What goes in git

| Path | In git? | Why |
| --- | --- | --- |
| `.bees/config.json` | Yes | Shared settings |
| `.bees/handoffs/*/latest.md` | Yes | The brief: teammates and other clones see where work stands |
| `.bees/knowledge/` | Yes | Lasting facts for everyone; merges cleanly (`merge=union`) |
| `.bees/handoffs/*/events.jsonl` | No | The detailed change log stays on your machine |
| `.bees/transcripts/` | No | Full conversations stay on your machine |

`bees init` writes these rules into `.gitignore` and `.gitattributes`. What is recorded and what leaves your
machine: [PRIVACY.md](../PRIVACY.md).

## 10. Settings

In `.bees/config.json`:

| Setting | Default | What it does |
| --- | --- | --- |
| `archiveTranscripts` | `true` | Keep full conversations in `.bees/transcripts/` |
| `contextBudgetChars` | `8000` | Size of the handoff given at session start (about 4 characters per token) |
| `stopBriefThreshold` | `25` | Ask the agent for a brief once this many changes aren't in one; `0` turns it off |
| `syncPromptText` | `false` | With sync, also upload your prompts' text |

## 11. Several machines and teams (paid)

Everything above is local, and free for personal use, education and research (PolyForm Noncommercial; at work it
needs a commercial license, included
with any paid plan; see [LICENSE](../LICENSE)). To continue the same work on another machine, or hand over to a teammate,
**AgentBees Pro** (a paid build of `bees`, from [agentbees.ai](https://agentbees.ai)) adds cloud sync, a hosted team
dashboard and overlap warnings. Without it, these commands tell you where to get it:

```bash
bees login --api https://app.agentbees.ai --token <token from the dashboard>
bees sync
bees board                  # the team's work items across repositories
```

Plans: [agentbees.ai](https://agentbees.ai). How sync works and exactly what it sends:
[sync-protocol.md](sync-protocol.md).

### Overlap warnings

With team sync, AgentBees also warns when a file you're changing was changed recently by someone else, or by you
on another machine, on another branch, so you can talk before the merge:

- the agent hears about it the moment Claude Code edits such a file, and tells you (once per file per session);
- every tool's session-start handoff has a **Possible merge conflicts** section for this branch's files;
- `bees overlap` lists them any time (`--staged` for the next commit, `--json` for scripts);
- `bees overlap --git-hook` adds a pre-commit hook that prints the list before each commit and never blocks it
  (an existing pre-commit hook is left alone; the command tells you the line to add).

Same branch counts too when it's someone else's change (pull before you push). Changes from the last 14 days count.

## 12. Troubleshooting

Start with `bees doctor`: it checks the hooks, the MCP server, settings and the change log's integrity.

| Problem | Fix |
| --- | --- |
| The new session didn't get the handoff | Run `bees doctor` in that repo. For Codex, trust the hooks (`/hooks`, `t`). For Kiro, trust the folder and reload. Restart the tool after `bees init`. |
| "AgentBees is not turned on in this repo" | Run `bees init` in the repository. |
| The handoff is too long or too short | Change `contextBudgetChars` in `.bees/config.json`. |
| A detail is missing from the handoff | Ask the agent to use `bees_search`, or run `bees search <words>`. |
| No conversations in the dashboard | Conversations are archived at the end of each turn; check `archiveTranscripts` is not `false`. |
| Something else | `.bees/bees.log` has the errors hooks hit (they never stop your tool). Open an issue with `bees doctor` output. |

## 13. Turn it off or uninstall

Do these in order. Remove the hooks **before** removing the `bees` command: hooks that point at a missing
command make your coding tools show errors on every event.

### Turn it off in one repository

1. In `.claude/settings.local.json`, delete the hook entries whose command contains `bees hook`.
2. In `.mcp.json`, delete the `bees` server.
3. Delete `.kiro/hooks/agentbees.json` if it exists.
4. Delete `.bees/` if you don't want the history. (`.bees/knowledge/` and the brief may also be in git: remove them
   with a normal commit if you want them gone for the team too.)
5. Optional: remove the lines `bees init` added to `.gitignore` (`.bees/…`) and `.gitattributes`
   (`.bees/knowledge/entries.jsonl merge=union`).

To keep AgentBees but stop recording conversations only, set `"archiveTranscripts": false` in `.bees/config.json`.

### Remove the hooks from each coding tool

These are per user, not per repository; they do nothing in repositories without AgentBees, but remove them before
uninstalling. In each file, delete only the AgentBees entries (commands containing `bees hook`, names starting
with `agentbees`, or the `bees` MCP server) and keep everything else.

| Tool | Files |
| --- | --- |
| Claude Code | Per repository (above); with `bees init --global`, the hooks ending in `--user` in `~/.claude/settings.json` and `claude mcp remove --scope user bees`; with the plugin, `/plugin uninstall agentbees` |
| Codex | `~/.codex/hooks.json`, and the `[mcp_servers.bees]` section in `~/.codex/config.toml` |
| Gemini CLI | `~/.gemini/settings.json` (hooks named `agentbees-…` and the `bees` MCP server) |
| Antigravity | The plugin folder `~/.gemini/config/plugins/agentbees/` (earlier versions: the `agentbees` entry in `~/.gemini/config/hooks.json` and `bees` in `~/.gemini/config/mcp_config.json`) |
| Kiro | `.kiro/hooks/agentbees.json` in each repository, and `bees` in `~/.kiro/settings/mcp.json` |
| Cursor | `~/.cursor/hooks.json`, and `bees` in `~/.cursor/mcp.json` |
| Grok Build | The plugin folder `~/.agentbees/grok-plugin/` (run `grok plugin uninstall agentbees` first), and the Cursor files above for the desktop app |
| OpenCode | The plugin folder `~/.config/opencode/plugins/agentbees/` |

`bees init` saved a backup next to files it changed the first time (for example `settings.json.bees-backup`),
if you'd rather restore that.

### Stop auto-enable and workspaces

Run `bees auto-enable off` (settings in `~/.config/bees/settings.json`; delete that file to reset). A workspace is
just its folder's `.bees/`: delete it, and the repositories inside go back to their own handoffs.

### Disconnect from AgentBees cloud (paid plans)

Run `bees logout` on each machine. It deletes the saved token (`~/.config/bees/credentials.json`). On machines that
used environment variables instead, remove `BEES_API` and `BEES_TOKEN`. To revoke the token everywhere, delete it in
the dashboard under **Settings → CLI tokens**.

### Uninstall the bees command

Use the same tool you installed with:

| Installed with | Uninstall with |
| --- | --- |
| Install script (macOS, Linux) | `rm ~/.local/bin/bees` (or the folder you set in `BEES_INSTALL_DIR`) |
| Install script (Windows) | Delete `%LOCALAPPDATA%\Programs\AgentBees`, and remove its `bin` folder from your user PATH: the PowerShell commands below, or Settings → System → About → Advanced system settings → Environment Variables |
| npm | `npm uninstall -g @agentbees-cli/bees` |
| Homebrew | `brew uninstall bees`, then `brew untap agentbees/bees` |
| Scoop | `scoop uninstall bees`, then `scoop bucket rm agentbees` |
| JBang | `jbang app uninstall bees`, then delete `~/.agentbees` (the downloaded binary) |
| Standalone binary | Delete the `bees` file you put on your PATH |
| Claude Code plugin | `/plugin uninstall agentbees`, then `/plugin marketplace remove agentbees` |

**Windows, installed with the script.** In PowerShell (no administrator needed; it only changes your own PATH):

```powershell
# 1. Delete the program
Remove-Item "$env:LOCALAPPDATA\Programs\AgentBees" -Recurse -Force
# 2. Take its folder out of your user PATH
$p = [Environment]::GetEnvironmentVariable('Path','User'); [Environment]::SetEnvironmentVariable('Path', (($p -split ';') | Where-Object { $_ -and $_ -notlike '*\Programs\AgentBees\bin*' }) -join ';', 'User')
# 3. Optional: remove settings and any saved sign-in (run bees logout first if you used the cloud)
Remove-Item "$env:USERPROFILE\.config\bees" -Recurse -Force -ErrorAction SilentlyContinue
```

If you installed to another folder with `BEES_INSTALL_DIR`, delete that folder and use its path in step 2 instead.

Check it's gone with `bees --version` (it should say the command isn't found; open a new terminal on Windows).
