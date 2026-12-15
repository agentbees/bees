# Security policy

bees runs inside developers' coding tools and reads their prompts, conversations and file changes, so we
treat security reports as our top priority.

## Supported versions

| Version | Security fixes |
| --- | --- |
| Latest release (`npm view @agentbees-cli/bees version`) | Yes |
| Any older release | No: upgrade first |

Upgrade with `npm install -g @agentbees-cli/bees@latest`, or the same package manager you installed with.

## Reporting a vulnerability

Please **don't open a public issue, pull request or discussion** for a security problem.

Report it privately through GitHub: this repository → **Security** → **Report a vulnerability**. You only
need a GitHub account. Please include:

- what you found and why it matters,
- steps to reproduce it (a small test repo or hook payload is ideal),
- the bees version (`bees --version`), your OS, and the coding tool involved.

Only test against machines, repositories and accounts you own or have permission to test.

## What happens next

| Step | Our target |
| --- | --- |
| Acknowledge your report | 3 working days |
| Confirm the issue and agree a severity with you | 7 working days |
| Release a fix | Critical: 7 days · High: 30 days · Medium and low: next regular release |
| Public disclosure | Once a fix is released, or 90 days after your report, whichever comes first |

We publish a GitHub security advisory for every confirmed issue, request a CVE where it applies, and credit
you in the advisory and release notes unless you prefer to stay anonymous.

There is no paid bug bounty at the moment.

## Severity

| Severity | Examples |
| --- | --- |
| **Critical** | Supply chain: the npm package, plugin bundles, binaries or install scripts differ from this repository's source, or the release pipeline can be tampered with. Remote code execution through bees. |
| **High** | Secrets or private text escaping masking (`src/mask.ts`) into the change log, transcripts, knowledge or sync. bees sending anything off the machine that [PRIVACY.md](PRIVACY.md) says it doesn't. |
| **Medium** | Command or path injection through hook payloads, transcript files, spec files or the MCP server. Writing outside the repository and the coding tools' hook settings. |
| **Low** | Hooks that can be made to break, hang or take over the coding tool. Hardening gaps with no direct exploit. |

Problems in the AgentBees cloud service (agentbees.ai, the API and dashboard) are welcome through the same
form.

## Not considered vulnerabilities

- Secrets in a format masking doesn't recognise that you paste into a prompt yourself (report the format so we
  can add it, but it isn't a vulnerability).
- Anyone who can already write to your repository or your home directory changing bees' files or hooks.
- Findings that need you to install a malicious extension, coding tool or package first.
- Missing hardening headers or rate limits on agentbees.ai without a demonstrated impact.
- Social engineering, phishing and physical attacks.

## Security measures

- **Local-first.** Without sync, bees makes no network calls and sends no telemetry ([PRIVACY.md](PRIVACY.md)).
  Masking removes keys, tokens and passwords before anything is written.
- **Protected main branch.** Nobody pushes to `main` directly. Every change arrives through a pull request,
  reviewed and approved by the maintainer, with tests passing on macOS, Linux and Windows.
- **Approved releases only.** Releases run from a version tag on `main`, and every npm and PyPI publish
  waits for the maintainer's approval in GitHub before it runs.
- **Verifiable packages.** npm releases are published by GitHub Actions with
  [npm provenance](https://docs.npmjs.com/generating-provenance-statements), linking each package to the
  commit and workflow that built it. Standalone binaries ship with a `SHA256SUMS` file.
- **Scanning.** Every pull request and release is scanned with [Trivy](https://trivy.dev) for vulnerable
  dependencies, leaked secrets and misconfiguration.
- **Signed-off contributions.** Every commit carries a Developer Certificate of Origin sign-off.

## Security announcements

Watch this repository and choose **Custom → Security alerts** to be notified when we publish an advisory.
