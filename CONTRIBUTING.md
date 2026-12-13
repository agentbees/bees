# Contributing to bees

Thanks for helping. Coding tools change their hooks often, so fixes for any of the six adapters (Claude Code,
Codex, Gemini CLI, Antigravity CLI, Kiro, Cursor) are especially welcome.

## Getting started

You need [Bun](https://bun.sh) 1.3 or newer (and Node 18+ to try the npm build).

```bash
git clone https://github.com/agentbees/bees.git
cd bees
bun test                      # the whole suite, no network needed
bun src/bees.ts --help        # run the CLI from source
bun run build:npm             # the Node build published to npm (dist/bees.js)
bun run build:plugin          # also refresh the Claude plugin's bundled copy
bun scripts/build-binaries.ts darwin-arm64   # a standalone binary (any platform, cross-compiled)
python3 scripts/build_wheels.py darwin-arm64 # the pip wheel that carries it
python3 scripts/homebrew_formula.py 0.1.8 dist/bin/SHA256SUMS /tmp/bees.rb  # the Homebrew formula
python3 scripts/windows_manifests.py 0.1.8 dist/bin/SHA256SUMS /tmp/win  # the Scoop and winget manifests
python3 scripts/sdkman_zips.py darwin-arm64  # the SDKMAN! package (needs that binary)
java jbang/Bees.java --version                # the JBang launcher (BEES_DOWNLOAD_BASE=<url> to test a local build)
```

To try it in a real repo: `bun /path/to/bees/src/bees.ts init` there, then open a coding tool.

## Where things are

| Path | What |
| --- | --- |
| `src/hooks.ts` | Tool-neutral hook core: session start, records, briefs, locks |
| `src/claude.ts`, `codex.ts`, `gemini.ts`, `antigravity.ts`, `kiro.ts`, `cursor.ts` | One adapter per coding tool |
| `src/store.ts`, `handoff.ts` | The change log, briefs and the session-start handoff |
| `src/transcript.ts`, `knowledge.ts`, `search.ts` | Conversation archive, project knowledge, search |
| `src/aidlc.ts`, `aidlc-audit.ts`, `kiro-spec.ts` | AI-DLC and Kiro spec support |
| `src/mcp.ts` | The local MCP server and its tools |
| `src/extensions.ts`, `src/sdk.ts` | The extension API and the SDK extensions build on (see docs/extensions.md) |
| `src/mask.ts` | Secret masking: every recorded text passes through it |
| `plugins/` | Packaging for each coding tool; `plugins/claude-code` is the Claude plugin |
| `docs/` | How it works, the sync protocol, record schema, design decisions |

## Pull requests

- One change per pull request, with tests. `bun test` must pass.
- A hook change needs a test that feeds that tool's real payload shape; say where the shape comes from
  (the tool's docs, or a live run) in the pull request.
- Anything that records text must go through `mask()`. Never log tokens, keys or credentials.
- Keep hooks fast and never let them fail the coding tool: catch errors, log to `.bees/bees.log`, exit 0.
- Don't add runtime dependencies without discussing it first; bees ships as one file.

## Sign your commits (DCO)

Every commit must be signed off, certifying the [Developer Certificate of Origin](https://developercertificate.org/):
that you wrote the change or otherwise have the right to submit it.

bees is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). By sending a contribution you
grant AgentBees a perpetual, worldwide, royalty-free license to use, change and license it under any terms,
including in AgentBees Pro and in commercial licenses for bees. A maintainer may also ask you to sign a Contributor
License Agreement that says the same thing. The extension API is a public contract: a change to it needs a version bump of `EXTENSION_API`
for anything that would break existing extensions.

```bash
git commit -s -m "Fix Cursor stop payload"
```

This adds `Signed-off-by: Your Name <you@example.com>` to the commit message.

## Reporting bugs and security issues

Open an issue for bugs, with the tool and version, the hook event, and what `bees doctor` prints. Report
security problems privately instead: see [SECURITY.md](SECURITY.md).

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
