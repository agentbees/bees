# ADR 0001: Build on AI-DLC without changing it

Status: accepted, 2026-12-10

## Context
AI-DLC (MIT-0) already gives one developer's agent a governed, audited workflow in seven
harnesses and ships every 1 to 2 weeks. Forking it would mean competing with AWS's release
pace for free software.

## Decision
AgentBees reads AI-DLC's state and audit files and adds hooks beside AI-DLC's own. It never
edits files under `aidlc/`, never rewrites AI-DLC tool inputs, and contributes needed hooks
(remote approval, Gemini CLI harness) upstream.

## Consequences
- AgentBees value must come from the cross-tool, cross-machine and team layer.
- Contract tests run against each AI-DLC preview release.
- Remote approvals depend on an upstream entry point or a next-session fallback.
