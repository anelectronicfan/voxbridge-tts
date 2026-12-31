#!/usr/bin/env python3
"""
Zero-dependency builder for VoxBridge TTS (Chromium & Firefox Manifest V3).
Produces ready-to-load extensions in dist/chrome/ and dist/firefox/.
"""

import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import zipfile
import zlib
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
DIST = ROOT / "dist"
ICONS_DIR = SRC / "icons"

CONTENT_BUNDLE_ORDER = [
    SRC / "shared" / "browser-api.js",
    SRC / "shared" / "constants.js",
    SRC / "shared" / "text-processing.js",
    SRC / "content" / "site-rules.js",
    SRC / "content" / "readability.js",
    SRC / "content" / "highlighter.js",
    SRC / "content" / "playback-config.js",
    SRC / "content" / "route-watcher.js",
    SRC / "content" / "media-session.js",
    SRC / "content" / "audio-output.js",
    SRC / "content" / "audio-queue.js",
    SRC / "content" / "player-assets.js",
    SRC / "content" / "player-ui.js",
    SRC / "content" / "content.js",
]


def png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    chunk = chunk_type + data
    return struct.pack("!I", len(data)) + chunk + struct.pack("!I", zlib.crc32(chunk) & 0xFFFFFFFF)


def make_icon_png(size: int) -> bytes:
    """Renders a crisp indigo-to-violet squircle icon with white equalizer waveform bars."""
    width = height = size
    rows = []
    radius = size * 0.24
    # Equalizer bar specs: (center_x_frac, half_width_frac, half_height_frac)
    bars = [
        (0.28, 0.055, 0.14),
        (0.42, 0.055, 0.27),
        (0.56, 0.055, 0.20),
        (0.70, 0.055, 0.30),
    ]

    for y in range(height):
        row = bytearray([0])  # Filter type 0 (None)
        ny = (y + 0.5) / height
        for x in range(width):
            nx = (x + 0.5) / width

            # Rounded rectangle SDF
            cx = abs(x + 0.5 - width / 2.0) - (width / 2.0 - radius - 0.5)
            cy = abs(y + 0.5 - height / 2.0) - (height / 2.0 - radius - 0.5)
            dist = math.hypot(max(cx, 0.0), max(cy, 0.0)) + min(max(cx, cy), 0.0) - radius
            alpha = max(0.0, min(1.0, 0.5 - dist))

            if alpha <= 0.0:
                row.extend((0, 0, 0, 0))
                continue

            # Rich diagonal gradient: indigo (#4f46e5) -> violet (#7c3aed) -> sky accent (#38bdf8)
            t = max(0.0, min(1.0, (nx * 0.65 + ny * 0.75) * 0.85))
            r = int(79 + (124 - 79) * t)
            g = int(70 + (58 - 70) * t + 32 * (1.0 - ny) * nx)
            b = int(229 + (237 - 229) * t)

            # Check if inside any capsule bar
            bar_alpha = 0.0
            for bx, bw, bh in bars:
                dx = abs(nx - bx)
                dy = abs(ny - 0.5)
                # Capsule SDF in normalized coords
                cap_r = bw
                inner_h = max(0.0, bh - cap_r)
                d_bar = math.hypot(dx, max(dy - inner_h, 0.0)) - cap_r
                cov = max(0.0, min(1.0, 0.5 - d_bar * size))
                if cov > bar_alpha:
                    bar_alpha = cov

            if bar_alpha > 0.0:
                r = int(r * (1.0 - bar_alpha) + 255 * bar_alpha)
                g = int(g * (1.0 - bar_alpha) + 255 * bar_alpha)
                b = int(b * (1.0 - bar_alpha) + 255 * bar_alpha)

            row.extend((max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b)), int(alpha * 255)))
        rows.append(bytes(row))

    raw = b"".join(rows)
    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", ihdr)
        + png_chunk(b"IDAT", zlib.compress(raw, level=9))
        + png_chunk(b"IEND", b"")
    )


def ensure_icons():
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for sz in (16, 32, 48, 128):
        icon_path = ICONS_DIR / f"icon-{sz}.png"
        if not icon_path.exists():
            icon_path.write_bytes(make_icon_png(sz))


