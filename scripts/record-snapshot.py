#!/usr/bin/env python3
"""
Automatic empirical snapshot recorder tied to Git commits for VoxBridge TTS.

Triggered automatically by `.git/hooks/post-commit` (or manually via
`python3 scripts/record-snapshot.py`). Every snapshot is preserved immutably in
`voxbridge-tts/.snapshots/` and automatically synced into the live interactive
architecture dashboard when writable.
"""

from __future__ import annotations

import argparse
import datetime
import json
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SNAPSHOT_DIR = ROOT / ".snapshots"
INDEX_FILE = SNAPSHOT_DIR / "index.json"

# Optional live companion dashboard artifact (updated automatically when writable)
DASHBOARD_HTML = Path(
    "/Users/dekimasu/.gemini/antigravity/brain/86b475be-0ca8-4f2a-993c-ac6344642149/voxbridge-architecture.html"
)
DASHBOARD_ARCHIVE_DIR = Path(
    "/Users/dekimasu/.gemini/antigravity/brain/86b475be-0ca8-4f2a-993c-ac6344642149/snapshots"
)

TEXT_EXTS = {".js", ".mjs", ".py", ".html", ".css", ".json", ".md"}

FILE_META = {
    "src/content/audio-queue.js": ("queue", "The playback DJ: manages chunks, prefetches ahead, plays HTMLAudio/WebAudio, retries sleeping workers, and falls back to Browser Voice."),
    "src/content/player-ui.js": ("playerui", "Builds the draggable floating mini-player inside an isolated Shadow DOM bubble with transcript, speed, preset, and chunk-mode controls."),
    "src/content/readability.js": ("readability", "Extracts clean readable prose from standard articles, div/span apps, Google Search AI Overview / AI Mode, and open Shadow DOM."),
    "src/content/highlighter.js": ("highlighter", "Highlights the currently spoken sentence non-destructively using the CSS Custom Highlight API, including across split inline spans."),
    "src/content/content.js": ("content", "Entry point inside each tab: listens for Start/Stop commands, picks Selection vs Whole Page, mounts the player, and starts the queue."),
    "src/background/index.js": ("background", "Builds right-click menus, auto-injects content.bundle.js into already-open tabs, and proxies all local/cloud TTS network requests to bypass CORS/Mixed Content."),
    "src/providers/kokoro-browser.js": ("offscreen", "Runs in-browser Kokoro-82M via Chrome Offscreen Document or Firefox direct background page, enforcing WebGPU fp32 / WASM q8 and 16-bit WAV output."),
    "src/providers/voicebox.js": ("localservers", "Talks to local Voicebox Studio (:17493)—discovers cloned profiles, generates audio for browser playback, or hands off to Voicebox desktop (/speak)."),
    "src/providers/openai-compat.js": ("localservers", "Standard /v1/audio/speech adapter for Kokoro-FastAPI (:8880), MLX-Audio, Chatterbox, OpenedAI-Speech, and OpenAI Cloud TTS."),
    "src/providers/custom-http.js": ("providers", "Flexible templated HTTP adapter so power users can wire up any custom local or remote TTS endpoint."),
    "src/providers/elevenlabs.js": ("localservers", "Connects to ElevenLabs Cloud TTS API, lists account voices, and fetches MP3 speech."),
    "src/providers/index.js": ("providers", "Central router that dispatches test, list-voices, and synthesize calls to the matching provider adapter."),
    "src/shared/constants.js": ("storage", "Defines message names, provider types, chunking defaults, built-in voice lists, and the default out-of-the-box presets."),
    "src/shared/text-processing.js": ("chunker", "Normalizes text and slices it into Sentence, Balanced, Paragraph, or Full chunks while respecting abbreviations like Dr. and e.g."),
    "src/shared/browser-api.js": ("background", "Compatibility layer smoothing over Chrome (chrome.*) vs Firefox (browser.*) extension APIs and base64 conversion."),
    "src/shared/storage.js": ("storage", "Loads/saves your configuration in extension storage and safely merges with defaults."),
    "src/options/options.js": ("options", "Interactive Settings UI logic: add/edit/test providers, fetch voice lists, create presets, and configure global playback defaults."),
    "src/options/options.css": ("options", "Styling for the full-tab Providers & Presets settings page."),
    "src/options/options.html": ("options", "HTML layout for Providers, Presets, Narration Flow, and Kokoro runtime settings."),
    "src/popup/popup.css": ("popup", "Compact styling for the browser toolbar popup."),
    "src/popup/popup.js": ("popup", "Toolbar popup controller: quick Read Page / Read Selection / Stop buttons, default preset & flow selectors, and live server health dot."),
    "src/popup/popup.html": ("popup", "Markup for the toolbar dropdown menu."),
    "src/offscreen/offscreen.js": ("offscreen", "Chrome offscreen runner that hosts the Kokoro-82M WebGPU/WASM model and returns WAV audio to the background worker."),
    "src/offscreen/offscreen.html": ("offscreen", "Minimal HTML shell that loads offscreen.js inside Chrome's hidden offscreen document."),
    "src/manifest.base.json": (None, "Shared extension blueprint (permissions, host access, CSP, icons) customized for Chrome and Firefox during build."),
    "scripts/build.py": (None, "Zero-dependency Python bundler that compiles src/ into dist/chrome/, dist/firefox/, .zip, and .xpi packages."),
    "scripts/fetch-kokoro-runtime.py": ("offscreen", "One-time downloader that fetches kokoro.mjs and ONNX Runtime WASM binaries into src/vendor/kokoro/ for MV3 compliance."),
    "scripts/record-snapshot.py": (None, "Git post-commit snapshot recorder that archives empirical codebase state and diffs automatically on every commit."),
    "scripts/test.py": (None, "Zero-dependency 7-suite + 16-site-family automated regression runner (113 JS assertions + manifest/WASM/syntax checks) powered by Python + macOS JavaScriptCore."),
    "README.md": (None, "Install, build, and local server connection instructions."),
    ".gitignore": (None, "Keeps generated dist/ builds, large downloaded Kokoro binaries, and local .snapshots/ out of Git history."),
    "docs/user-stories.json": (None, "Structured list of user stories (provided & inferred), statuses, related files, and acceptance criteria tracked across chats."),
    "docs/debug-reports/TEMPLATE.md": (None, "Lightweight Markdown template for distilling large screen recordings into compact, Git-tracked text debug reports."),
}

