# Changelog

## 0.1.8 (unreleased)

- Claude Code's replies are kept in the change log: at the end of each turn the agent's last reply (secrets masked,
  up to 8,000 characters) is recorded as a `reply` next to your prompt, and the next tool's handoff shows it as
  "Claude Code → You". Replies follow the same privacy rule as prompts when syncing.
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
