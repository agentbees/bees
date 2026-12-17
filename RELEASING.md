# Releasing AgentBees

How a new version of the `bees` CLI and its plugins goes out. Releases are published by GitHub Actions, never
from a laptop, with npm trusted publishing (no npm token is stored anywhere) and provenance (npm shows which
commit and workflow built each version).

## Versions

- [Semantic versioning](https://semver.org). While the version is 0.x, a minor release (0.2.0) may change
  behavior; every change that needs action from users is called out in [CHANGELOG.md](CHANGELOG.md).
- Releases happen when there is something worth shipping, roughly monthly, with patch releases for bugs and
  security fixes as needed.
- Only the latest release gets fixes (see [SECURITY.md](SECURITY.md)).

## What a release contains

| Where | What |
| --- | --- |
| npm, `@agentbees-cli/bees` | `dist/bees.js` (the CLI for Node 18+), `dist/sdk.js` and `src/` (the SDK extensions import), README, LICENSE |
| PyPI, `agentbees` | One wheel per platform, each carrying that platform's standalone binary and a `bees` command |
| This repository's `Formula/bees.rb` and `bucket/bees.json` | The Homebrew formula and the Scoop manifest for the new version, committed to `main` |
| winget, `AgentBees.Bees` | A pull request to `microsoft/winget-pkgs`, merged after Microsoft's review (usually within a few days) |
| SDKMAN!, candidate `bees` | One package per macOS and Linux platform (the zips on the GitHub release), set as the default |
| JBang, `bees@agentbees/bees` | Nothing to publish: `jbang-catalog.json` on `main` points at `jbang/Bees.java`, which downloads the release named in its `VERSION` |
| GitHub release `vX.Y.Z` | The npm package file, the five standalone binaries with `SHA256SUMS`, and the wheels |
| This repository | The Claude plugin's bundled CLI (`plugins/claude-code/scripts/bees.js`) and the other plugin folders, at the tag |

## Steps

1. **Update the changelog.** Move the "unreleased" notes in `CHANGELOG.md` under the new version.
2. **Bump the version** in `package.json`, `VERSION` in `src/cli.ts` and `VERSION` in `jbang/Bees.java`
   (a test checks they match), then refresh the plugins:

   ```bash
   bun run build:plugin       # copies the CLI into plugins/claude-code and sets the plugin's version
   bun test
   ```

3. **Open a pull request** with those changes. CI runs the tests on Linux, macOS and Windows, builds the npm
   package, checks the plugin bundle matches the source, and scans for secrets.
4. **Rehearse (optional, recommended before a big release).** Actions → **Publish CLI to npm** → Run workflow
   on your branch, with "Dry run" on. It builds, tests, packs, and asks npm whether it accepts this workflow as
   the trusted publisher, without publishing anything. Expect "npm accepted this workflow as a trusted
   publisher".
5. **Merge, then tag** the merge commit on `main`:

   ```bash
   git switch main && git pull
   git tag -a v0.1.8 -m "AgentBees 0.1.8"
   git push origin v0.1.8
   ```

   The tag must match the version in `package.json` (`v` + version), or the release stops.
6. **Watch the release.** The tag starts **Publish CLI to npm**:
   - security scan;
   - **npm:** tests, Node build and install check, trusted publishing check, `npm publish --provenance`;
   - **binaries:** cross-compiles the five standalone binaries and builds the wheels, then **installs and runs
     each one on its own platform** (Linux x86-64 and arm64, macOS Apple Silicon and Intel, Windows);
   - **PyPI:** publishes the wheels (trusted publishing), only once npm and every platform check passed;
   - **GitHub release:** attaches the npm package, the binaries, `SHA256SUMS` and the wheels;
   - **Homebrew and Scoop:** regenerates `Formula/bees.rb` and `bucket/bees.json` and commits them to `main`, so
     `brew upgrade bees` and `scoop update bees` pick up the release. If `main` only accepts pull requests, it opens
     one titled "Homebrew and Scoop: bees X.Y.Z" instead: merge it. (CI already installs the formula with real brew
     on macOS and Linux, and the manifest with real Scoop on Windows.) The install scripts need nothing: they
     always fetch the latest release;
   - **winget:** opens a pull request in `microsoft/winget-pkgs` with Microsoft's `wingetcreate`;
   - **SDKMAN!:** registers each platform's package with SDKMAN!'s vendor API, makes it the default and announces it.
7. **Verify:**

   ```bash
   npm view @agentbees-cli/bees version
   npx @agentbees-cli/bees@latest --version
   pipx run agentbees --version
   curl -fsSL https://agentbees.ai/install.sh | sh && ~/.local/bin/bees --version
   brew update && brew upgrade bees && bees --version   # after: brew tap agentbees/bees https://github.com/agentbees/bees
   # Windows: scoop update bees   (winget: after Microsoft merges the pull request)
   sdk install bees && bees --version
   jbang app install --force bees@agentbees/bees && bees --version
   ```

   On npmjs.com the version shows a provenance badge linking to this commit and workflow.

## One-time setup: npm trusted publishing

On npmjs.com, open **@agentbees-cli/bees → Settings → Trusted Publisher**, choose **GitHub Actions**, and enter:

| Field | Value |
| --- | --- |
| Organization or user | `agentbees` |
| Repository | `bees` |
| Workflow filename | `publish.yml` |
| Environment name | `npm` |
| Allowed actions | **Allow `npm publish`** (and optionally `npm dist-tag`) |

Then click **Set up connection** and check it is listed. Two things to know:

- npm deletes a new trusted publisher if nothing is published through it within **2 days**, and it can't be
  edited, only removed and added again. Add it, rehearse (step 4), and release the same day.
- Changing npm security settings (2FA, tokens, trusted publishers) can put the account on a short publishing
  hold. Don't change them right before a release.

## One-time setup: PyPI trusted publishing

On pypi.org, under your account → **Publishing** → **Add a new pending publisher** (before the first release;
afterwards the project's **Settings → Publishing**), choose **GitHub**, and enter:

| Field | Value |
| --- | --- |
| PyPI project name | `agentbees` |
| Owner | `agentbees` |
| Repository name | `bees` |
| Workflow name | `publish.yml` |
| Environment name | `pypi` |

Then create the **pypi** environment in GitHub (Settings → Environments → New environment). A pending publisher
does **not** reserve the project name: until the first release uses it, someone else can still take the name.

## Homebrew and Scoop: nothing to set up

Both are served from this repository: Homebrew reads `Formula/bees.rb` once users run
`brew tap agentbees/bees https://github.com/agentbees/bees`, and Scoop reads `bucket/bees.json` once they run
`scoop bucket add agentbees https://github.com/agentbees/bees`. The release workflow updates both with its own
GitHub token; no extra repositories or secrets. The files appear with the first release.

If you later want the shorter `brew install agentbees/tap/bees`, that needs a separate repository named
`agentbees/homebrew-tap` (Homebrew's naming rule); the formula generator works for it unchanged.

## One-time setup: winget

winget packages live in Microsoft's `microsoft/winget-pkgs` repository and every version is reviewed there.

1. **First version, by hand.** After the release is out, generate the manifests and open a pull request:

   ```bash
   python3 scripts/windows_manifests.py 0.1.8 SHA256SUMS out   # SHA256SUMS from the GitHub release
   ```

   Fork `microsoft/winget-pkgs`, copy `out/winget/manifests/a/AgentBees/Bees/0.1.8/` to the same path in your
   fork, and open a pull request (or run `wingetcreate submit out\winget\manifests\a\AgentBees\Bees\0.1.8` on
   Windows). Microsoft's checks scan and install the binary; answer any review comments there.
2. **Later versions, automatic.** Create a classic token with only the **public_repo** scope (`wingetcreate` forks
   winget-pkgs into that account and opens the pull request from it) and add it as the Actions secret
   `WINGET_TOKEN`.

The binaries aren't code-signed. winget accepts unsigned portable apps, but if Microsoft's malware scan flags
the binary, the pull request is held until that's resolved; signing the Windows binary is the long-term fix.

## One-time setup: SDKMAN!

SDKMAN! adds new candidates itself; vendors then publish versions through its vendor API.

1. Ask SDKMAN! to add a `bees` candidate (name `bees`, description and homepage `https://agentbees.ai`), following
   SDKMAN!'s vendor onboarding docs (sdkman.io, "Vendors"), and request vendor API credentials for it.
2. Add the two values as Actions secrets `SDKMAN_CONSUMER_KEY` and `SDKMAN_CONSUMER_TOKEN`.
3. Check the release job's API calls (`POST /release`, `PUT /default`, `POST /announce/struct` on
   `vendors.sdkman.io`) against the vendor docs SDKMAN! gives you, since they're written from SDKMAN!'s public
   documentation and haven't run against a real candidate yet.

## JBang

Nothing to set up: once this repository is public, `jbang app install bees@agentbees/bees` reads
`jbang-catalog.json` from `main`. For a shorter name (`bees@agentbees`), create a repository
`agentbees/jbang-catalog` with a `jbang-catalog.json` whose `bees` alias points at
`https://github.com/agentbees/bees/blob/main/jbang/Bees.java`.

Optionally, add required reviewers to the GitHub **npm** and **pypi** environments (Settings → Environments) so
every release waits for a maintainer's approval.

## When a release fails

| Error | Meaning and fix |
| --- | --- |
| `Tag vX does not match package.json version` | Tag the commit whose `package.json` has that version, or bump and tag again |
| `… is already on npm` | That version exists; bump to the next version |
| `npm refused trusted publishing (HTTP 404): … package not found` | No trusted publisher on npm matches this workflow: it was never saved, it expired, or a field differs (all are case-sensitive; the workflow filename has no path). Remove it, add it again with the table above, rehearse |
| `403 … account has been temporarily suspended` | npm put the account on a hold after a security change; wait until the date npm gives, then re-run the workflow from the tag |
| PyPI: `invalid-publisher` or `Trusted publishing exchange failure` | The PyPI publisher doesn't match: check the table above and that the GitHub environment is named `pypi` |
| A pull request "Homebrew and Scoop: bees X.Y.Z" appeared | `main` only accepts pull requests, so the release opened one: merge it |
| **package-managers** job: `pull request creation failed` | Allow Actions to create pull requests (Settings → Actions → General → Workflow permissions), then re-run the job |
| `WINGET_TOKEN is not set` | Add the secret (above), then re-run the **winget** job |
| `AgentBees.Bees is not in winget yet` | Submit the first version by hand (above); later releases update it automatically |
| `SDKMAN_CONSUMER_KEY or SDKMAN_CONSUMER_TOKEN is not set` | Add the secrets (above), then re-run the **sdkman** job |
| SDKMAN! job: HTTP 401 or 403 | The credentials are wrong or not yet linked to the `bees` candidate; check with SDKMAN! |
| SDKMAN! job: HTTP 409 | That version is already on SDKMAN!; nothing to do |
| A **Verify** job fails on one platform | That binary or wheel doesn't run there; nothing is published to PyPI or released until it does |

Fix the cause and re-run the failed jobs from the same tag (Actions → the run → Re-run failed jobs). Steps that
already published are not repeated: npm, PyPI and the GitHub release keep what they have. If npm itself failed,
nothing was published.
