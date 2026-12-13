#!/usr/bin/env python3
"""Build the `agentbees` Python wheels: one per platform, each carrying that platform's standalone bees binary.

    bun scripts/build-binaries.ts          # first: dist/bin/bees-<platform>
    python3 scripts/build_wheels.py        # then: dist/wheels/agentbees-<version>-py3-none-<tag>.whl

Standard library only. The wheels install a `bees` (and `agentbees`) command that runs the binary
(python/agentbees/__main__.py). Only platforms whose binary exists in dist/bin are built.
"""

import base64
import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BIN = ROOT / "dist" / "bin"
OUT = ROOT / "dist" / "wheels"
PKG = ROOT / "python" / "agentbees"

# bees platform -> wheel platform tag. Linux binaries need glibc 2.17 (manylinux2014) or newer.
TAGS = {
    "darwin-arm64": "macosx_11_0_arm64",
    "darwin-x64": "macosx_10_15_x86_64",
    "linux-x64": "manylinux_2_17_x86_64.manylinux2014_x86_64",
    "linux-arm64": "manylinux_2_17_aarch64.manylinux2014_aarch64",
    "windows-x64": "win_amd64",
}

# A fixed timestamp keeps wheels byte-for-byte reproducible.
STAMP = (2026, 1, 1, 0, 0, 0)


def digest(data: bytes) -> str:
    return "sha256=" + base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()


def metadata(version: str) -> str:
    readme = (ROOT / "python" / "README.md").read_text()
    return (
        "Metadata-Version: 2.1\n"
        "Name: agentbees\n"
        f"Version: {version}\n"
        "Summary: Switch AI coding tools without starting over: session handoff between Claude Code, Codex, "
        "Gemini CLI, Antigravity CLI, Kiro and Cursor.\n"
        "Home-page: https://github.com/agentbees/bees\n"
        "Author: AgentBees\n"
        "License: LicenseRef-AgentBees-Non-Commercial\n"
        "Project-URL: Documentation, https://github.com/agentbees/bees/blob/main/docs/guide.md\n"
        "Project-URL: Source, https://github.com/agentbees/bees\n"
        "Project-URL: Issues, https://github.com/agentbees/bees/issues\n"
        "Keywords: ai,coding-agent,handoff,claude-code,codex,kiro,cursor,gemini-cli,antigravity,ai-dlc,mcp\n"
        "Classifier: Development Status :: 4 - Beta\n"
        "Classifier: Environment :: Console\n"
        "Classifier: Intended Audience :: Developers\n"
        "Classifier: Operating System :: MacOS\n"
        "Classifier: Operating System :: POSIX :: Linux\n"
        "Classifier: Operating System :: Microsoft :: Windows\n"
        "Classifier: Topic :: Software Development\n"
        "Requires-Python: >=3.8\n"
        "Description-Content-Type: text/markdown\n"
        "\n" + readme
    )


def build(platform: str, version: str) -> Path:
    exe_name = "bees.exe" if platform.startswith("windows") else "bees"
    binary = BIN / f"bees-{platform}{'.exe' if platform.startswith('windows') else ''}"
    tag = TAGS[platform]
    dist_info = f"agentbees-{version}.dist-info"
    init = (PKG / "__init__.py").read_text().replace('__version__ = "0.0.0"', f'__version__ = "{version}"')
    files = [
        ("agentbees/__init__.py", init.encode(), 0o644),
        ("agentbees/__main__.py", (PKG / "__main__.py").read_bytes(), 0o644),
        (f"agentbees/bin/{exe_name}", binary.read_bytes(), 0o755),
        (f"{dist_info}/METADATA", metadata(version).encode(), 0o644),
        (f"{dist_info}/WHEEL", f"Wheel-Version: 1.0\nGenerator: agentbees-build\nRoot-Is-Purelib: false\nTag: py3-none-{tag}\n".encode(), 0o644),
        (f"{dist_info}/entry_points.txt", b"[console_scripts]\nbees = agentbees.__main__:main\nagentbees = agentbees.__main__:main\n", 0o644),
        (f"{dist_info}/licenses/LICENSE", (ROOT / "LICENSE").read_bytes(), 0o644),
    ]
    record = [f"{name},{digest(data)},{len(data)}" for name, data, _ in files] + [f"{dist_info}/RECORD,,"]
    files.append((f"{dist_info}/RECORD", ("\n".join(record) + "\n").encode(), 0o644))

    OUT.mkdir(parents=True, exist_ok=True)
    wheel = OUT / f"agentbees-{version}-py3-none-{tag}.whl"
    with zipfile.ZipFile(wheel, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name, data, mode in files:
            info = zipfile.ZipInfo(name, date_time=STAMP)
            info.external_attr = (0o100000 | mode) << 16  # regular file + permissions: keeps the binary executable
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, data)
    return wheel


def main() -> int:
    version = json.loads((ROOT / "package.json").read_text())["version"]
    built = []
    for platform in sys.argv[1:] or TAGS:
        if platform not in TAGS:
            sys.exit(f"unknown platform {platform}; use one of {', '.join(TAGS)}")
        if not (BIN / f"bees-{platform}{'.exe' if platform.startswith('windows') else ''}").exists():
            print(f"skip {platform}: no binary in dist/bin (run bun scripts/build-binaries.ts)")
            continue
        wheel = build(platform, version)
        built.append(wheel)
        print(f"{wheel.name}  {wheel.stat().st_size / 1048576:.1f} MB")
    if not built:
        sys.exit("no wheels built")
    return 0


if __name__ == "__main__":
    sys.exit(main())