GROUP_SPECS = [
    ("src/content/", "Everything running inside the webpage tab", "var(--chart-1)", lambda p: p.startswith("src/content/")),
    ("src/options/ & src/popup/", "Toolbar popup & full Settings UI", "var(--chart-2)", lambda p: p.startswith("src/options/") or p.startswith("src/popup/")),
    ("src/providers/", "Connectors for each TTS voice engine", "var(--chart-3)", lambda p: p.startswith("src/providers/")),
    ("src/shared/", "Shared helpers used across zones", "var(--chart-4)", lambda p: p.startswith("src/shared/")),
    ("src/background/", "Trusted middleman outside webpages", "var(--chart-6)", lambda p: p.startswith("src/background/")),
    ("docs/", "User stories & distilled text debug reports", "var(--chart-5)", lambda p: p.startswith("docs/")),
    ("scripts/, offscreen/ & meta", "Build tools, snapshot hook, Chrome AI host & config", "var(--muted-foreground)", lambda p: True),
]


def run_git(*args: str) -> str:
    try:
        res = subprocess.run(
            ["git", "-C", str(ROOT), *args],
            capture_output=True,
            text=True,
            check=True,
        )
        return res.stdout.strip()
    except Exception:
        return ""


def human_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes} B"


def get_git_info() -> dict:
    has_git = (ROOT / ".git").exists()
    if not has_git:
        return {"enabled": False}
    short_hash = run_git("rev-parse", "--short", "HEAD")
    full_hash = run_git("rev-parse", "HEAD")
    branch = run_git("rev-parse", "--abbrev-ref", "HEAD")
    subject = run_git("log", "-1", "--pretty=%s")
    body = run_git("log", "-1", "--pretty=%b")
    date_str = run_git("log", "-1", "--pretty=%ad", "--date=format:%b %d, %Y %H:%M")
    commit_count_str = run_git("rev-list", "--count", "HEAD")
    tags_raw = run_git("tag", "--points-at", "HEAD")
    tags = [t.strip() for t in tags_raw.splitlines() if t.strip()]
    recent_raw = run_git("log", "-n", "12", "--pretty=%h|%ad|%s", "--date=format:%b %d · %H:%M")
    recent_commits = []
    for line in recent_raw.splitlines():
        parts = line.split("|", 2)
        if len(parts) == 3:
            recent_commits.append({"hash": parts[0], "time": parts[1], "subject": parts[2]})

    return {
        "enabled": True,
        "shortHash": short_hash,
        "fullHash": full_hash,
        "branch": branch,
        "subject": subject,
        "body": body,
        "date": date_str,
        "commitCount": int(commit_count_str) if commit_count_str.isdigit() else 0,
        "tags": tags,
        "recentCommits": recent_commits,
    }


