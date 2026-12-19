#!/usr/bin/env bash
# Make a throwaway repo for a live test of one coding tool, with bees set up for it:
#   scripts/live/new-repo.sh <tool> [folder]      tool: claude, codex, gemini, agy, kiro, cursor
# Prints the folder and the BEES_CAPTURE folder. Uses this checkout's bees (bun src/bees.ts), so a fix can be tried
# without installing it. Setting up a tool can change its user-level hook file (Codex, Antigravity): bees keeps a
# .bees-backup of the original.
set -euo pipefail
tool="${1:?usage: new-repo.sh <tool> [folder]}"
here="$(cd "$(dirname "$0")/../.." && pwd)"
dir="${2:-$(mktemp -d "${TMPDIR:-/tmp}/bees-live-$tool-XXXX")}"
mkdir -p "$dir" && cd "$dir"
git init -q -b main
git config user.name "bees live test"
git config user.email "live-test@example.invalid"
cat > README.md <<'MD'
# Live test repo

A tiny project for testing AgentBees with a real coding tool.
MD
cat > calc.js <<'JS'
function add(a, b) {
  return a + b;
}
module.exports = { add };
JS
git add -A && git commit -qm "start"
bun "$here/src/bees.ts" init --yes --only "$tool"
mkdir -p .bees/capture
echo
echo "repo:    $dir"
echo "capture: $dir/.bees/capture   (export BEES_CAPTURE=$dir/.bees/capture before starting the tool)"
echo "task:    $(cat "$here/scripts/live/TASK.md" | head -1)"
