#!/usr/bin/env python3
"""
Cross-platform debug-artefact preprocessor for VoxBridge TTS.

Prepares compact, context-budgeted packets from screen recordings (.mp4, .mkv,
.mov, .webm, .avi, .m4v) and screenshots (.png, .jpg, .jpeg, .webp) so
Antigravity read-only subagents stay strictly under ~3.5 MB total media per
window while keeping the main conversation at 0 MB inline media.

Features:
- Pure Python 3.10+ stdlib + ffmpeg/ffprobe (zero required pip deps).
- Normalizes Unicode spaces (e.g. macOS QuickTime U+202F) when matching DR-*.md.
- Runs volumedetect false-start triage (<25s & <= -60 dB) and silencedetect
  gap/stall detection (>= 2.5s, flagging >= 3s gaps and >= 10s stalls).
- Splits audio into <= 4 min mono 16kHz 32kbps MP3 chunks and 3x3 JPEG contact
  sheets (scale=466:-2, -q:v 6) grouped into <= 12 min subagent windows.
- Optional Windows RTX 5080 (Blackwell sm_120) / CPU faster-whisper transcript
  indexing (always supplementary — never replaces multimodal MP3 listening for
  acoustic TTS bugs like 2x onset clipping or voice fallback shifts).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import os
import re
import shutil
import site
import subprocess
import sys
from pathlib import Path
from typing import Any

VIDEO_EXTS = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
SUPPORTED_EXTS = VIDEO_EXTS | IMAGE_EXTS

SUBAGENT_BUDGET_BYTES = int(3.5 * 1024 * 1024)
MAX_AUDIO_CHUNK_SEC = 240.0
MAX_WINDOW_SEC = 720.0
SILENT_MAX_DURATION_SEC = 25.0
SILENT_THRESHOLD_DB = -60.0

DEFAULT_REPO_ROOT = Path(__file__).resolve().parents[4]


def find_binary(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found

    candidates: list[Path] = []
    exe = f"{name}.exe" if os.name == "nt" else name
    if os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA", "")
        user_prof = os.environ.get("USERPROFILE", "")
        prog_data = os.environ.get("ProgramData", r"C:\ProgramData")
        if local_app:
            candidates.append(Path(local_app) / "Microsoft" / "WinGet" / "Links" / exe)
        candidates.append(Path(prog_data) / "chocolatey" / "bin" / exe)
        if user_prof:
            candidates.append(Path(user_prof) / "scoop" / "shims" / exe)
    else:
        candidates.extend([
            Path("/opt/homebrew/bin") / exe,
            Path("/usr/local/bin") / exe,
            Path("/usr/bin") / exe,
        ])

    for path in candidates:
        if path.is_file():
            return str(path)
    return None


def normalize_name(name: str) -> str:
    cleaned = re.sub(r"[\u202f\u00a0\u2009\u2007\u200b]+", " ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned.lower()


def safe_slug(name: str) -> str:
    stem = Path(name).stem
    stem = re.sub(r"[\u202f\u00a0\u2009\u2007\u200b]+", " ", stem)
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", stem).strip("-._").lower()
    return slug[:80] or "artefact"


def fmt_mmss(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    mins, secs = divmod(total, 60)
    return f"{mins:02d}:{secs:02d}"


def fmt_mmss_compact(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    mins, secs = divmod(total, 60)
    return f"{mins:02d}{secs:02d}"


def fmt_human_duration(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    mins, secs = divmod(total, 60)
    if mins > 0:
        return f"{seconds:.1f}s ({mins}m {secs:02d}s)"
    return f"{seconds:.1f}s"


def fmt_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes} B"


def parse_frontmatter(text: str) -> dict[str, str]:
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, flags=re.DOTALL)
    if not m:
        return {}
    meta: dict[str, str] = {}
    for line in m.group(1).splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or ":" not in stripped:
            continue
        k, v = stripped.split(":", 1)
        v = v.strip()
        # Strip trailing YAML comment outside quotes
        if not (v.startswith('"') or v.startswith("'")) and "#" in v:
            v = v.split("#", 1)[0].strip()
        meta[k.strip()] = v.strip().strip('"').strip("'")
    return meta


def load_existing_reports(reports_dir: Path) -> tuple[dict[str, str], str]:
    processed: dict[str, str] = {}
    max_num = 0
    if reports_dir.is_dir():
        for p in sorted(reports_dir.glob("DR-*.md")):
            m = re.match(r"^DR-(\d+)", p.name, flags=re.IGNORECASE)
            if m:
                max_num = max(max_num, int(m.group(1)))
            fm = parse_frontmatter(p.read_text(encoding="utf-8", errors="ignore"))
            dr_id = fm.get("id") or (f"DR-{int(m.group(1)):03d}" if m else p.stem)
            src_rec = fm.get("source_recording", "")
            if src_rec:
                processed[normalize_name(src_rec)] = dr_id
    next_dr_id = f"DR-{max_num + 1:03d}"
    return processed, next_dr_id


def resolve_artefacts_dir(repo_root: Path, cli_dir: str | None) -> Path:
    if cli_dir:
        return Path(cli_dir).expanduser().resolve()
    env_dir = os.environ.get("VOXBRIDGE_ARTEFACTS_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return (repo_root.parent / "voxbridge user debug artefacts").resolve()


def run_cmd(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")


def probe_media(ffprobe_bin: str, media_path: Path) -> dict[str, Any]:
    res = run_cmd([
        ffprobe_bin,
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(media_path),
    ])
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe failed on {media_path}: {res.stderr.strip()}")
    data = json.loads(res.stdout or "{}")
    fmt = data.get("format", {})
    streams = data.get("streams", [])

    vstream = next((s for s in streams if s.get("codec_type") == "video"), None)
    astream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = float(fmt.get("duration") or (vstream or {}).get("duration") or 0.0)
    size_bytes = int(fmt.get("size") or media_path.stat().st_size)

    width = int(vstream.get("width") or 0) if vstream else 0
    height = int(vstream.get("height") or 0) if vstream else 0
    vcodec = vstream.get("codec_name") if vstream else None
    fps_val = None
    if vstream:
        rate_str = vstream.get("avg_frame_rate") or vstream.get("r_frame_rate") or ""
        if "/" in rate_str:
            num_s, den_s = rate_str.split("/", 1)
            try:
                num, den = float(num_s), float(den_s)
                if den > 0:
                    fps_val = round(num / den, 2)
            except ValueError:
                fps_val = None

    has_audio = astream is not None
    acodec = astream.get("codec_name") if astream else None
    channels = int(astream.get("channels") or 0) if astream else 0
    sample_rate = int(astream.get("sample_rate") or 0) if astream else 0

    if has_audio:
        ch_label = "mono" if channels == 1 else ("stereo" if channels == 2 else f"{channels}ch")
        audio_label = f"{(acodec or 'audio').upper()} {ch_label} audio"
    else:
        audio_label = "no system audio captured"

    if duration > 0:
        recording_line = f"{fmt_human_duration(duration)}, {width}×{height}, {audio_label}"
    else:
        recording_line = f"{width}×{height}, {fmt_size(size_bytes)}"

    return {
        "duration_sec": round(duration, 3),
        "duration_mmss": fmt_mmss(duration),
        "size_bytes": size_bytes,
        "width": width,
        "height": height,
        "video_codec": vcodec,
        "fps": fps_val,
        "has_audio": has_audio,
        "audio_codec": acodec,
        "audio_channels": channels,
        "audio_sample_rate": sample_rate,
        "recording_line": recording_line,
    }


def detect_volume(ffmpeg_bin: str, media_path: Path) -> dict[str, Any]:
    res = run_cmd([
        ffmpeg_bin,
        "-hide_banner",
        "-i", str(media_path),
        "-af", "volumedetect",
        "-vn",
        "-f", "null",
        "-",
    ])
    output = f"{res.stdout}\n{res.stderr}"
    mean_m = re.search(r"mean_volume:\s*(-?[\d.]+|-?inf)\s*dB", output, flags=re.IGNORECASE)
    max_m = re.search(r"max_volume:\s*(-?[\d.]+|-?inf)\s*dB", output, flags=re.IGNORECASE)

    def parse_db(match: re.Match[str] | None) -> float | None:
        if not match:
            return None
        val = match.group(1).lower()
        return -999.0 if "inf" in val else float(val)

    return {
        "mean_volume_db": parse_db(mean_m),
        "max_volume_db": parse_db(max_m),
    }


def detect_silences(
    ffmpeg_bin: str,
    media_path: Path,
    duration_sec: float,
    noise_db: str = "-40dB",
    min_duration: float = 2.5,
) -> list[dict[str, Any]]:
    res = run_cmd([
        ffmpeg_bin,
        "-hide_banner",
        "-i", str(media_path),
        "-af", f"silencedetect=noise={noise_db}:d={min_duration}",
        "-vn",
        "-f", "null",
        "-",
    ])
    output = f"{res.stdout}\n{res.stderr}"
    events: list[dict[str, Any]] = []
    pending_start: float | None = None

    for line in output.splitlines():
        sm = re.search(r"silence_start:\s*([\d.]+)", line)
        if sm:
            pending_start = float(sm.group(1))
            continue
        em = re.search(r"silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)", line)
        if em:
            end_s = float(em.group(1))
            dur_s = float(em.group(2))
            start_s = pending_start if pending_start is not None else max(0.0, end_s - dur_s)
            pending_start = None
            events.append({
                "start_sec": round(start_s, 2),
                "end_sec": round(end_s, 2),
                "start_mmss": fmt_mmss(start_s),
                "end_mmss": fmt_mmss(end_s),
                "duration_sec": round(dur_s, 2),
                "gap_ge_3s": dur_s >= 3.0,
                "stall_ge_10s": dur_s >= 10.0,
            })

    if pending_start is not None and duration_sec > pending_start:
        dur_s = duration_sec - pending_start
        if dur_s >= min_duration:
            events.append({
                "start_sec": round(pending_start, 2),
                "end_sec": round(duration_sec, 2),
                "start_mmss": fmt_mmss(pending_start),
                "end_mmss": fmt_mmss(duration_sec),
                "duration_sec": round(dur_s, 2),
                "gap_ge_3s": dur_s >= 3.0,
                "stall_ge_10s": dur_s >= 10.0,
            })

    return events


def plan_windows(duration_sec: float) -> list[dict[str, Any]]:
    if duration_sec <= 0:
        return []
    if duration_sec <= 300.0:
        return [{"index": 1, "start_sec": 0.0, "end_sec": duration_sec, "sheet_count": 2}]
    if duration_sec <= 600.0:
        return [{"index": 1, "start_sec": 0.0, "end_sec": duration_sec, "sheet_count": 3}]

    windows: list[dict[str, Any]] = []
    num_windows = math.ceil(duration_sec / MAX_WINDOW_SEC)
    for i in range(num_windows):
        start_s = i * MAX_WINDOW_SEC
        end_s = min(duration_sec, (i + 1) * MAX_WINDOW_SEC)
        span = end_s - start_s
        sheet_count = 2 if span <= 300.0 else 3
        windows.append({
            "index": i + 1,
            "start_sec": round(start_s, 3),
            "end_sec": round(end_s, 3),
            "sheet_count": sheet_count,
        })
    return windows


def run_ffmpeg_with_hwaccel(
    ffmpeg_bin: str,
    hwaccel: str,
    base_args_after_input: list[str],
    input_path: Path,
    seek_args: list[str] | None = None,
) -> subprocess.CompletedProcess[str]:
    seek = seek_args or []
    use_cuda = hwaccel == "cuda"
    if use_cuda:
        cmd = [ffmpeg_bin, "-loglevel", "warning", "-y", "-hwaccel", "cuda", *seek, "-i", str(input_path), *base_args_after_input]
        res = run_cmd(cmd)
        if res.returncode == 0:
            return res
    cmd = [ffmpeg_bin, "-loglevel", "warning", "-y", *seek, "-i", str(input_path), *base_args_after_input]
    return run_cmd(cmd)


def extract_contact_sheet(
    ffmpeg_bin: str,
    media_path: Path,
    out_jpg: Path,
    start_sec: float,
    window_sec: float,
    hwaccel: str,
) -> list[str]:
    safe_window = max(window_sec, 0.5)
    step = safe_window / 9.0
    # fps=1/step matches Gen 2 tile spacing; clamp minimum for very short windows
    tile_timestamps = [fmt_mmss(start_sec + step * (idx + 0.5)) for idx in range(9)]
    vf = f"fps=9/{safe_window:.6f},scale=466:-2,tile=3x3"
    res = run_ffmpeg_with_hwaccel(
        ffmpeg_bin,
        hwaccel,
        ["-vf", vf, "-frames:v", "1", "-update", "1", "-q:v", "6", str(out_jpg)],
        media_path,
        seek_args=["-ss", f"{start_sec:.3f}", "-t", f"{safe_window:.3f}"],
    )
    if res.returncode != 0 or not out_jpg.is_file():
        raise RuntimeError(f"Failed to extract contact sheet {out_jpg.name}: {res.stderr.strip()}")
    return tile_timestamps


def extract_scene_frames(
    ffmpeg_bin: str,
    media_path: Path,
    out_dir: Path,
    duration_sec: float,
    hwaccel: str,
    max_frames: int = 6,
) -> list[dict[str, Any]]:
    scene_dir = out_dir / "scene_frames"
    scene_dir.mkdir(parents=True, exist_ok=True)
    pattern = scene_dir / "scene_%02d.jpg"
    vf = "select='gt(scene,0.18)',scale='min(1280,iw)':-2,showinfo"
    res = run_ffmpeg_with_hwaccel(
        ffmpeg_bin,
        hwaccel,
        ["-vf", vf, "-fps_mode", "vfr", "-frames:v", str(max_frames), "-q:v", "6", str(pattern)],
        media_path,
    )
    pts_times = [float(m.group(1)) for m in re.finditer(r"pts_time:\s*([\d.]+)", res.stderr or "")]
    frames: list[dict[str, Any]] = []
    for idx, img_path in enumerate(sorted(scene_dir.glob("scene_*.jpg"))):
        ts = pts_times[idx] if idx < len(pts_times) else (duration_sec * (idx + 1) / max(1, max_frames + 1))
        frames.append({
            "file": str(img_path.relative_to(out_dir).as_posix()),
            "timestamp_sec": round(ts, 2),
            "timestamp_mmss": fmt_mmss(ts),
            "size_bytes": img_path.stat().st_size,
        })
    return frames


def _register_windows_cuda_dlls() -> list[str]:
    added: list[str] = []
    if os.name != "nt":
        return added
    roots: list[Path] = []
    for sp in site.getsitepackages():
        roots.append(Path(sp))
    user_sp = site.getusersitepackages()
    if user_sp:
        roots.append(Path(user_sp))
    seen: set[str] = set()
    for root in roots:
        nvidia_dir = root / "nvidia"
        if not nvidia_dir.is_dir():
            continue
        for bin_dir in sorted(nvidia_dir.glob("*/bin")):
            resolved = str(bin_dir.resolve())
            if resolved in seen:
                continue
            seen.add(resolved)
            if hasattr(os, "add_dll_directory"):
                try:
                    os.add_dll_directory(resolved)
                except OSError:
                    pass
            os.environ["PATH"] = resolved + os.pathsep + os.environ.get("PATH", "")
            added.append(resolved)
    return added


def transcribe_optional(
    media_path: Path,
    out_dir: Path,
    mode: str,
    device_pref: str,
    model_override: str | None,
    compute_type_override: str | None,
) -> dict[str, Any]:
    if mode == "off":
        return {"status": "skipped", "reason": "disabled via --transcribe off"}

    if importlib.util.find_spec("faster_whisper") is None:
        if mode == "on":
            return {
                "status": "error",
                "reason": "faster-whisper is not installed in this Python environment (run scripts/setup-windows-gpu.ps1 on Windows RTX 5080).",
            }
        return {
            "status": "skipped",
            "reason": "faster-whisper not installed (native multimodal MP3 listening is primary)",
        }

    dll_dirs = _register_windows_cuda_dlls()
    try:
        import ctranslate2  # type: ignore[import-not-found]
        from faster_whisper import WhisperModel  # type: ignore[import-not-found]
    except Exception as exc:
        return {"status": "error", "reason": f"Failed to import faster_whisper/ctranslate2: {exc}"}

    cuda_count = 0
    try:
        cuda_count = int(ctranslate2.get_cuda_device_count())
    except Exception:
        cuda_count = 0

    candidates: list[tuple[str, str, str]] = []
    if device_pref == "cuda":
        m = model_override or "large-v3-turbo"
        ct = compute_type_override or "float16"
        candidates.append(("cuda", m, ct))
        if ct != "float32":
            candidates.append(("cuda", m, "float32"))
        candidates.append(("cpu", model_override or "small.en", "int8"))
    elif device_pref == "cpu":
        candidates.append(("cpu", model_override or "small.en", compute_type_override or "int8"))
    else:
        if cuda_count > 0:
            m = model_override or "large-v3-turbo"
            ct = compute_type_override or "float16"
            candidates.append(("cuda", m, ct))
            if ct != "float32":
                candidates.append(("cuda", m, "float32"))
        candidates.append(("cpu", model_override or "small.en", compute_type_override or "int8"))

    last_err: Exception | None = None
    for device, model_name, compute_type in candidates:
        try:
            model = WhisperModel(model_name, device=device, compute_type=compute_type)
            segments_iter, info = model.transcribe(
                str(media_path),
                vad_filter=True,
                beam_size=5,
                condition_on_previous_text=False,
            )
            segments = []
            lines = [
                "# WARNING: Supplementary faster-whisper transcript index only.",
                "# Do NOT rely on this text alone to judge TTS acoustic bugs",
                "# (e.g., 2x onset syllable clipping, robotic timbre, or Browser Voice fallback).",
                "# Always listen to the compact MP3 chunks via multimodal read_file.",
                f"# model={model_name} device={device} compute_type={compute_type}",
                "",
            ]
            for seg in segments_iter:
                item = {
                    "start_sec": round(float(seg.start), 2),
                    "end_sec": round(float(seg.end), 2),
                    "start_mmss": fmt_mmss(float(seg.start)),
                    "end_mmss": fmt_mmss(float(seg.end)),
                    "text": seg.text.strip(),
                }
                segments.append(item)
                lines.append(f"[{item['start_mmss']} - {item['end_mmss']}] {item['text']}")

            transcript_json = out_dir / "transcript.json"
            transcript_txt = out_dir / "transcript.txt"
            payload = {
                "status": "ok",
                "model": model_name,
                "device": device,
                "compute_type": compute_type,
                "language": getattr(info, "language", None),
                "language_probability": round(float(getattr(info, "language_probability", 0.0) or 0.0), 3),
                "segment_count": len(segments),
                "dll_dirs_registered": len(dll_dirs),
                "segments": segments,
            }
            transcript_json.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            transcript_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")
            return {
                "status": "ok",
                "model": model_name,
                "device": device,
                "compute_type": compute_type,
                "segment_count": len(segments),
                "transcript_json": "transcript.json",
                "transcript_txt": "transcript.txt",
            }
        except Exception as exc:
            last_err = exc
            continue

    return {"status": "error", "reason": f"All faster-whisper backends failed: {last_err}"}


def write_summary_md(out_dir: Path, packet: dict[str, Any]) -> None:
    lines = [
        f"# Debug Packet: {packet['source_filename']}",
        "",
        f"- **Type:** {packet['kind']}",
        f"- **Suggested DR ID:** `{packet['suggested_dr_id']}`",
        f"- **Recording Line:** {packet['probe']['recording_line']}",
        f"- **File Size:** {fmt_size(packet['probe']['size_bytes'])}",
    ]
    if packet.get("kind") == "video":
        vol = packet.get("volume", {})
        if vol.get("max_volume_db") is not None:
            lines.append(
                f"- **Audio Levels:** mean `{vol['mean_volume_db']} dB`, max `{vol['max_volume_db']} dB`"
            )
        lines.append(f"- **Likely Silent False-Start:** `{packet.get('likely_silent_false_start', False)}`")
        silences = packet.get("silences", [])
        lines.append(f"- **Silence Gaps (>= 2.5s):** {len(silences)}")
        if silences:
            lines.append("")
            lines.append("## Detected Silence Gaps")
            for g in silences:
                tag = "STALL (>=10s)" if g["stall_ge_10s"] else ("GAP (>=3s)" if g["gap_ge_3s"] else "PAUSE")
                lines.append(f"- `{g['start_mmss']}` – `{g['end_mmss']}` ({g['duration_sec']:.1f}s) — {tag}")

        windows = packet.get("windows", [])
        if windows:
            lines.append("")
            lines.append("## Subagent Window Plan (<= 3.5 MB budget each)")
            for w in windows:
                flag = " [OVER BUDGET]" if w["exceeds_budget"] else ""
                lines.append(
                    f"- **Window {w['index']}** (`{w['start_mmss']}` – `{w['end_mmss']}`): "
                    f"{len(w['audio_chunks'])} MP3(s), {len(w['contact_sheets'])} sheet(s), "
                    f"total `{fmt_size(w['total_media_bytes'])}`{flag}"
                )

        tr = packet.get("transcription", {})
        lines.append("")
        lines.append(f"## Transcription: `{tr.get('status', 'skipped')}`")
        if tr.get("status") == "ok":
            lines.append(
                f"- Model `{tr['model']}` on `{tr['device']}` (`{tr['compute_type']}`), "
                f"{tr['segment_count']} segments -> `{tr['transcript_txt']}`"
            )
            lines.append("- *Reminder: supplementary index only — always listen to MP3 chunks for TTS audio QA.*")
        elif tr.get("reason"):
            lines.append(f"- {tr['reason']}")
    else:
        if packet.get("compact_image"):
            lines.append(f"- **Compact Image:** `{packet['compact_image']['file']}` ({fmt_size(packet['compact_image']['size_bytes'])})")

    (out_dir / "SUMMARY.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def process_video(
    media_path: Path,
    out_dir: Path,
    suggested_dr_id: str,
    ffmpeg_bin: str,
    ffprobe_bin: str,
    args: argparse.Namespace,
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    probe = probe_media(ffprobe_bin, media_path)
    volume = detect_volume(ffmpeg_bin, media_path) if probe["has_audio"] else {"mean_volume_db": None, "max_volume_db": None}
    max_db = volume.get("max_volume_db")
    likely_silent = (
        probe["duration_sec"] < SILENT_MAX_DURATION_SEC
        and max_db is not None
        and max_db <= SILENT_THRESHOLD_DB
    )

    packet: dict[str, Any] = {
        "kind": "video",
        "source_path": str(media_path),
        "source_filename": media_path.name,
        "suggested_dr_id": suggested_dr_id,
        "probe": probe,
        "volume": volume,
        "likely_silent_false_start": likely_silent,
        "silences": [],
        "windows": [],
        "scene_frames": [],
        "transcription": {"status": "skipped", "reason": "not run"},
    }

    if likely_silent and not args.force:
        packet["transcription"] = {
            "status": "skipped",
            "reason": f"likely silent false-start ({probe['duration_sec']:.1f}s, max {max_db} dB); pass --force to extract",
        }
        (out_dir / "packet.json").write_text(json.dumps(packet, indent=2) + "\n", encoding="utf-8")
        write_summary_md(out_dir, packet)
        return packet

    if probe["has_audio"]:
        packet["silences"] = detect_silences(ffmpeg_bin, media_path, probe["duration_sec"])

    windows_spec = plan_windows(probe["duration_sec"])
    for wspec in windows_spec:
        w_start = wspec["start_sec"]
        w_end = wspec["end_sec"]
        w_span = max(0.5, w_end - w_start)
        w_idx = wspec["index"]

        audio_chunks: list[dict[str, Any]] = []
        if probe["has_audio"]:
            chunk_count = math.ceil(w_span / MAX_AUDIO_CHUNK_SEC)
            for ci in range(chunk_count):
                c_start = w_start + ci * MAX_AUDIO_CHUNK_SEC
                c_end = min(w_end, c_start + MAX_AUDIO_CHUNK_SEC)
                c_dur = c_end - c_start
                if c_dur <= 0.1:
                    continue
                fname = f"audio_w{w_idx}_p{ci + 1}_{fmt_mmss_compact(c_start)}_{fmt_mmss_compact(c_end)}.mp3"
                out_mp3 = out_dir / fname
                res = run_cmd([
                    ffmpeg_bin,
                    "-loglevel", "warning",
                    "-y",
                    "-ss", f"{c_start:.3f}",
                    "-t", f"{c_dur:.3f}",
                    "-i", str(media_path),
                    "-vn",
                    "-ac", "1",
                    "-ar", "16000",
                    "-b:a", "32k",
                    str(out_mp3),
                ])
                if res.returncode != 0 or not out_mp3.is_file():
                    raise RuntimeError(f"Failed to extract audio chunk {fname}: {res.stderr.strip()}")
                audio_chunks.append({
                    "file": fname,
                    "start_sec": round(c_start, 2),
                    "end_sec": round(c_end, 2),
                    "start_mmss": fmt_mmss(c_start),
                    "end_mmss": fmt_mmss(c_end),
                    "size_bytes": out_mp3.stat().st_size,
                })

        contact_sheets: list[dict[str, Any]] = []
        sheet_count = wspec["sheet_count"]
        sheet_span = w_span / sheet_count
        for si in range(sheet_count):
            s_start = w_start + si * sheet_span
            s_end = min(w_end, s_start + sheet_span)
            s_dur = max(0.5, s_end - s_start)
            fname = f"sheet_w{w_idx}_{si + 1}_{fmt_mmss_compact(s_start)}_{fmt_mmss_compact(s_end)}.jpg"
            out_jpg = out_dir / fname
            tile_ts = extract_contact_sheet(ffmpeg_bin, media_path, out_jpg, s_start, s_dur, args.hwaccel)
            contact_sheets.append({
                "file": fname,
                "start_sec": round(s_start, 2),
                "end_sec": round(s_end, 2),
                "start_mmss": fmt_mmss(s_start),
                "end_mmss": fmt_mmss(s_end),
                "tile_timestamps": tile_ts,
                "size_bytes": out_jpg.stat().st_size,
            })

        total_bytes = sum(c["size_bytes"] for c in audio_chunks) + sum(s["size_bytes"] for s in contact_sheets)
        packet["windows"].append({
            "index": w_idx,
            "start_sec": round(w_start, 2),
            "end_sec": round(w_end, 2),
            "start_mmss": fmt_mmss(w_start),
            "end_mmss": fmt_mmss(w_end),
            "offset_note": f"Add +{fmt_mmss(w_start)} to window-relative times when citing absolute MM:SS.",
            "audio_chunks": audio_chunks,
            "contact_sheets": contact_sheets,
            "total_media_bytes": total_bytes,
            "exceeds_budget": total_bytes > SUBAGENT_BUDGET_BYTES,
        })

    if args.scene_frames:
        packet["scene_frames"] = extract_scene_frames(ffmpeg_bin, media_path, out_dir, probe["duration_sec"], args.hwaccel)

    if probe["has_audio"]:
        packet["transcription"] = transcribe_optional(
            media_path,
            out_dir,
            args.transcribe,
            args.device,
            args.whisper_model,
            args.compute_type,
        )
    else:
        packet["transcription"] = {"status": "skipped", "reason": "recording has no audio stream"}

    (out_dir / "packet.json").write_text(json.dumps(packet, indent=2) + "\n", encoding="utf-8")
    write_summary_md(out_dir, packet)
    return packet


def process_image(
    media_path: Path,
    out_dir: Path,
    suggested_dr_id: str,
    ffmpeg_bin: str,
    ffprobe_bin: str,
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    probe = probe_media(ffprobe_bin, media_path)
    out_jpg = out_dir / "screenshot_compact.jpg"
    res = run_cmd([
        ffmpeg_bin,
        "-loglevel", "warning",
        "-y",
        "-i", str(media_path),
        "-vf", "scale='min(1400,iw)':-2",
        "-q:v", "6",
        str(out_jpg),
    ])
    if res.returncode != 0 or not out_jpg.is_file():
        raise RuntimeError(f"Failed to compact screenshot {media_path.name}: {res.stderr.strip()}")

    packet: dict[str, Any] = {
        "kind": "image",
        "source_path": str(media_path),
        "source_filename": media_path.name,
        "suggested_dr_id": suggested_dr_id,
        "probe": probe,
        "compact_image": {
            "file": out_jpg.name,
            "size_bytes": out_jpg.stat().st_size,
        },
    }
    (out_dir / "packet.json").write_text(json.dumps(packet, indent=2) + "\n", encoding="utf-8")
    write_summary_md(out_dir, packet)
    return packet


def scan_artefacts(artefacts_dir: Path, reports_dir: Path) -> dict[str, Any]:
    processed_map, next_dr_id = load_existing_reports(reports_dir)
    result: dict[str, Any] = {
        "artefacts_dir": str(artefacts_dir),
        "dir_exists": artefacts_dir.is_dir(),
        "next_dr_id": next_dr_id,
        "processed_count": 0,
        "pending_count": 0,
        "processed": [],
        "pending": [],
    }
    if not artefacts_dir.is_dir():
        return result

    for entry in sorted(artefacts_dir.iterdir(), key=lambda p: p.name.lower()):
        if not entry.is_file() or entry.name.startswith("."):
            continue
        ext = entry.suffix.lower()
        if ext not in SUPPORTED_EXTS:
            continue
        kind = "video" if ext in VIDEO_EXTS else "image"
        norm = normalize_name(entry.name)
        item = {
            "filename": entry.name,
            "path": str(entry),
            "kind": kind,
            "size_bytes": entry.stat().st_size,
            "size": fmt_size(entry.stat().st_size),
        }
        if norm in processed_map:
            item["dr_id"] = processed_map[norm]
            result["processed"].append(item)
        else:
            result["pending"].append(item)

    result["processed_count"] = len(result["processed"])
    result["pending_count"] = len(result["pending"])
    return result


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Prepare compact debug packets from VoxBridge screen recordings and screenshots."
    )
    parser.add_argument("files", nargs="*", help="Specific video/image files to process.")
    parser.add_argument("--repo-root", default=str(DEFAULT_REPO_ROOT), help="Path to voxbridge-tts repository root.")
    parser.add_argument("--dir", dest="artefacts_dir", default=None, help="Override artefacts folder path.")
    parser.add_argument("--out", dest="out_dir", default=None, help="Output directory (single file or parent folder for --all-pending).")
    parser.add_argument("--scan", action="store_true", help="List processed vs. pending artefacts and exit.")
    parser.add_argument("--json", action="store_true", help="Emit JSON output for --scan.")
    parser.add_argument("--all-pending", action="store_true", help="Process all pending artefacts not yet referenced in docs/debug-reports/DR-*.md.")
    parser.add_argument("--force", action="store_true", help="Extract media even if clip is flagged as a silent false-start.")
    parser.add_argument("--hwaccel", choices=("auto", "cuda", "none"), default="none", help="Optional ffmpeg decode hwaccel (default: none).")
    parser.add_argument("--scene-frames", action="store_true", help="Also extract up to 6 scene-change keyframes per video.")
    parser.add_argument("--transcribe", choices=("auto", "on", "off"), default="auto", help="Optional faster-whisper transcript pass (default: auto).")
    parser.add_argument("--device", choices=("auto", "cuda", "cpu"), default="auto", help="faster-whisper device preference.")
    parser.add_argument("--whisper-model", default=None, help="Override faster-whisper model name (default: large-v3-turbo on CUDA, small.en on CPU).")
    parser.add_argument("--compute-type", default=None, help="Override faster-whisper compute_type (default: float16 on CUDA, int8 on CPU).")
    return parser


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

    parser = build_parser()
    args = parser.parse_args(argv)

    repo_root = Path(args.repo_root).expanduser().resolve()
    reports_dir = repo_root / "docs" / "debug-reports"
    artefacts_dir = resolve_artefacts_dir(repo_root, args.artefacts_dir)

    if args.scan or (not args.files and not args.all_pending):
        report = scan_artefacts(artefacts_dir, reports_dir)
        if args.json:
            print(json.dumps(report, indent=2))
        else:
            print(f"Artefacts folder: {report['artefacts_dir']} ({'found' if report['dir_exists'] else 'not found yet'})")
            print(f"Next DR ID:       {report['next_dr_id']}")
            print(f"Processed:        {report['processed_count']}")
            print(f"Pending:          {report['pending_count']}")
            if not report["dir_exists"]:
                print("Tip: Create this folder or pass --dir <path> / set VOXBRIDGE_ARTEFACTS_DIR.")
            for item in report["pending"]:
                print(f"  [PENDING] ({item['kind']}) {item['filename']} ({item['size']})")
            for item in report["processed"]:
                print(f"  [DONE {item['dr_id']}] {item['filename']}")
        return 0

    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")
    if not ffmpeg_bin or not ffprobe_bin:
        print(
            "ERROR: ffmpeg and ffprobe are required on PATH.\n"
            "  Windows: winget install -e --id Gyan.FFmpeg  (or scripts/setup-windows-gpu.ps1)\n"
            "  macOS:   brew install ffmpeg\n"
            "  Linux:   sudo apt-get install -y ffmpeg",
            file=sys.stderr,
        )
        return 1

    _, next_dr_id = load_existing_reports(reports_dir)
    next_num = int(next_dr_id.split("-")[1])

    targets: list[Path] = []
    if args.all_pending:
        scan = scan_artefacts(artefacts_dir, reports_dir)
        if not scan["dir_exists"]:
            print(f"Artefacts folder not found: {scan['artefacts_dir']}", file=sys.stderr)
            return 1
        targets = [Path(item["path"]) for item in scan["pending"]]
        if not targets:
            print("No pending debug artefacts found.")
            return 0
    else:
        for f in args.files:
            p = Path(f).expanduser().resolve()
            if not p.is_file():
                print(f"ERROR: File not found: {p}", file=sys.stderr)
                return 1
            if p.suffix.lower() not in SUPPORTED_EXTS:
                print(f"ERROR: Unsupported media format: {p.name}", file=sys.stderr)
                return 1
            targets.append(p)

    packets_root = Path(args.out_dir).expanduser().resolve() if args.out_dir else (repo_root / ".debug-packets")
    single_explicit_out = bool(args.out_dir) and len(targets) == 1 and not args.all_pending

    for idx, media_path in enumerate(targets):
        suggested = f"DR-{next_num + idx:03d}"
        out_dir = packets_root if single_explicit_out else (packets_root / safe_slug(media_path.name))
        ext = media_path.suffix.lower()
        print(f"Processing [{suggested}] {media_path.name} -> {out_dir}")
        if ext in VIDEO_EXTS:
            pkt = process_video(media_path, out_dir, suggested, ffmpeg_bin, ffprobe_bin, args)
            if pkt["likely_silent_false_start"] and not args.force:
                print(f"  TRIAGE: Likely silent false-start ({pkt['probe']['duration_sec']:.1f}s, max {pkt['volume']['max_volume_db']} dB)")
            else:
                print(
                    f"  OK: {pkt['probe']['recording_line']} | {len(pkt['windows'])} window(s), "
                    f"{len(pkt['silences'])} silence gap(s), transcribe={pkt['transcription']['status']}"
                )
        else:
            pkt = process_image(media_path, out_dir, suggested, ffmpeg_bin, ffprobe_bin)
            print(f"  OK: {pkt['probe']['recording_line']} -> {pkt['compact_image']['file']} ({fmt_size(pkt['compact_image']['size_bytes'])})")

    return 0


if __name__ == "__main__":
    sys.exit(main())
