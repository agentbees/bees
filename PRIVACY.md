# What bees records, and what leaves your machine

bees is local-first. **Unless you sign in, opt in to usage counts or use sync, nothing leaves your machine**: bees
makes no network calls, sends no analytics, and only reads and writes files in your repository (plus your coding
tools' hook settings when you run `bees init`). The only network code in `bees` itself is the optional sign-in
and the opt-in usage report below; sync comes from extensions you install, such as AgentBees Pro.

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

## Usage counts (optional, off unless you say yes)

`bees init` asks once, at a terminal: "Share anonymous usage counts once a week? [y/N]". The answer is **No**
unless you type yes, and scripts and CI are never asked. If you say yes, bees sends one small report a week to
`app.agentbees.ai`, in the background from a hook:

- a random install ID made on your machine (not derived from you, the machine or the repo);
- the bees version, the operating system and the CPU type;
- which coding tools have sent bees hooks in the repo it ran in (for example `claude`, `codex`).

Never code, prompts, replies, file names, repo names, paths, branch names or anything from the handoff. The
service doesn't store your IP address with the report. Turn it off any time with `bees config telemetry off`
(or check it with `bees config telemetry`); `BEES_TELEMETRY=off` and CI environments turn it off whatever the
setting. Saying no is remembered and nothing is ever sent.

## A free account (optional)

`bees init` offers once, at a terminal, to create a free AgentBees account (no credit card); `bees login` does the
same any time. It opens agentbees.ai in your browser with a short code to check against your terminal, and saves
a token in `~/.config/bees/credentials.json` (mode 600) once you confirm. Signed in, bees tells the AgentBees
service your machine's id (a short hash of host and user name), its name (`BEES_MACHINE_NAME` or the host name)
and its operating system, so the Free plan can count it (Free covers 1 computer). It sends **no** handoff, prompts, code or
file names: that needs Pro sync (below). `bees whoami` shows who is signed in; `bees logout` removes the token.

## With AgentBees Pro sync (optional and paid)

Sync uses the same sign-in. It's on when the account's plan includes it (Pro or Business), or with `BEES_API` in a
cloud session. Then bees sends the AgentBees service:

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
