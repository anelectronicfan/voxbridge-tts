#!/usr/bin/env python3
"""
VoxBridge TTS debug-artefact CLI wrapper (US-22 / debug-artefact-suite v0.3.1).

Delegates to the standalone `debug-artefact-suite` (`das`) CLI.
Fails fast with setup instructions if `das` is not installed.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

PROJECT_ID = "voxbridge"
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DAS_EXE = Path(r"C:\repos\AntiGravity\debug-artefact-suite\.venv-gpu\Scripts\das.exe")

MISSING_DAS_MESSAGE = (
    "ERROR: debug-artefact-suite (`das`) was not found.\n"
    "  Set DAS_EXE to your das executable, ensure `das` is on PATH, or install it from:\n"
    "  https://github.com/anelectronicfan/debug-artefact-suite\n"
    "    Windows GPU setup: powershell -ExecutionPolicy Bypass -File scripts\\setup-windows-gpu.ps1 -InitWorkspace\n"
    "    Cross-platform:    pip install -e .  (core requires Python 3.10+ stdlib + ffmpeg/ffprobe)"
)


def _next_dr_id(reports_dir: Path) -> str:
    max_num = 0
    if reports_dir.is_dir():
        for p in reports_dir.glob("DR-*.md"):
            m = re.match(r"^DR-(\d+)", p.name, flags=re.IGNORECASE)
            if m:
                max_num = max(max_num, int(m.group(1)))
    return f"DR-{max_num + 1:03d}"


def _find_das() -> str | None:
    env_exe = os.environ.get("DAS_EXE")
    if env_exe:
        return str(Path(env_exe).resolve()) if Path(env_exe).is_file() else None
    on_path = shutil.which("das")
    if on_path:
        return on_path
    if os.name == "nt" and DEFAULT_DAS_EXE.is_file():
        return str(DEFAULT_DAS_EXE)
    return None


def _run_das(das_exe: str, args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run([das_exe, *args])


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="VoxBridge TTS wrapper over standalone debug-artefact-suite (`das`)."
    )
    parser.add_argument("files", nargs="*", help="Optional explicit media files to ingest, route, and dispatch.")
    parser.add_argument("--repo-root", default=str(ROOT), help="VoxBridge repository root (used for DR numbering).")
    parser.add_argument("--dir", dest="artefacts_dir", default=None, help="Override capture inbox root (defaults to das config / C:\\repos\\debug-inbox).")
    parser.add_argument("--store", dest="store_dir", default=None, help="Optional override for DAS evidence store directory.")
    parser.add_argument("--scan", action="store_true", help="Scan capture inbox and list VoxBridge pending handoffs.")
    parser.add_argument("--queue", action="store_true", help="List VoxBridge handoff review queue.")
    parser.add_argument("--ack", default=None, metavar="ARTIFACT_ID", help="Update a VoxBridge handoff review status.")
    parser.add_argument("--status", default=None, choices=("pending_review", "reported", "dismissed", "all"), help="Status for --queue or --ack.")
    parser.add_argument("--report-ref", default=None, help="Report path reference for --ack (e.g. docs/debug-reports/DR-017.md).")
    parser.add_argument("--reason", default=None, help="Optional note for --ack.")
    parser.add_argument("--all-pending", action="store_true", help="Run full das pipeline (scan -> ingest -> route -> dispatch).")
    parser.add_argument("--no-scene-frames", action="store_true", help="Disable scene/fallback keyframe extraction for video OCR.")
    parser.add_argument("--transcribe", choices=("auto", "on", "off"), default="auto")
    parser.add_argument("--device", choices=("auto", "cuda", "cpu"), default="auto")
    parser.add_argument("--whisper-model", default=None)
    parser.add_argument("--compute-type", default=None)
    parser.add_argument("--whisper-prompt", default=None)
    parser.add_argument("--ocr", choices=("auto", "on", "off"), default="auto")
    parser.add_argument("--hwaccel", choices=("auto", "cuda", "none"), default="none")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--ignore-quiet", action="store_true")
    parser.add_argument("--json", action="store_true")
    return parser


def main(argv: list[str] | None = None) -> int:
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    das_exe = _find_das()
    if das_exe is None:
        print(MISSING_DAS_MESSAGE, file=sys.stderr)
        return 1

    args = _build_parser().parse_args(raw_argv)
    reports_dir = Path(args.repo_root).expanduser().resolve() / "docs" / "debug-reports"
    next_dr = _next_dr_id(reports_dir)
    inbox_override = args.artefacts_dir or os.environ.get("VOXBRIDGE_ARTEFACTS_DIR")
    store_args = ["--store", args.store_dir] if args.store_dir else []
    inbox_args = ["--inbox", inbox_override] if inbox_override else []
    json_args = ["--json"] if args.json else []

    if args.ack:
        cmd = ["ack", args.ack, "--project", PROJECT_ID, "--status", args.status or "reported", *store_args, *json_args]
        if args.report_ref:
            cmd.extend(["--report-ref", args.report_ref])
        if args.reason:
            cmd.extend(["--reason", args.reason])
        return int(_run_das(das_exe, cmd).returncode)

    if args.queue:
        cmd = ["queue", "--project", PROJECT_ID, "--status", args.status or "pending_review", *store_args, *json_args]
        return int(_run_das(das_exe, cmd).returncode)

    proc_args = ["--transcribe", args.transcribe, "--device", args.device, "--ocr", args.ocr, "--hwaccel", args.hwaccel]
    if not args.no_scene_frames:
        proc_args.append("--scene-frames")
    if args.whisper_model:
        proc_args.extend(["--whisper-model", args.whisper_model])
    if args.compute_type:
        proc_args.extend(["--compute-type", args.compute_type])
    if args.whisper_prompt:
        proc_args.extend(["--whisper-prompt", args.whisper_prompt])
    if args.force:
        proc_args.append("--force")
    if args.ignore_quiet:
        proc_args.append("--ignore-quiet")

    if args.all_pending:
        if not args.json:
            print(f"VoxBridge Next DR ID: {next_dr} (via {das_exe})", flush=True)
        rc = _run_das(das_exe, ["run", *inbox_args, *store_args, *proc_args, *json_args]).returncode
        if rc == 0 and not args.json:
            print("", flush=True)
            _run_das(das_exe, ["queue", "--project", PROJECT_ID, *store_args])
        return int(rc)

    if args.files:
        if not args.json:
            print(f"VoxBridge Next DR ID: {next_dr} (via {das_exe})", flush=True)
        ing_proc = subprocess.run(
            [das_exe, "ingest", *args.files, *inbox_args, *store_args, *proc_args, "--json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        if ing_proc.returncode != 0:
            sys.stderr.write(ing_proc.stderr)
            return int(ing_proc.returncode)
        ing_data = json.loads(ing_proc.stdout or "{}")
        for art in ing_data.get("artifacts") or []:
            aid = art["artifact_id"]
            _run_das(das_exe, ["route", aid, *store_args, *(["--json"] if args.json else [])])
            _run_das(das_exe, ["dispatch", aid, *store_args, *(["--json"] if args.json else [])])
        if args.json:
            print(json.dumps(ing_data, indent=2))
        else:
            for art in ing_data.get("artifacts") or []:
                print(f"  [{art['processing_status'].upper()}] {art['artifact_id']} {art['filename']} -> {art['packet_path']}")
        return 0

    # Default: --scan
    if not args.json:
        print(f"VoxBridge Next DR ID: {next_dr} (via {das_exe})", flush=True)
    rc = _run_das(das_exe, ["scan", *inbox_args, *store_args, *json_args]).returncode
    if rc == 0 and not args.json:
        print("", flush=True)
        _run_das(das_exe, ["queue", "--project", PROJECT_ID, *store_args])
    return int(rc)


if __name__ == "__main__":
    sys.exit(main())
