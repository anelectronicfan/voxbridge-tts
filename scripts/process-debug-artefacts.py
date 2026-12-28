#!/usr/bin/env python3
"""
Thin repo wrapper invoking the debug-artefact-analyst skill's cross-platform
media extractor and optional RTX 5080 Whisper preprocessor.
"""

import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT_PATH = ROOT / ".agents" / "skills" / "debug-artefact-analyst" / "scripts" / "extract_debug_media.py"


def main() -> int:
    spec = importlib.util.spec_from_file_location("extract_debug_media", SCRIPT_PATH)
    if spec is None or spec.loader is None:
        print(f"ERROR: Could not load {SCRIPT_PATH}", file=sys.stderr)
        return 1
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return int(mod.main() or 0)


if __name__ == "__main__":
    sys.exit(main())
