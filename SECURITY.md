# Security policy

bees runs inside developers' coding tools and reads their prompts, conversations and file changes, so we take
security reports seriously.

## Reporting a vulnerability

Please **don't open a public issue**. Report privately through GitHub: this repository → **Security** →
**Report a vulnerability**. Include what you found, how to reproduce it, the bees version (`bees --version`)
and the coding tool involved.

We aim to acknowledge reports within 3 working days, agree on a fix and disclosure timeline with you, and
credit you in the release notes unless you prefer otherwise.

## In scope

- Secrets or private text escaping masking (`src/mask.ts`) into the change log, transcripts, knowledge or sync.
- Anything bees sends off the machine that [PRIVACY.md](PRIVACY.md) says it doesn't.
- Command or path injection through hook payloads, transcript files, spec files or the MCP server.
- Hooks that can be made to break, hang or take over the coding tool.
- The published npm package or plugin bundles differing from this repository's source.

Problems in the AgentBees cloud service itself (agentbees.ai) are also welcome through the same form.

## Supported versions

Security fixes go into the latest release. Upgrade with `npm install -g @agentbees-cli/bees@latest`.
