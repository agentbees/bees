# ADR 0002: Local-first handoff with a continuous change log

Status: accepted, 2026-12-10

## Context
Developers switch coding tools mid-workflow. AI-DLC resumes from saved state, but chat
context is lost and a crash between summaries loses work. Asking the model to summarise
on every turn is slow and costly.

## Decision
Two-part handoff in `.bees/handoffs/<intent-id>/`: an append-only change log written by a
hook after every tool call (no model), and a brief written by the agent at checkpoints,
before history condenses and at session end. The next agent reads the brief plus records
after `covers_seq`. Local handoff is free and needs no account; cloud sync is Pro plan and up.

## Consequences
- Nothing is lost on a crash; the brief may be minutes old but the log covers the gap.
- The change log is git-ignored to keep commits clean; the brief is committed at checkpoints.
- Free users sharing through git get the last checkpoint brief, not every change.