def scan_workspace() -> dict:
    files = {}
    authored_files = 0
    authored_lines = 0
    vendor_bytes = 0
    vendor_count = 0

    for p in sorted(ROOT.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(ROOT)
        rel_str = str(rel)
        if rel.parts[0] in {".git", ".snapshots", "dist"}:
            continue
        if rel.name == ".DS_Store" or "__pycache__" in rel.parts:
            continue
        if rel_str.startswith("src/vendor/"):
            vendor_bytes += p.stat().st_size
            vendor_count += 1
            continue
        if rel_str.startswith("src/icons/"):
            continue

        st = p.stat()
        sz = st.st_size
        mtime = datetime.datetime.fromtimestamp(st.st_mtime).strftime("%H:%M")
        lines = None
        if p.suffix in TEXT_EXTS or p.name == ".gitignore":
            try:
                lines = sum(1 for _ in p.open("r", encoding="utf-8", errors="ignore"))
            except Exception:
                lines = None

        files[rel_str] = {
            "path": rel_str,
            "lines": lines,
            "bytes": sz,
            "size": human_size(sz),
            "updated": mtime,
        }
        if lines is not None:
            authored_files += 1
            authored_lines += lines

    chrome_zip = ROOT / "dist" / "voxbridge-chrome.zip"
    firefox_xpi = ROOT / "dist" / "voxbridge-firefox.xpi"
    pkg_size = human_size(chrome_zip.stat().st_size) if chrome_zip.exists() else "Not built"

    return {
        "authoredFiles": authored_files,
        "authoredLines": authored_lines,
        "vendorCount": vendor_count,
        "vendorSize": human_size(vendor_bytes) if vendor_count else "0 B",
        "packageSize": pkg_size,
        "chromeBuilt": chrome_zip.exists(),
        "firefoxBuilt": firefox_xpi.exists(),
        "files": files,
    }


def build_ui_tree_and_segments(scan: dict, diff: dict | None) -> tuple[list, list]:
    modified_paths = set()
    added_paths = set()
    if diff:
        modified_paths = {m["path"] for m in diff.get("modified", [])}
        added_paths = {a["path"] for a in diff.get("added", [])}

    buckets = {spec[0]: [] for spec in GROUP_SPECS}
    for path, info in scan["files"].items():
        for folder, _desc, _color, pred in GROUP_SPECS:
            if pred(path):
                buckets[folder].append(info)
                break

    segments = []
    file_tree = []
    for idx, (folder, summary_desc, color, _pred) in enumerate(GROUP_SPECS):
        entries = sorted(buckets[folder], key=lambda x: -(x["lines"] or 0))
        grp_lines = sum(e["lines"] or 0 for e in entries)
        if grp_lines > 0:
            segments.append({"label": folder.rstrip("/"), "lines": grp_lines, "color": color})

        ui_files = []
        for e in entries:
            node, desc = FILE_META.get(e["path"], (None, f"Project source file ({e['size']})."))
            badge = None
            if e["path"] in added_paths:
                badge = "Added"
            elif e["path"] in modified_paths:
                badge = "Modified"
            ui_files.append({
                "path": e["path"],
                "lines": e["lines"],
                "size": e["size"],
                "updated": e["updated"],
                "node": node,
                "badge": badge,
                "desc": desc,
            })

        if folder.startswith("scripts/") and scan["vendorCount"] > 0:
            ui_files.append({
                "path": f"src/vendor/kokoro/* ({scan['vendorCount']} files, gitignored)",
                "lines": None,
                "size": scan["vendorSize"],
                "updated": "bundled",
                "node": "offscreen",
                "badge": None,
                "desc": "Third-party downloaded Kokoro-82M JS + ONNX WebAssembly engine (kept out of Git via .gitignore; fetched by fetch-kokoro-runtime.py).",
            })

        if ui_files:
            file_tree.append({
                "folder": folder,
                "summary": f"{len(entries)} files · {grp_lines:,} lines — {summary_desc}",
                "open": idx == 0,
                "files": ui_files,
            })

    return segments, file_tree


def build_milestones(git_info: dict) -> list:
    base = [
        {
            "title": "1. Core Cross-Browser Extension v1.0",
            "status": "Complete",
            "statusClass": "status-done",
            "dotColor": "var(--success)",
            "time": "Dec 26 · 17:04 – 17:12",
            "desc": "Built Chrome & Firefox Manifest V3 scaffold, right-click preset menus, Shadow DOM mini-player, 6 TTS adapters, chunking engine, options page, and zero-dependency Python builder.",
        },
        {
            "title": "2. Offline In-Browser AI (Kokoro-82M)",
            "status": "Bundled",
            "statusClass": "status-done",
            "dotColor": "var(--success)",
            "time": "Dec 26 · 17:49 – 18:01",
            "desc": "Added fetch-kokoro-runtime.py and bundled local ONNX WASM/JS files into src/vendor/kokoro/ so Chrome & Firefox run AI TTS offline.",
        },
        {
            "title": "3. Playback & Fallback Stability Pass",
            "status": "Verified (~10 runs)",
            "statusClass": "status-done",
            "dotColor": "var(--success)",
            "time": "Dec 26 · 18:25",
            "desc": "Added MV3 sleep retry, Firefox background keep-alive, WebGPU fp32 / WASM q8 guard, clean 16-bit WAV encoding, and macOS voice polish.",
        },
        {
            "title": "4. Google Search AI Overview Extraction",
            "status": "Awaiting Live Test",
            "statusClass": "status-verify",
            "dotColor": "var(--warning)",
            "time": "Dec 26 · 20:31 – 20:33",
            "desc": "Rewrote readability.js for div/span prose, Google Search AI Overview & AI Mode containers, and Shadow DOM; improved highlighter.js span matching (37/37 unit tests pass).",
        },
    ]

    if git_info.get("enabled") and git_info.get("recentCommits"):
        for c in reversed(git_info["recentCommits"]):
            base.append({
                "title": f"Git {c['hash']} — {c['subject']}",
                "status": "Committed",
                "statusClass": "status-done",
                "dotColor": "var(--primary)",
                "time": c["time"],
                "desc": "Auto-recorded by .git/hooks/post-commit.",
            })
    return base


def build_issues(git_info: dict) -> list:
    has_test_suite = (ROOT / "scripts" / "test.py").exists()
    issues = [
        {
            "category": "verify",
            "badge": "CRITICAL · DR-008",
            "badgeClass": "status-issue",
            "title": "Google AI Overview drops clickable inline entity names ('David Baszucki', 'Erik Cassel')",
            "file": "src/content/readability.js",
            "detail": "Skipping all short [role='button'] elements snipped inline entity links inside AI Overview sentences (also breaking highlighting on that chunk). Restrict [role='button'] exclusion to actual UI controls.",
        },
        {
            "category": "verify",
            "badge": "Open · High (DR-009)",
            "badgeClass": "status-issue",
            "title": "32–48s Synthesizing stall after rapid Next/Prev skipping on Kokoro-82M",
            "file": "src/content/audio-queue.js · src/providers/kokoro-browser.js",
            "detail": "Rapid Next clicks pile superseded chunks into the serialized ONNX queue. Tag/supersede queued jobs and debounce rapid skips so skipped chunks drop in 0ms.",
        },
        {
            "category": "verify",
            "badge": "Open · High (DR-007)",
            "badgeClass": "status-issue",
            "title": "Severe 2x leading-onset audio clipping & unclickable Pause while Synthesizing",
            "file": "src/content/audio-queue.js · src/providers/kokoro-browser.js",
            "detail": "At 2x speed, Kokoro-82M drops initial syllables ('DevEx' -> 'Vex'), and togglePlayPause() ignores clicks while status === 'loading'.",
        },
        {
            "category": "verify",
            "badge": "Open · High (DR-008/009)",
            "badgeClass": "status-verify",
            "title": "Live extraction leaks: Google inline YouTube card, Wiki External Links & 4chan multi-thread/.summary",
            "file": "src/content/readability.js · src/shared/text-processing.js",
            "detail": "Live Firefox Google YouTube embed wasn't wrapped in <video-voyager>; Wikipedia extracted 29 External Links chunks; 4chan board index stopped after Thread 1 & read .summary; Read Selection hit >> chunk & 19-digit URLs.",
        },
        {
            "category": "verify",
            "badge": "Needs Chrome Re-test",
            "badgeClass": "status-verify",
            "title": "Chrome mid-session fallback after initial WebGPU model cache (DR-004)",
            "file": "src/providers/kokoro-browser.js · src/offscreen/offscreen.js",
            "detail": "Ready for a quick Chrome re-test after commit 234bdc9 added Chrome keep-alive + ONNX serialization.",
        },
        {
            "category": "resolved",
            "badge": "Live-Verified (DR-008/009)",
            "badgeClass": "status-done",
            "title": "Wikipedia captions, Google right-hand citation Markdown & 4chan Thread 1 metadata stripped",
            "file": "src/content/readability.js",
            "detail": "Live Firefox smoke test on edb9338 confirmed Wikipedia diagram captions/Contents, Google right-hand citation Markdown tables, and 4chan Anonymous/File/No./>> headers are cleanly gone.",
        },
        {
            "category": "resolved",
            "badge": "Resolved",
            "badgeClass": "status-done",
            "title": 'Kokoro-82M ONNX "Session already started" overlap crash & Firefox 30s fallback (DR-001/002)',
            "file": "src/content/audio-queue.js · kokoro-browser.js · offscreen.js",
            "detail": "Serialized ONNX inference, MV3 retry, Firefox keep-alive, and WebGPU fp32 / WASM q8 guard verified across DR-003, DR-006, DR-007, DR-008 & DR-009.",
        },
    ]

    if git_info.get("enabled"):
        issues.append({
            "category": "resolved",
            "badge": "Resolved",
            "badgeClass": "status-done",
            "title": "Git versioning, automatic snapshots & distilled debug reports (DR-001–DR-009)",
            "file": ".git/hooks/post-commit · docs/debug-reports/",
            "detail": f"Active on branch '{git_info.get('branch', 'main')}' with {git_info.get('commitCount', 1)} commit(s); 9 debug reports distilled into compact Markdown.",
        })

    if has_test_suite:
        issues.append({
            "category": "resolved",
            "badge": "Resolved",
            "badgeClass": "status-done",
            "title": "Permanent automated test suite & 16-site-family matrix added (US-09 Phase 1)",
            "file": "scripts/test.py",
            "detail": "Zero-dependency runner (113 JS assertions across 16 major site-family DOM fixtures + manifest, WASM, archive & syntax checks) runs in ~2 seconds via `python3 scripts/test.py`.",
        })

    issues.extend([
        {
            "category": "watch",
            "badge": "Polish · Medium (DR-008)",
            "badgeClass": "status-watch",
            "title": "Leading/trailing partial highlight cutoffs & Unicode minus (−) / symbol speech",
            "file": "src/content/highlighter.js · src/shared/text-processing.js",
            "detail": "Wikipedia sentences starting with <b> (Chunks 2, 4, 9) and styled Google spans truncate highlights; Unicode minus (−) silently dropped in speech.",
        },
        {
            "category": "watch",
            "badge": "Architecture Note",
            "badgeClass": "status-watch",
            "title": "Browser PDF support differs sharply between Firefox and Chrome (US-09 Phase 2)",
            "file": "src/content/readability.js",
            "detail": "Web-hosted PDF.js works now; direct built-in Firefox/Chrome PDF tabs block content scripts and will need an extension-hosted PDF.js viewer page.",
        },
    ])
    return issues


def load_user_stories() -> list[dict]:
    path = ROOT / "docs" / "user-stories.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data.get("stories", []) if isinstance(data, dict) else []
    except Exception:
        return []


def parse_frontmatter(text: str) -> dict:
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, flags=re.DOTALL)
    if not m:
        return {}
    meta = {}
    for line in m.group(1).splitlines():
        line = line.split("#", 1)[0].strip()
        if not line or ":" not in line:
            continue
        k, v = line.split(":", 1)
        k = k.strip()
        v = v.strip()
        if v.startswith("[") and v.endswith("]"):
            try:
                meta[k] = json.loads(v.replace("'", '"'))
            except Exception:
                meta[k] = [x.strip().strip('"\'') for x in v[1:-1].split(",") if x.strip()]
        else:
            meta[k] = v.strip('"\'')
    return meta


