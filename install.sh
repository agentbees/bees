#!/bin/sh
# Install AgentBees (`bees`) on macOS or Linux:
#
#   curl -fsSL https://agentbees.ai/install.sh | sh
#
# Downloads the standalone bees binary for this machine from the GitHub release, checks it against the
# release's SHA256SUMS, and installs it as ~/.local/bin/bees. No Node, Python or Java needed.
#
# Settings (environment variables):
#   BEES_VERSION        a version such as 0.1.8 (default: the latest release)
#   BEES_INSTALL_DIR    where to put bees (default: ~/.local/bin)
#
# Part of AgentBees, https://agentbees.ai (PolyForm Noncommercial 1.0.0).

set -eu

main() {
  repo="https://github.com/agentbees/bees-releases"
  dir="${BEES_INSTALL_DIR:-$HOME/.local/bin}"

  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "this script is for macOS and Linux. On Windows run: irm https://agentbees.ai/install.ps1 | iex" ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) fail "no standalone binary for $(uname -m). Install with npm instead: npm install -g @agentbees-cli/bees" ;;
  esac
  # An Apple Silicon Mac running this shell under Rosetta still gets the native arm64 binary.
  if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
    arch=arm64
  fi
  asset="bees-$os-$arch"

  if [ -n "${BEES_DOWNLOAD_BASE:-}" ]; then
    base="${BEES_DOWNLOAD_BASE%/}" # for testing a local build
  elif [ -n "${BEES_VERSION:-}" ]; then
    base="$repo/releases/download/v${BEES_VERSION#v}"
  else
    base="$repo/releases/latest/download"
  fi

  tmp=$(mktemp -d "${TMPDIR:-/tmp}/bees-install.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT INT TERM

  say "Downloading $asset ${BEES_VERSION:+$BEES_VERSION }..."
  fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS"
  fetch "$base/$asset" "$tmp/$asset"

  expected=$(awk -v f="$asset" '$2 == f || $2 == "*" f { print $1 }' "$tmp/SHA256SUMS")
  [ -n "$expected" ] || fail "SHA256SUMS has no entry for $asset"
  actual=$(sha256 "$tmp/$asset")
  [ "$expected" = "$actual" ] || fail "checksum mismatch for $asset (expected $expected, got $actual)"

  mkdir -p "$dir"
  chmod 755 "$tmp/$asset"
  mv -f "$tmp/$asset" "$dir/bees"
  version=$("$dir/bees" --version 2>/dev/null) || fail "installed $dir/bees but it doesn't run on this machine"

  say "Installed bees $version to $dir/bees"
  case ":$PATH:" in
    *":$dir:"*) ;;
    *) say "Add $dir to your PATH, for example: echo 'export PATH=\"$dir:\$PATH\"' >> ~/.profile" ;;
  esac
  say "Next: cd your-repo && bees init"
}

fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 2 -o "$2" "$1" || fail "download failed: $1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$1" || fail "download failed: $1"
  else
    fail "needs curl or wget"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{ print $1 }'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{ print $1 }'
  else
    fail "needs sha256sum or shasum to check the download"
  fi
}

say() { printf 'AgentBees: %s\n' "$1"; }
fail() {
  printf 'AgentBees: %s\n' "$1" >&2
  exit 1
}

# Everything runs from main, so a partly downloaded script does nothing.
main "$@"
