# The AgentBees handoff format (version 1)

`bees export` prints one work item's handoff as JSON. Any tool can read it, or write a file in the same shape to hand
work to AgentBees. The JSON Schema is [schema/handoff-v1.schema.json](../schema/handoff-v1.schema.json); a test keeps it
equal to the code.

```json
{
  "format": "agentbees-handoff",
  "version": 1,
  "generator": "bees 0.1.13",
  "exportedAt": "2026-12-14T10:42:00.000Z",
  "intent": "default",
  "brief": { "meta": { "covers_seq": 41, "written_at": "…", "written_by_tool": "codex", "source": "agent" }, "body": "## Where we are\n…" },
  "plan": { "tool": "claude-code", "steps": [{ "id": "1", "text": "Write tests", "status": "in_progress" }] },
  "records": [{ "v": 1, "seq": 42, "ts": "…", "tool": "codex", "session": "…", "machine": "…", "agent": "main", "kind": "reply", "summary": "…", "text": "…", "prev": "…" }]
}
```

## Records

One line of `.bees/handoffs/<intent>/events.jsonl` each, in order. `prev` is the sha256 of the line before, so
`bees doctor` finds gaps and edits.

| Kind | Meaning | `text` |
| --- | --- | --- |
| `prompt` | What the person asked | The full prompt; a short reply also carries "(in answer to: …)" |
| `reply` | The agent's reply at the end of a turn | The reply, up to 8,000 characters |
| `plan` | The agent's task list changed | One line per step: `[x]` done, `[-]` in progress, `[ ]` open, `[~]` cancelled |
| `decision` | A decision: AI-DLC gate or audit entry, a `DECISION(id)` line, an answer to the agent's question, a Kiro spec change | Decision, rationale and status, or question and answer |
| `summary` | The summary a tool wrote when it condensed the chat | The summary |
| `file_edit` | Files changed by an edit tool, or by a shell command (caught at turn end) | none; `files` lists paths and short hashes |
| `command`, `question`, `answer`, `approval`, `stage_move`, `audit` | Shell commands, sub-agents, AI-DLC stage moves, tasks done, "Stopped: …" when a turn ended on a usage limit or error | none |
| `session_start`, `session_end` | A session in some tool began or ended | none |

Two fields carry facts the Board and AgentBees Pro read without parsing text:

- `stop: {reason}` on "Stopped: …" audit records: `usage_limit`, `billing`, `auth`, `server_error`, `out_of_tokens`
  or `other`.
- `progress: {spec, done, total}` on the workflow `plan` records bees writes for a Kiro spec (tasks done) or the
  AI-DLC plan (stages done, skipped stages left out). Counts and the spec or intent name only.

Secrets are masked before anything is written (`****`), and secret files (`.env`, keys, credentials) never appear in
`files`. When syncing, `prompt`, `reply` and `summary` text stays on the machine unless both the organization and
the repo share prompt text; with `bees encryption on` (AgentBees Pro) every text is encrypted before it leaves.