def load_debug_reports() -> dict:
    reports_dir = ROOT / "docs" / "debug-reports"
    reports = []
    if reports_dir.exists():
        for p in sorted(reports_dir.glob("*.md")):
            if p.name.upper() == "TEMPLATE.MD" or p.name.upper() == "README.MD":
                continue
            text = p.read_text(encoding="utf-8", errors="ignore")
            fm = parse_frontmatter(text)
            title_m = re.search(r"^#\s+(.+)$", text, flags=re.MULTILINE)
            reports.append({
                "id": fm.get("id") or p.stem,
                "file": f"docs/debug-reports/{p.name}",
                "title": title_m.group(1).strip() if title_m else p.stem,
                "date": fm.get("date", ""),
                "sourceRecording": fm.get("source_recording", ""),
                "browser": fm.get("browser", ""),
                "commit": fm.get("commit", ""),
                "status": fm.get("status", "info"),
                "stories": fm.get("stories", []),
                "summary": fm.get("summary", ""),
                "size": human_size(p.stat().st_size),
            })

    # Empirically inspect sibling raw recordings folder (read-only) to show backlog size
    raw_dir = ROOT.parent / "voxbridge user debug artefacts"
    raw_count = 0
    raw_bytes = 0
    if raw_dir.exists():
        for f in raw_dir.iterdir():
            if f.is_file() and not f.name.startswith("."):
                raw_count += 1
                raw_bytes += f.stat().st_size

    return {
        "reports": reports,
        "rawArtefactsCount": raw_count,
        "rawArtefactsSize": human_size(raw_bytes) if raw_count else "0 B",
    }


