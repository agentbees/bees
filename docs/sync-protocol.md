# Sync protocol (bees client ↔ AgentBees cloud)

Optional. Sync moves a work item's change log, brief and lock between machines through the AgentBees cloud
service. The client is part of AgentBees Pro (a paid extension of bees) and the service is separate. This page
documents everything the Pro client sends and expects, so you can audit it without its source. It is versioned by the `/v1` path; breaking changes get a new version.

## Requests

Every request is HTTPS JSON to the configured API (`bees login --api`, or `BEES_API`) with:

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer <CLI token>` (left out when a network proxy adds it, see `BEES_TOKEN` in the README) |
| `x-bees-machine` | Machine id: a short hash of host and user name (`BEES_MACHINE_ID` overrides) |
| `x-bees-machine-name` | `BEES_MACHINE_NAME`, else the host name |
| `x-bees-os` | `darwin`, `linux`, `win32`, … |

Requests time out after a few seconds; hooks never wait longer than 3 seconds and never fail the coding tool
when the service is unreachable.

| Call | Purpose |
| --- | --- |
| `GET /v1/me` | Who the token belongs to: org, team, member, plan, history retention |
| `POST /v1/repos` `{key, name}` | Register the repository once; returns `{repoId}`. `key` is the git origin URL, normalised (no scheme, no credentials, lowercase) |
| `POST /v1/repos/{repoId}/intents/{intent}/records` `{records}` | Upload new change records, at most 500 per call, in sequence order |
| `PUT /v1/repos/{repoId}/intents/{intent}/brief` `{machine, meta, body}` | Upload the current brief |
| `GET /v1/repos/{repoId}/intents/{intent}/handoff?exclude_machine=<id>` | Download other machines' records and newest brief: `{records, brief}` |
| `POST /v1/repos/{repoId}/intents/{intent}/lock` `{tool, session, machine}` | Take or refresh the work lock; `{conflict}` names another machine holding it |
| `DELETE /v1/repos/{repoId}/intents/{intent}/lock?session=<id>` | Release the lock at session end |
| `GET /v1/board` | The team's work items across repositories (`bees board`) |

`intent` is the work item: an AI-DLC intent id, `spec-<name>` for a Kiro spec, or `default`.

## Records

Records follow [schemas/change-record.schema.json](schemas/change-record.schema.json). Before upload, prompt
records lose their `text` and get a placeholder summary unless the repo turned prompt sharing on
(`bees config prompt-sharing on`); prompts quoted in a brief are redacted the same way. The service applies
the organization's own prompt setting again on its side.

Never uploaded: the conversation archive (`.bees/transcripts/`), the project knowledge (`.bees/knowledge/`)
and file contents.

## Plans

Plan limits (whether an organization may sync, how many machines, how long history is kept) are decided and
enforced by the service. The client only reads `GET /v1/me` to show the plan and to skip uploading on the
Free plan; changing the client does not change what the service accepts.

## Overlap warnings

`GET /v1/repos/:repo/activity?branch=<current branch>&exclude_machine=<machine id>&days=14` returns
`{ days, touches: [{ path, branch, member, mine, machine, tool, intent, ts }] }`: the newest change per file,
branch, person and machine from the last `days` (at most 30), from every machine but the caller's. The server keeps
changes on another branch (anyone, including the caller's other machines) and changes on the same branch made by
someone else. The CLI asks at session start and after each `bees sync`, keeps the answer in `.bees/activity.json`
(trusted for a day), and matches it against the files the branch is changing. Pro and up; a Free org gets 402.