def strip_esm_syntax(code: str) -> str:
    # Remove single-line and multi-line ES imports
    code = re.sub(
        r"^\s*import\s+[\s\S]*?from\s+['\"][^'\"]+['\"]\s*;?\s*$",
        "",
        code,
        flags=re.MULTILINE,
    )
    # Strip export keyword on declarations
    code = re.sub(
        r"^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)",
        "",
        code,
        flags=re.MULTILINE,
    )
    stripped = code.strip()

    # Guard against unsupported ESM forms (side-effect imports, dynamic import(), export default, export { ... }, export *)
    leftover = re.search(
        r"^\s*(?:import\s+['\"]|import\s*\(|export\s+default\b|export\s*\{|export\s*\*)",
        stripped,
        flags=re.MULTILINE,
    )
    if leftover:
        raise ValueError(f"Unsupported ES module syntax survived strip_esm_syntax: {leftover.group(0).strip()!r}")
    return stripped


def extract_top_level_declarations(code: str) -> list[str]:
    """Return top-level (column-0) function, class, const, let, and var identifiers."""
    names = []
    pattern = re.compile(
        r"^(?:async\s+function|function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b",
        flags=re.MULTILINE,
    )
    for m in pattern.finditer(code):
        names.append(m.group(1))
    return names


def resolve_build_info() -> dict:
    base = json.loads((SRC / "manifest.base.json").read_text(encoding="utf-8"))
    version = str(base.get("version", "1.0.0"))

    commit_short = "nogit"
    try:
        res = subprocess.run(
            ["git", "-C", str(ROOT), "rev-parse", "--short=7", "HEAD"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip():
            commit_short = res.stdout.strip()
    except OSError:
        pass

    dirty = False
    if commit_short != "nogit":
        try:
            st = subprocess.run(
                ["git", "-C", str(ROOT), "status", "--porcelain", "--untracked-files=no"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=False,
            )
            if st.returncode == 0 and st.stdout.strip():
                dirty = True
        except OSError:
            pass

    commit = f"{commit_short}-dirty" if dirty and commit_short != "nogit" else commit_short

    commit_date = ""
    if commit_short != "nogit":
        try:
            dt_res = subprocess.run(
                ["git", "-C", str(ROOT), "show", "-s", "--format=%cI", "HEAD"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=False,
            )
            raw_date = dt_res.stdout.strip() if dt_res.returncode == 0 else ""
            if raw_date:
                commit_date = (
                    datetime.fromisoformat(raw_date)
                    .astimezone(timezone.utc)
                    .strftime("%Y-%m-%dT%H:%M:%SZ")
                )
        except (OSError, ValueError):
            commit_date = ""

    return {
        "version": version,
        "commit": commit,
        "dirty": dirty,
        "commitDate": commit_date,
        "label": f"v{version} ({commit})",
    }


def stamp_build_info_js(code: str, build_info: dict) -> str:
    stamped, count = re.subn(
        r"(const\s+BUILD_INFO\s*=\s*)\{[\s\S]*?\};",
        lambda m: m.group(1) + json.dumps(build_info) + ";",
        code,
        count=1,
    )
    if count != 1:
        raise ValueError("Could not locate BUILD_INFO declaration to stamp")
    return stamped


def build_content_bundle(build_info: dict | None = None) -> str:
    info = build_info or resolve_build_info()
    parts = [
        "// Auto-generated by scripts/build.py — do not edit directly.",
        "(() => {",
        "  'use strict';",
    ]
    seen_decls: dict[str, Path] = {}
    collisions: list[str] = []

    for file_path in CONTENT_BUNDLE_ORDER:
        rel = file_path.relative_to(ROOT)
        body = strip_esm_syntax(file_path.read_text(encoding="utf-8"))
        if file_path.name == "constants.js":
            body = stamp_build_info_js(body, info)
        for ident in extract_top_level_declarations(body):
            if ident in seen_decls:
                collisions.append(f"{ident!r} declared in both {seen_decls[ident]} and {rel}")
            else:
                seen_decls[ident] = rel
        parts.append(f"\n  // ===== {rel} =====")
        parts.append(body)

    if collisions:
        raise ValueError(
            "Duplicate top-level declarations in content.bundle.js would silently shadow each other:\n  - "
            + "\n  - ".join(collisions)
        )

    parts.append("\n})();\n")
    return "\n".join(parts)


def build_manifest(target: str, build_info: dict | None = None) -> dict:
    info = build_info or resolve_build_info()
    base = json.loads((SRC / "manifest.base.json").read_text(encoding="utf-8"))
    if target == "chrome":
        base["version_name"] = info["label"]
        base["permissions"] = ["contextMenus", "storage", "activeTab", "scripting", "offscreen"]
        base["background"] = {
            "service_worker": "background/index.js",
            "type": "module",
        }
    elif target == "firefox":
        base["permissions"] = ["contextMenus", "storage", "activeTab", "scripting"]
        base["background"] = {
            "scripts": ["background/index.js"],
            "type": "module",
        }
        base["browser_specific_settings"] = {
            "gecko": {
                "id": "voxbridge-tts@local.dev",
                "strict_min_version": "115.0",
            },
            "gecko_android": {
                "strict_min_version": "120.0",
            },
        }
    else:
        raise ValueError(f"Unknown target: {target}")
    return base


def clear_dir_contents(dir_path: Path):
    dir_path.mkdir(parents=True, exist_ok=True)
    for child in list(dir_path.iterdir()):
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()


def copy_tree_filtered(src_dir: Path, dst_dir: Path, exclude_names=()):
    dst_dir.mkdir(parents=True, exist_ok=True)
    for item in src_dir.iterdir():
        if item.name in exclude_names:
            continue
        dest = dst_dir / item.name
        if item.is_dir():
            copy_tree_filtered(item, dest, exclude_names)
        else:
            shutil.copy2(item, dest)


def build_target(target: str, content_bundle: str, build_info: dict | None = None):
    info = build_info or resolve_build_info()
    out_dir = DIST / target
    # Clear children in-place so Chrome/Edge keeps its unpacked directory handle on Windows (US-18)
    clear_dir_contents(out_dir)

    # Copy shared source directories
    for folder in ("shared", "providers", "background", "popup", "options", "icons"):
        src_folder = SRC / folder
        if src_folder.exists():
            copy_tree_filtered(src_folder, out_dir / folder)

    # Stamp BUILD_INFO inside copied shared/constants.js for popup/options/background modules
    constants_out = out_dir / "shared" / "constants.js"
    if constants_out.is_file():
        constants_out.write_text(
            stamp_build_info_js(constants_out.read_text(encoding="utf-8"), info),
            encoding="utf-8",
        )

    # Offscreen document for Chromium
    if target == "chrome" and (SRC / "offscreen").exists():
        copy_tree_filtered(SRC / "offscreen", out_dir / "offscreen")

    # Optional bundled Kokoro-82M vendor runtime (if fetched via fetch-kokoro-runtime.py)
    if (SRC / "vendor").exists():
        copy_tree_filtered(SRC / "vendor", out_dir / "vendor")

    # Write bundled content script
    content_dir = out_dir / "content"
    content_dir.mkdir(parents=True, exist_ok=True)
    (content_dir / "content.bundle.js").write_text(content_bundle, encoding="utf-8")

    # Write build provenance metadata
    (out_dir / "build-info.json").write_text(
        json.dumps(info, indent=2) + "\n", encoding="utf-8"
    )

    # Write target-specific manifest.json
    manifest = build_manifest(target, info)
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
    )

    return out_dir


def package_zip(source_dir: Path, zip_path: Path):
    if zip_path.exists():
        zip_path.unlink()
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(source_dir.rglob("*")):
            if file_path.is_file():
                zf.write(file_path, file_path.relative_to(source_dir))


def main():
    ensure_icons()
    build_info = resolve_build_info()
    content_bundle = build_content_bundle(build_info)

    chrome_dir = build_target("chrome", content_bundle, build_info)
    firefox_dir = build_target("firefox", content_bundle, build_info)

    package_zip(chrome_dir, DIST / "voxbridge-chrome.zip")
    package_zip(firefox_dir, DIST / "voxbridge-firefox.xpi")

    kokoro_ready = (SRC / "vendor" / "kokoro" / "kokoro.mjs").exists()
    print(f"Built Chromium extension -> {chrome_dir}")
    print(f"Built Firefox extension  -> {firefox_dir}")
    print(f"Packaged archives        -> {DIST / 'voxbridge-chrome.zip'}, {DIST / 'voxbridge-firefox.xpi'}")
    print(f"Build provenance         -> {build_info['label']} ({build_info['commitDate'] or 'no-date'})")
    print(f"In-browser Kokoro-82M    -> {'bundled' if kokoro_ready else 'not bundled yet (run scripts/fetch-kokoro-runtime.py to enable)'}")


if __name__ == "__main__":
    main()