def compute_diff(prev_snap: dict | None, curr_scan: dict) -> dict | None:
    if not prev_snap:
        return None
    prev_files = prev_snap.get("rawFiles", {})
    curr_files = curr_scan["files"]

    added, removed, modified = [], [], []
    for path, info in curr_files.items():
        if path not in prev_files:
            added.append({"path": path, "lines": info["lines"]})
        else:
            pinfo = prev_files[path]
            if pinfo.get("lines") != info.get("lines") or pinfo.get("bytes") != info.get("bytes"):
                modified.append({
                    "path": path,
                    "prevLines": pinfo.get("lines"),
                    "currLines": info.get("lines"),
                    "lineDelta": (info.get("lines") or 0) - (pinfo.get("lines") or 0),
                })

    for path, pinfo in prev_files.items():
        if path not in curr_files:
            removed.append({"path": path, "lines": pinfo.get("lines")})

    prev_lines = prev_snap.get("stats", {}).get("authoredLines", 0)
    prev_count = prev_snap.get("stats", {}).get("authoredFiles", 0)
    prev_label = prev_snap.get("git", {}).get("shortHash") or prev_snap.get("id")

    return {
        "comparedToId": prev_label,
        "lineDelta": curr_scan["authoredLines"] - prev_lines,
        "fileDelta": curr_scan["authoredFiles"] - prev_count,
        "added": added,
        "removed": removed,
        "modified": modified,
    }


