"""The `bees` command for pip installs: runs the standalone binary that ships inside this package.

`pip install agentbees` (or `pipx install agentbees`) puts a `bees` command on PATH. It starts the binary in
agentbees/bin/ with the same arguments, and tells it to record this command (not the binary's path inside
site-packages) in coding-tool hooks, so hooks keep working after Python or the package is upgraded.
"""

import os
import stat
import subprocess
import sys
from pathlib import Path


def binary() -> Path:
    return Path(__file__).resolve().parent / "bin" / ("bees.exe" if os.name == "nt" else "bees")


def launcher() -> str:
    """This command's own absolute path, if it was started as the `bees` console script."""
    first = Path(sys.argv[0]) if sys.argv and sys.argv[0] else None
    if first is None or first.name in ("__main__.py", "-m", "-c"):
        return ""
    for candidate in (first, first.with_suffix(".exe")):
        if candidate.is_file():
            return str(candidate.resolve())
    return ""


def main() -> int:
    exe = binary()
    if not exe.is_file():
        sys.stderr.write(
            f"agentbees: the bees binary is missing ({exe}). This platform may not be supported; "
            "see https://github.com/agentbees/bees for other ways to install.\n"
        )
        return 1
    env = dict(os.environ)
    me = launcher()
    if me:
        env["BEES_LAUNCHER"] = me
    args = [str(exe), *sys.argv[1:]]
    if os.name == "nt":
        return subprocess.call(args, env=env)
    mode = exe.stat().st_mode
    if not mode & stat.S_IXUSR:  # some installers drop the executable bit
        try:
            exe.chmod(mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        except OSError:
            pass
    os.execve(str(exe), args, env)
    return 0  # not reached


if __name__ == "__main__":
    sys.exit(main())
