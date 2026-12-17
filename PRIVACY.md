# What bees records, and what leaves your machine

bees is local-first. **Without sync, nothing leaves your machine**: bees makes no network calls at all, sends
no telemetry or analytics, and only reads and writes files in your repository (plus your coding tools' hook
settings when you run `bees init`). `bees` has no network code at all; network features come only from
extensions you install, such as AgentBees Pro (below).

The local dashboard (`bees ui`) only reads `.bees/`: it listens on 127.0.0.1, requires the one-time link it
prints, and makes no outside requests.

## What `bees init` looks at

At a terminal, `bees init` asks before it looks for your coding tools. It checks whether their folders and commands
exist, in the repository and your user folder, and reads the hook settings of the tools it finds, to see whether
AgentBees is already set up. It asks again before changing any file. It doesn't read your code or your tools' earlier
sessions, and makes no outside requests. `--yes`, `--only` and `--global` are your yes given in advance. Earlier
sessions are read only when you run `bees import`.

## What is recorded, on your machine

Nothing is recorded in a repository until AgentBees is on there: `bees init` in it, a workspace around it
(`bees init --workspace`, which keeps everything below in the workspace folder's `.bees/` instead), or auto-enable,
which you turn on yourself and which then records in every git repository you open with a coding tool
(`bees auto-enable ignore` leaves one out). Hooks installed for your user (`bees init --global`) check this first
and do nothing elsewhere.

Everything below lives in the repository's `.bees/` folder. Text passes through secret masking
(`src/mask.ts`: cloud keys, GitHub/GitLab/npm/Stripe/Slack tokens, API keys, bearer tokens, private keys,
passwords in URLs and `key=value` pairs) before it is written.

| What | Where | Committed to git? |
| --- | --- | --- |
| Change log: your prompts (full text), the agent's actions (file paths, commands), AI-DLC decisions | `.bees/handoffs/<work item>/events.jsonl` | No (git-ignored) |
| Brief: where the work stands, the agent's task list, decisions, next step | `.bees/handoffs/<work item>/latest.md` | Yes |
| Full conversations: your messages, the agent's replies, tool calls and short results | `.bees/transcripts/` | No (git-ignored) |
| Project knowledge: decisions, conventions, gotchas, Kiro spec summaries | `.bees/knowledge/` | Yes |
| Settings, locks, sync state | `.bees/config.json` and small state files | Settings yes, the rest no |

File contents are never copied into the change log: only paths and a short hash to tell whether a file changed.
Turn off the conversation archive with `"archiveTranscripts": false` in `.bees/config.json`. Masking is
pattern-based and can miss an unusual secret: review the committed brief and knowledge like any other file.

## With AgentBees Pro sync (optional and paid)

Sync is off until you run `bees login` (or set `BEES_API` in a cloud session). Then bees sends the AgentBees
service:

- the change log for each work item, **with prompt text replaced by a placeholder** unless both the repo
  (`bees config prompt-sharing on`) and your organization allow prompt text;
- the latest brief (prompts it quotes are redacted the same way);
- a lock heartbeat (which tool and session hold the work);
- the repository key (its git `origin` URL, lowercased, without credentials), a machine id (a short hash of
  host and user name), the machine's name (`BEES_MACHINE_NAME` or the host name) and the operating system;
- the name of the git branch each change was made on (also kept in the local change log), which overlap warnings
  use. Your teammates see your changed file paths, branch names, tools and times in their warnings, and you see
  theirs.

Sync does **not** send the conversation archive, the project knowledge or any file contents. The token is
stored in `~/.config/bees/credentials.json` (mode 600), never in the repository. `bees logout` removes it.

The service's own data handling is described at [agentbees.ai](https://agentbees.ai).