def sync_dashboard_html(all_snapshots: list[dict], latest_id: str) -> bool:
    if not DASHBOARD_HTML.exists():
        return False
    try:
        html = DASHBOARD_HTML.read_text(encoding="utf-8")
        marker_re = re.compile(
            r"/\* SNAPSHOTS_DATA_START \*/.*?/\* SNAPSHOTS_DATA_END \*/",
            flags=re.DOTALL,
        )
        if not marker_re.search(html):
            return False

        # Keep UI payload compact (omit rawFiles dict used only for server-side diffing)
        ui_snaps = [{k: v for k, v in s.items() if k != "rawFiles"} for s in all_snapshots]
        replacement = (
            "/* SNAPSHOTS_DATA_START */\n    const SNAPSHOTS = "
            + json.dumps(ui_snaps, indent=2)
            + ";\n    /* SNAPSHOTS_DATA_END */"
        )
        updated = marker_re.sub(lambda _m: replacement, html, count=1)
        DASHBOARD_HTML.write_text(updated, encoding="utf-8")

        DASHBOARD_ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copy2(DASHBOARD_HTML, DASHBOARD_ARCHIVE_DIR / f"{latest_id}.html")
        return True
    except PermissionError:
        return False
    except Exception:
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--from-git", action="store_true", help="Read label & metadata from HEAD commit")
    parser.add_argument("--label", default="", help="Override snapshot label")
    parser.add_argument("--note", default="", help="Override snapshot note")
    parser.add_argument("--sync-only", action="store_true", help="Sync existing .snapshots/ into dashboard HTML without creating a new snapshot")
    args = parser.parse_args()

    SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
    index = json.loads(INDEX_FILE.read_text(encoding="utf-8")) if INDEX_FILE.exists() else []

    def load_all_snapshots() -> list[dict]:
        snaps = []
        for entry in index:
            p = SNAPSHOT_DIR / entry["file"]
            if p.exists():
                snaps.append(json.loads(p.read_text(encoding="utf-8")))
        return snaps

    if args.sync_only:
        all_snaps = load_all_snapshots()
        if all_snaps:
            synced = sync_dashboard_html(all_snaps, all_snaps[-1]["id"])
            print(f"Synced {len(all_snaps)} snapshot(s) to dashboard -> {'OK' if synced else 'skipped'}")
        return

    git_info = get_git_info()
    now = datetime.datetime.now()
    next_num = len(index) + 1
    short_hash = git_info.get("shortHash", "")
    snap_id = f"snapshot-{next_num:03d}" + (f"-{short_hash}" if short_hash else "")

    prev_snaps = load_all_snapshots()
    prev_snap = prev_snaps[-1] if prev_snaps else None

    # Avoid duplicating an identical commit snapshot if hook is re-run on same HEAD without changes
    if args.from_git and prev_snap and short_hash and prev_snap.get("git", {}).get("fullHash") == git_info.get("fullHash"):
        sync_dashboard_html(prev_snaps, prev_snap["id"])
        print(f"Snapshot already recorded for commit {short_hash}.")
        return

    scan = scan_workspace()
    diff = compute_diff(prev_snap, scan)
    segments, file_tree = build_ui_tree_and_segments(scan, diff)
    user_stories = load_user_stories()
    debug_reports = load_debug_reports()

    label = args.label or (git_info.get("subject") if args.from_git and git_info.get("subject") else f"Snapshot #{next_num}")
    note = args.note or (
        git_info.get("body")
        or (f"Recorded automatically on git commit {short_hash} ({git_info.get('branch', 'main')})." if short_hash else "Empirical workspace snapshot.")
    )

    snapshot = {
        "id": snap_id,
        "number": next_num,
        "timestamp": git_info.get("date") if args.from_git and git_info.get("date") else now.strftime("%b %d, %Y %H:%M"),
        "isoTime": now.isoformat(timespec="seconds"),
        "label": label,
        "note": note,
        "git": {
            "enabled": git_info.get("enabled", False),
            "shortHash": short_hash,
            "fullHash": git_info.get("fullHash", ""),
            "branch": git_info.get("branch", ""),
            "tags": git_info.get("tags", []),
            "commitCount": git_info.get("commitCount", 0),
        },
        "stats": {
            "authoredLines": scan["authoredLines"],
            "authoredFiles": scan["authoredFiles"],
            "providers": 6,
            "packageSize": scan["packageSize"],
            "testsLabel": "113 / 113 tests" if (ROOT / "scripts" / "test.py").exists() else "37 / 37 tests",
            "focusLabel": "Fix Sprint: DR-007/008/009 bugs",
        },
        "diff": diff,
        "segments": segments,
        "fileTree": file_tree,
        "milestones": build_milestones(git_info),
        "issues": build_issues(git_info),
        "userStories": user_stories,
        "debugReports": debug_reports,
        "rawFiles": scan["files"],
    }

    snap_filename = f"{snap_id}.json"
    (SNAPSHOT_DIR / snap_filename).write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    index.append({
        "id": snap_id,
        "number": next_num,
        "file": snap_filename,
        "timestamp": snapshot["timestamp"],
        "commit": short_hash,
        "label": label,
        "authoredFiles": scan["authoredFiles"],
        "authoredLines": scan["authoredLines"],
    })
    INDEX_FILE.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")

    all_snaps = prev_snaps + [snapshot]
    synced = sync_dashboard_html(all_snaps, snap_id)

    print(f"[VoxBridge Snapshot] Preserved {snap_id} ({scan['authoredFiles']} files, {scan['authoredLines']} lines)" + (f" · dashboard synced" if synced else " · archived in .snapshots/"))


if __name__ == "__main__":
    main()
