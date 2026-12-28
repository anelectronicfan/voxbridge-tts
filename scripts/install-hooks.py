#!/usr/bin/env python3
"""
Cross-platform installer for tracked Git hooks in .githooks/.
Safe and idempotent on macOS, Linux, and Windows.
"""

import os
import stat
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOOKS_DIR = ROOT / ".githooks"


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

    if not HOOKS_DIR.is_dir():
        print(f"ERROR: Missing hooks directory: {HOOKS_DIR}", file=sys.stderr)
        sys.exit(1)

    res = subprocess.run(
        ["git", "-C", str(ROOT), "config", "core.hooksPath", ".githooks"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if res.returncode != 0:
        print(f"ERROR: Failed to configure git core.hooksPath: {res.stderr.strip()}", file=sys.stderr)
        sys.exit(res.returncode)

    if os.name != "nt":
        for hook in HOOKS_DIR.iterdir():
            if hook.is_file():
                mode = hook.stat().st_mode
                hook.chmod(mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    print("Configured Git hooks path -> .githooks (post-commit snapshot recorder active)")


if __name__ == "__main__":
    main()
