#!/usr/bin/env python3
"""Build the SDKMAN! packages for bees from the standalone binaries.

    python3 scripts/sdkman_zips.py [platform ...]    # default: every macOS and Linux platform

Reads dist/bin/bees-<platform> (built by scripts/build-binaries.ts) and writes
dist/sdkman/bees-<version>-<platform>.zip, each holding:

    bees-<version>/bin/bees        a small sh wrapper (what SDKMAN! puts on PATH)
    bees-<version>/libexec/bees    the standalone binary
    bees-<version>/LICENSE

The wrapper points the hooks `bees init` writes at SDKMAN!'s version-free `current` folder, so they keep working
after `sdk upgrade bees`. Windows is left out: SDKMAN! runs in a Unix shell; Windows users have winget and Scoop.
Standard library only; the zips are byte-for-byte reproducible.
"""

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLATFORMS = {
    "darwin-arm64": "DARWIN_ARM64",
    "darwin-x64": "DARWIN_X64",
    "linux-x64": "LINUX_64",
    "linux-arm64": "LINUX_ARM64",
}
STAMP = (2026, 1, 1, 0, 0, 0)

WRAPPER = """#!/bin/sh
# AgentBees for SDKMAN!. Hooks written by `bees init` call SDKMAN!'s version-free "current" path,
# so they keep working after `sdk upgrade bees`.
here=$(dirname "$0")
current="${SDKMAN_CANDIDATES_DIR:-${SDKMAN_DIR:-$HOME/.sdkman}/candidates}/bees/current/bin/bees"
if [ -x "$current" ]; then
  BEES_LAUNCHER="$current"
  export BEES_LAUNCHER
fi
exec "$here/../libexec/bees" "$@"
"""


def add(z: zipfile.ZipFile, name: str, data: bytes, mode: int) -> None:
    info = zipfile.ZipInfo(name, STAMP)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3  # Unix, so the permissions below are kept on unzip
    info.external_attr = (0o100000 | mode) << 16
    z.writestr(info, data)


def main() -> int:
    version = json.loads((ROOT / "package.json").read_text())["version"]
    wanted = sys.argv[1:] or list(PLATFORMS)
    out = ROOT / "dist" / "sdkman"
    out.mkdir(parents=True, exist_ok=True)
    licenses = {
        "LICENSE": (ROOT / "LICENSE").read_bytes(),
    }
    for p in wanted:
        if p not in PLATFORMS:
            sys.exit(f"unknown platform {p}; choose from {', '.join(PLATFORMS)}")
        binary = ROOT / "dist" / "bin" / f"bees-{p}"
        if not binary.is_file():
            sys.exit(f"{binary} is missing: run `bun scripts/build-binaries.ts {p}` first")
        top = f"bees-{version}"
        target = out / f"bees-{version}-{p}.zip"
        with zipfile.ZipFile(target, "w") as z:
            add(z, f"{top}/bin/bees", WRAPPER.encode(), 0o755)
            add(z, f"{top}/libexec/bees", binary.read_bytes(), 0o755)
            for name, data in licenses.items():
                add(z, f"{top}/{name}", data, 0o644)
        print(f"{target.name}  (SDKMAN! platform {PLATFORMS[p]}, {target.stat().st_size / 1e6:.1f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
