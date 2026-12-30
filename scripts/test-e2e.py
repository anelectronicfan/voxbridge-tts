#!/usr/bin/env python3
"""
Playwright real-browser MV3 end-to-end smoke suite & US-15 no-TTS dry-run harness.

Loads dist/chrome directly into Chromium (--headless=new), intercepts real site
URLs offline with self-contained HTML fixtures under tests/fixtures/, verifies
background service worker boot, content-script auto-injection, VOXBRIDGE_EXTRACT_PREVIEW
reading order & noise stripping, real Shadow DOM HUD + CSS Custom Highlight API,
DR-014 notice selectability & short-viewport clamping, and options/popup UI smoke.

Usage:
  python3 scripts/test-e2e.py
  python3 scripts/test-e2e.py --dump-transcripts
  python3 scripts/test-e2e.py --fixture google-ai-overview --dump-transcripts
  python3 scripts/test-e2e.py --out-json /tmp/transcripts.json
  python3 scripts/test-e2e.py --url https://example.com --dump-transcripts
"""

import argparse
import json
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_EXT_DIR = ROOT / "dist" / "chrome"
FIXTURES_DIR = ROOT / "tests" / "fixtures"

FIXTURES = [
    {
        "name": "wikipedia",
        "file": "wikipedia.html",
        "url": "https://en.wikipedia.org/wiki/Acoustic_phonetics",
        "expected_order": [
            "Acoustic phonetics",
            "subfield of phonetics that studies the physical properties of speech sounds",
            "Formants",
            "resonant frequencies produced by the vocal tract",
        ],
        "forbidden": [
            "Infobox noise summary",
            "Caption noise spectrogram",
            "disambiguation noise",
            "See also",
            "end-matter noise",
            "External links",
            "External link archive noise",
            "[edit]",
            "[1]",
        ],
    },
    {
        "name": "google-ai-overview",
        "file": "google-ai-overview.html",
        "url": "https://www.google.com/search?q=roblox+founders",
        "expected_order": [
            "AI Overview",
            "Roblox was founded by David Baszucki and Erik Cassel in 2004",
            "global online platform where creators build interactive experiences",
        ],
        "forbidden": [
            "Search header navigation noise",
            "Show more",
            "History of Roblox video",
            "1.2M views",
            "Citation rail card noise",
            "Right sidebar knowledge noise",
        ],
    },
    {
        "name": "reddit",
        "file": "reddit.html",
        "url": "https://www.reddit.com/r/LocalLLaMA/comments/abc123/local_tts_benchmark/",
        "expected_order": [
            "Local TTS benchmark results on desktop GPUs",
            "Running quantized speech synthesis models locally",
            "streaming sentence chunks keeps first-audio delay",
        ],
        "forbidden": [
            "Reddit navbar chrome noise",
            "Left subreddit nav noise",
            "Discussion flair noise",
            "benchmark_author",
            "Share post noise",
            "Reply Award Share noise",
        ],
    },
    {
        "name": "4chan-board",
        "file": "4chan-board.html",
        "url": "https://boards.4chan.org/g/",
        "expected_order": [
            "Local audio tooling thread",
            "Which offline speech engine gives the cleanest pacing",
            "Kokoro runs reliably when sentence chunks stay reasonably short",
            "Browser extension architecture",
            "Isolating the player inside a Shadow DOM",
        ],
        "forbidden": [
            "Board nav header noise",
            "File: synth.png",
            "Anonymous poster metadata noise",
            "replies and 3 images omitted",
            ">>1001",
        ],
    },
    {
        "name": "ao3",
        "file": "ao3.html",
        "url": "https://archiveofourown.org/works/123456/chapters/1",
        "expected_order": [
            "Signals Across the Harbor",
            "ferry horn echoed across the cold bay",
            "Three faint tones answered through the static",
        ],
        "forbidden": [
            "Archive of Our Own",
            "General Audiences metadata noise",
            "Kudos and comment footer noise",
        ],
    },
]


def query_active_tab_id(sw) -> int:
    tab_id = sw.evaluate(
        """async () => {
            const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            return tabs.length ? tabs[0].id : null;
        }"""
    )
    if tab_id is None:
        raise RuntimeError("Could not find active tab via chrome.tabs.query({ active: true, lastFocusedWindow: true })")
    return tab_id


def send_tab_message(sw, tab_id: int, message: dict):
    return sw.evaluate(
        """async ([tid, msg]) => {
            return await chrome.tabs.sendMessage(tid, msg);
        }""",
        [tab_id, message],
    )


def wait_for_content_script(sw, page, timeout_s: float = 6.0) -> int:
    page.bring_to_front()
    deadline = time.monotonic() + timeout_s
    last_err = None
    while time.monotonic() < deadline:
        try:
            tab_id = query_active_tab_id(sw)
            res = send_tab_message(sw, tab_id, {"type": "VOXBRIDGE_GET_TAB_STATE"})
            if isinstance(res, dict) and res.get("ok") is True:
                return tab_id
        except Exception as exc:
            last_err = exc
        page.wait_for_timeout(120)
    raise RuntimeError(f"Content script did not respond within {timeout_s}s (last error: {last_err})")


def print_transcript(label: str, preview: dict):
    print(f"\n--- Transcript Preview: {label} ({preview.get('url', '')}) ---")
    print(f"    mode={preview.get('mode')} chunking={preview.get('chunkingMode')} maxChars={preview.get('chunkMaxChars')} chunks={len(preview.get('chunks') or [])}")
    for i, chunk in enumerate(preview.get("chunks") or [], start=1):
        print(f"    [{i}] {chunk}")
    sections = preview.get("sections") or []
    if sections:
        sec_labels = ", ".join(f"{s.get('label')} ({s.get('kind')})" for s in sections)
        print(f"    sections: {sec_labels}")


def check_fixture(ctx, sw, spec: dict, dump_transcripts: bool) -> dict:
    html = (FIXTURES_DIR / spec["file"]).read_text(encoding="utf-8")
    target_url = spec["url"]

    def handle_route(route):
        route.fulfill(
            status=200,
            content_type="text/html; charset=utf-8",
            body=html,
        )

    page = ctx.new_page()
    try:
        ctx.route(target_url, handle_route)
        page.goto(target_url, wait_until="load")
        tab_id = wait_for_content_script(sw, page)

        preview = send_tab_message(
            sw,
            tab_id,
            {
                "type": "VOXBRIDGE_EXTRACT_PREVIEW",
                "payload": {"mode": "page", "chunkingMode": "sentence"},
            },
        )
        assert isinstance(preview, dict) and preview.get("ok") is True, (
            f"{spec['name']}: EXTRACT_PREVIEW failed: {preview}"
        )
        chunks = preview.get("chunks") or []
        assert len(chunks) > 0, f"{spec['name']}: EXTRACT_PREVIEW returned 0 chunks"

        joined = "\n".join(chunks)
        last_pos = -1
        for expected in spec["expected_order"]:
            pos = joined.find(expected)
            assert pos != -1, f"{spec['name']}: missing expected text {expected!r} in:\n{joined}"
            assert pos > last_pos, (
                f"{spec['name']}: out-of-order text {expected!r} at {pos} (prev ended at {last_pos}) in:\n{joined}"
            )
            last_pos = pos

        for noise in spec["forbidden"]:
            assert noise not in joined, f"{spec['name']}: leaked forbidden noise {noise!r} in:\n{joined}"

        has_host = page.evaluate("Boolean(document.getElementById('voxbridge-player-host'))")
        assert has_host is False, f"{spec['name']}: EXTRACT_PREVIEW must not mount #voxbridge-player-host"

        if dump_transcripts:
            print_transcript(spec["name"], preview)

        print(f"  PASS fixture [{spec['name']}]: {len(chunks)} ordered chunks, noise stripped, no HUD mounted")
        return {"fixture": spec["name"], **preview}
    finally:
        try:
            ctx.unroute(target_url, handle_route)
        except Exception:
            pass
        page.close()


def check_hud_and_highlights(ctx, sw, build_info: dict):
    spec = FIXTURES[0]  # wikipedia
    html = (FIXTURES_DIR / spec["file"]).read_text(encoding="utf-8")
    target_url = spec["url"]

    def handle_route(route):
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=html)

    page = ctx.new_page()
    try:
        page.set_viewport_size({"width": 1280, "height": 800})
        ctx.route(target_url, handle_route)
        page.goto(target_url, wait_until="load")
        tab_id = wait_for_content_script(sw, page)

        start_res = send_tab_message(
            sw,
            tab_id,
            {
                "type": "VOXBRIDGE_START_READING",
                "payload": {"mode": "page", "presetId": "preset-webspeech"},
            },
        )
        assert isinstance(start_res, dict) and start_res.get("ok") is True, (
            f"HUD test: START_READING failed: {start_res}"
        )

        page.wait_for_function(
            """() => {
                const sr = document.getElementById('voxbridge-player-host')?.shadowRoot;
                return Boolean(sr && sr.querySelectorAll('.vb-transcript-item').length >= 2);
            }""",
            timeout=5000,
        )

        initial = page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                const rows = Array.from(sr.querySelectorAll('.vb-transcript-item')).map(el => el.textContent.trim());
                const hl = CSS.highlights?.get('voxbridge-spoken');
                const ranges = hl ? Array.from(hl).map(r => r.toString().trim()).filter(Boolean) : [];
                const noticeSelect = getComputedStyle(sr.getElementById('vb-notice')).userSelect;
                const buildCommit = sr.getElementById('vb-build')?.textContent.trim() || '';
                return { rows, ranges, noticeSelect, buildCommit };
            }"""
        )
        assert initial["buildCommit"] == build_info["commit"], (
            f"HUD #vb-build mismatch: got {initial['buildCommit']!r}, expected {build_info['commit']!r}"
        )
        assert len(initial["rows"]) >= 2, f"Expected >= 2 transcript rows, got {initial['rows']}"
        assert len(initial["ranges"]) >= 1, f"Expected active CSS.highlights range for chunk 0, got {initial['ranges']}"
        first_chunk_norm = initial["rows"][0].lower()
        first_range_norm = initial["ranges"][0].lower()
        assert first_range_norm in first_chunk_norm or first_chunk_norm in first_range_norm or any(
            tok in first_chunk_norm for tok in first_range_norm.split() if len(tok) >= 4
        ), f"Initial highlight range {initial['ranges']!r} does not match chunk 0 {initial['rows'][0]!r}"
        assert initial["noticeSelect"] == "text", (
            f"DR-014 regression: .vb-notice computed user-select is {initial['noticeSelect']!r}, expected 'text'"
        )

        # Open transcript and jump to row 2 (index 1)
        opened_and_jumped = page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.getElementById('vb-btn-list').click();
                const isOpen = sr.getElementById('vb-transcript').classList.contains('open');
                const rows = sr.querySelectorAll('.vb-transcript-item');
                rows[1].click();
                return { isOpen, rowCount: rows.length };
            }"""
        )
        assert opened_and_jumped["isOpen"] is True, "Transcript panel did not open on #vb-btn-list click"

        page.wait_for_function(
            """(prevRange) => {
                const hl = CSS.highlights?.get('voxbridge-spoken');
                const ranges = hl ? Array.from(hl).map(r => r.toString().trim()).filter(Boolean) : [];
                return ranges.length >= 1 && ranges[0] !== prevRange;
            }""",
            arg=initial["ranges"][0],
            timeout=5000,
        )
        after_jump = page.evaluate(
            """() => {
                const hl = CSS.highlights?.get('voxbridge-spoken');
                return hl ? Array.from(hl).map(r => r.toString().trim()).filter(Boolean) : [];
            }"""
        )
        second_chunk_norm = initial["rows"][1].lower()
        second_range_norm = after_jump[0].lower()
        assert second_range_norm in second_chunk_norm or second_chunk_norm in second_range_norm or any(
            tok in second_chunk_norm for tok in second_range_norm.split() if len(tok) >= 4
        ), f"Highlight after clicking row 2 ({after_jump!r}) does not match chunk 1 ({initial['rows'][1]!r})"

        # DR-014 short-viewport clamping check
        page.set_viewport_size({"width": 1280, "height": 360})
        page.evaluate("window.dispatchEvent(new Event('resize'))")
        page.wait_for_timeout(150)
        rect = page.evaluate(
            """() => {
                const shell = document.getElementById('voxbridge-player-host').shadowRoot.querySelector('.vb-shell');
                const r = shell.getBoundingClientRect();
                return { top: r.top, bottom: r.bottom, height: r.height };
            }"""
        )
        assert rect["top"] >= 0, f"DR-014 regression: .vb-shell top clipped above viewport ({rect})"
        assert rect["bottom"] <= 360.5, f"DR-014 regression: .vb-shell bottom exceeds 360px viewport ({rect})"
        assert rect["height"] <= 360.5, f"DR-014 regression: .vb-shell height exceeds 360px viewport ({rect})"

        # Stop button keeps HUD mounted, sets status idle, clears highlight
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.getElementById('vb-btn-stop').click();
            }"""
        )
        page.wait_for_timeout(150)
        host_after_stop = page.evaluate("Boolean(document.getElementById('voxbridge-player-host'))")
        hl_after_stop = page.evaluate(
            """() => {
                const hl = CSS.highlights?.get('voxbridge-spoken');
                return hl ? hl.size : 0;
            }"""
        )
        tab_state_stopped = send_tab_message(sw, tab_id, {"type": "VOXBRIDGE_GET_TAB_STATE"})
        assert host_after_stop is True, "#vb-btn-stop should keep HUD mounted"
        assert hl_after_stop == 0, f"#vb-btn-stop should clear CSS highlight, found size={hl_after_stop}"
        assert tab_state_stopped.get("status") == "idle", f"Expected idle after Stop, got {tab_state_stopped}"

        # Close button unmounts HUD
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.getElementById('vb-btn-close').click();
            }"""
        )
        page.wait_for_timeout(100)
        host_after_close = page.evaluate("Boolean(document.getElementById('voxbridge-player-host'))")
        assert host_after_close is False, "#vb-btn-close should unmount #voxbridge-player-host"

        print("  PASS HUD & CSS.highlights: live highlight, jump, DR-014 notice/viewport clamp, Stop & Close verified")
    finally:
        try:
            ctx.unroute(target_url, handle_route)
        except Exception:
            pass
        page.close()


def check_highlighter_hardening(ctx, sw):
    target_url = "https://example.org/phase3b-highlighter"
    html = """<!doctype html>
<html>
<head><meta charset="utf-8"><title>Phase 3b Highlighter Hardening</title></head>
<body>
  <main>
    <h1 id="page-heading">Phase 3b Highlighter Hardening</h1>
    <div id="shadow-article"></div>
  </main>
  <script>
    const host = document.getElementById('shadow-article');
    const sr = host.attachShadow({ mode: 'open' });
    const rows = [
      ['p1', 'Repeated warning: check telemetry.'],
      ['p2', 'Unique middle paragraph explaining phase three hardening.'],
      ['p3', 'Repeated warning: check telemetry.'],
      ['p4', 'Dynamic paragraph placeholder before mutation.'],
    ];
    for (const [id, text] of rows) {
      const p = document.createElement('p');
      p.id = id;
      p.textContent = text;
      sr.appendChild(p);
    }
  </script>
</body>
</html>
"""

    def handle_route(route):
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=html)

    page = ctx.new_page()
    try:
        page.set_viewport_size({"width": 1280, "height": 800})
        ctx.route(target_url, handle_route)
        page.goto(target_url, wait_until="load")
        tab_id = wait_for_content_script(sw, page)

        start_res = send_tab_message(
            sw,
            tab_id,
            {
                "type": "VOXBRIDGE_START_READING",
                "payload": {"mode": "page", "presetId": "preset-webspeech"},
            },
        )
        assert isinstance(start_res, dict) and start_res.get("ok") is True, (
            f"Highlighter hardening test: START_READING failed: {start_res}"
        )

        page.wait_for_function(
            """() => {
                const sr = document.getElementById('voxbridge-player-host')?.shadowRoot;
                return Boolean(sr && sr.querySelectorAll('.vb-transcript-item').length >= 5);
            }""",
            timeout=5000,
        )

        def get_highlight_info():
            return page.evaluate(
                """() => {
                    const hostSr = document.getElementById('shadow-article')?.shadowRoot;
                    const docStyle = Boolean(document.getElementById('voxbridge-highlight-style'));
                    const shadowStyle = Boolean(hostSr && hostSr.getElementById('voxbridge-highlight-style'));
                    const hl = CSS.highlights?.get('voxbridge-spoken');
                    const firstRange = hl ? Array.from(hl)[0] : null;
                    const container = firstRange?.startContainer || null;
                    const parentId = container?.parentElement?.id || container?.id || '';
                    const text = firstRange ? firstRange.toString().trim() : '';
                    return { docStyle, shadowStyle, size: hl ? hl.size : 0, parentId, text };
                }"""
            )

        info0 = get_highlight_info()
        assert info0["docStyle"] is True and info0["shadowStyle"] is True, (
            f"Expected highlight style in document and shadowRoot, got {info0}"
        )
        assert info0["parentId"] == "page-heading", f"Expected chunk 0 highlight inside #page-heading, got {info0}"

        # Open transcript list
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.getElementById('vb-btn-list').click();
            }"""
        )

        # Click Row 2 (#p1), Row 3 (#p2), then Row 4 (#p3 — identical text to #p1)
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.querySelectorAll('.vb-transcript-item')[1].click();
            }"""
        )
        page.wait_for_function(
            """() => {
                const r = Array.from(CSS.highlights?.get('voxbridge-spoken') || [])[0];
                return r?.startContainer?.parentElement?.id === 'p1';
            }""",
            timeout=5000,
        )

        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.querySelectorAll('.vb-transcript-item')[2].click();
            }"""
        )
        page.wait_for_function(
            """() => {
                const r = Array.from(CSS.highlights?.get('voxbridge-spoken') || [])[0];
                return r?.startContainer?.parentElement?.id === 'p2';
            }""",
            timeout=5000,
        )

        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.querySelectorAll('.vb-transcript-item')[3].click();
            }"""
        )
        page.wait_for_function(
            """() => {
                const r = Array.from(CSS.highlights?.get('voxbridge-spoken') || [])[0];
                return r?.startContainer?.parentElement?.id === 'p3';
            }""",
            timeout=5000,
        )
        info_p3 = get_highlight_info()
        assert info_p3["parentId"] == "p3", f"Expected repeated chunk 3 forward jump to hit #p3, got {info_p3}"

        # Click Row 2 (#p1 — backward jump with allowBackward: true)
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.querySelectorAll('.vb-transcript-item')[1].click();
            }"""
        )
        page.wait_for_function(
            """() => {
                const r = Array.from(CSS.highlights?.get('voxbridge-spoken') || [])[0];
                return r?.startContainer?.parentElement?.id === 'p1';
            }""",
            timeout=5000,
        )
        info_back = get_highlight_info()
        assert info_back["parentId"] == "p1", f"Expected backward jump to Row 2 to hit #p1, got {info_back}"

        # Mutate #p4 inside shadowRoot -> #p4-rebuilt, wait briefly, then click Row 5
        page.evaluate(
            """() => {
                const sr = document.getElementById('shadow-article').shadowRoot;
                const oldP4 = sr.getElementById('p4');
                const newP4 = document.createElement('p');
                newP4.id = 'p4-rebuilt';
                newP4.textContent = 'Dynamic paragraph placeholder before mutation.';
                oldP4.replaceWith(newP4);
            }"""
        )
        page.wait_for_timeout(120)
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.querySelectorAll('.vb-transcript-item')[4].click();
            }"""
        )
        page.wait_for_function(
            """() => {
                const r = Array.from(CSS.highlights?.get('voxbridge-spoken') || [])[0];
                return r?.startContainer?.parentElement?.id === 'p4-rebuilt';
            }""",
            timeout=5000,
        )
        info_mut = get_highlight_info()
        assert info_mut["parentId"] == "p4-rebuilt", f"Expected lazy re-index to hit #p4-rebuilt, got {info_mut}"

        # Click Stop -> clears highlight AND removes #voxbridge-highlight-style from both document and shadowRoot
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.getElementById('vb-btn-stop').click();
            }"""
        )
        page.wait_for_timeout(150)
        info_stopped = get_highlight_info()
        assert info_stopped["size"] == 0, f"Expected empty CSS.highlights after Stop, got {info_stopped}"
        assert info_stopped["docStyle"] is False, f"Expected document #voxbridge-highlight-style removed after Stop, got {info_stopped}"
        assert info_stopped["shadowStyle"] is False, f"Expected shadowRoot #voxbridge-highlight-style removed after Stop, got {info_stopped}"

        # Click Close -> unmounts #voxbridge-player-host
        page.evaluate(
            """() => {
                const sr = document.getElementById('voxbridge-player-host').shadowRoot;
                sr.getElementById('vb-btn-close').click();
            }"""
        )
        page.wait_for_timeout(100)
        host_after_close = page.evaluate("Boolean(document.getElementById('voxbridge-player-host'))")
        assert host_after_close is False, "#vb-btn-close should unmount #voxbridge-player-host"

        print("  PASS Highlighter hardening: repeated forward/back jump, shadow mutation re-index, style cleanup verified")
    finally:
        try:
            ctx.unroute(target_url, handle_route)
        except Exception:
            pass
        page.close()


def check_extension_ui(ctx, ext_id: str, build_info: dict):
    options_errors = []
    options_page = ctx.new_page()
    try:
        options_page.on("pageerror", lambda err: options_errors.append(str(err)))
        options_page.goto(f"chrome-extension://{ext_id}/options/options.html", wait_until="load")
        options_page.wait_for_selector("#presets-list .item-card", timeout=5000)

        preset_count = options_page.locator("#presets-list .item-card").count()
        assert preset_count >= 5, f"Expected >= 5 preset cards in options.html, got {preset_count}"
        opt_stamp = options_page.evaluate(
            """() => ({
                stamp: document.getElementById('options-build-stamp')?.textContent.trim() || '',
                reloadVisible: Boolean(document.getElementById('btn-reload-ext')?.offsetParent !== null),
            })"""
        )
        assert opt_stamp["stamp"] == build_info["label"], (
            f"options.html build stamp mismatch: got {opt_stamp['stamp']!r}, expected {build_info['label']!r}"
        )
        assert opt_stamp["reloadVisible"] is True, "options.html #btn-reload-ext is not visible"

        options_page.locator('button[data-action="edit"][data-id="preset-kokoro-browser"]').click()
        options_page.wait_for_function(
            "() => !document.getElementById('preset-editor').classList.contains('hidden')",
            timeout=5000,
        )
        options_page.wait_for_function(
            "() => document.querySelectorAll('#pf-voice option').length >= 14",
            timeout=5000,
        )
        editor_info = options_page.evaluate(
            """() => {
                const voiceSel = document.getElementById('pf-voice');
                const modelSel = document.getElementById('pf-model');
                return {
                    voiceCount: voiceSel.options.length,
                    modelCount: modelSel.options.length,
                    selectedVoiceText: voiceSel.selectedOptions[0]?.textContent || '',
                };
            }"""
        )
        assert editor_info["voiceCount"] >= 14, f"US-21: expected >= 14 Kokoro voices, got {editor_info}"
        assert editor_info["modelCount"] >= 2, f"US-20: expected >= 2 model options, got {editor_info}"
        assert "Heart (US Female — Warm)" in editor_info["selectedVoiceText"], (
            f"US-21: unexpected selected voice label {editor_info['selectedVoiceText']!r}"
        )

        options_page.locator('button.tab[data-tab="providers"]').click()
        options_page.wait_for_selector("#providers-list .item-card", timeout=5000)
        provider_count = options_page.locator("#providers-list .item-card").count()
        assert provider_count >= 5, f"Expected >= 5 provider cards, got {provider_count}"

        options_page.locator('button.tab[data-tab="general"]').click()
        profile_count = options_page.locator("#rp-cards .profile-card").count()
        assert profile_count == 3, f"Expected 3 reading verbosity profile cards, got {profile_count}"

        assert not options_errors, f"Uncaught pageerror(s) in options.html: {options_errors}"
        print(
            f"  PASS options.html: {preset_count} presets, {editor_info['voiceCount']} voices, "
            f"{editor_info['modelCount']} models, {provider_count} providers, 3 profiles, stamp={opt_stamp['stamp']}"
        )
    finally:
        options_page.close()

    popup_errors = []
    popup_page = ctx.new_page()
    try:
        popup_page.on("pageerror", lambda err: popup_errors.append(str(err)))
        popup_page.goto(f"chrome-extension://{ext_id}/popup/popup.html", wait_until="load")
        popup_page.wait_for_function(
            "() => document.querySelectorAll('#preset-select option').length >= 5",
            timeout=5000,
        )
        popup_info = popup_page.evaluate(
            """() => ({
                presetOptions: document.querySelectorAll('#preset-select option').length,
                readPageVisible: Boolean(document.getElementById('btn-read-page')?.offsetParent !== null),
                stopVisible: Boolean(document.getElementById('btn-stop')?.offsetParent !== null),
                reloadVisible: Boolean(document.getElementById('btn-reload-ext')?.offsetParent !== null),
                stamp: document.getElementById('popup-build-stamp')?.textContent.trim() || '',
            })"""
        )
        assert popup_info["readPageVisible"] and popup_info["stopVisible"], f"Popup buttons missing: {popup_info}"
        assert popup_info["reloadVisible"] is True, "popup.html #btn-reload-ext is not visible"
        assert popup_info["stamp"] == build_info["label"], (
            f"popup.html build stamp mismatch: got {popup_info['stamp']!r}, expected {build_info['label']!r}"
        )
        assert not popup_errors, f"Uncaught pageerror(s) in popup.html: {popup_errors}"
        print(f"  PASS popup.html: {popup_info['presetOptions']} preset options, primary buttons & reload visible, stamp={popup_info['stamp']}")
    finally:
        popup_page.close()


def run_live_url_preview(ctx, sw, url: str, dump_transcripts: bool) -> dict:
    page = ctx.new_page()
    try:
        page.goto(url, wait_until="networkidle", timeout=30000)
        tab_id = wait_for_content_script(sw, page)
        preview = send_tab_message(
            sw,
            tab_id,
            {"type": "VOXBRIDGE_EXTRACT_PREVIEW", "payload": {"mode": "page", "chunkingMode": "sentence"}},
        )
        assert isinstance(preview, dict) and preview.get("ok") is True, f"Live preview failed: {preview}"
        if dump_transcripts:
            print_transcript("live-url", preview)
        print(f"  PASS live dry-run [{url}]: {len(preview.get('chunks') or [])} chunks extracted")
        return preview
    finally:
        page.close()


def main():
    parser = argparse.ArgumentParser(description="Run VoxBridge Playwright MV3 E2E smoke tests.")
    parser.add_argument("--ext-dir", type=Path, default=DEFAULT_EXT_DIR, help="Path to built Chrome extension (default: dist/chrome)")
    parser.add_argument("--fixture", action="append", help="Run only named fixture(s)")
    parser.add_argument("--dump-transcripts", action="store_true", help="Print ordered US-15 chunks and sections")
    parser.add_argument("--out-json", type=Path, help="Write extracted transcripts JSON to this path")
    parser.add_argument("--url", help="Run a single live URL US-15 no-TTS dry-run instead of the offline suite")
    args = parser.parse_args()

    ext_dir = args.ext_dir.resolve()
    if not (ext_dir / "manifest.json").is_file():
        print(f"ERROR: Extension manifest not found at {ext_dir / 'manifest.json'} (run python3 scripts/build.py first)", file=sys.stderr)
        sys.exit(1)
    build_info_path = ext_dir / "build-info.json"
    if not build_info_path.is_file():
        print(f"ERROR: build-info.json not found at {build_info_path} (run python3 scripts/build.py first)", file=sys.stderr)
        sys.exit(1)
    build_info = json.loads(build_info_path.read_text(encoding="utf-8"))

    transcripts = []
    with tempfile.TemporaryDirectory() as user_data_dir:
        with sync_playwright() as p:
            ctx = p.chromium.launch_persistent_context(
                user_data_dir,
                headless=False,
                args=[
                    "--headless=new",
                    "--no-sandbox",
                    "--disable-gpu",
                    f"--disable-extensions-except={ext_dir}",
                    f"--load-extension={ext_dir}",
                ],
            )
            try:
                print("\n=== Playwright Real-Browser MV3 Smoke Suite ===")
                sw = (
                    ctx.service_workers[0]
                    if ctx.service_workers
                    else ctx.wait_for_event("serviceworker", timeout=10000)
                )
                ext_id = sw.url.split("/")[2]
                assert sw.url.endswith("/background/index.js"), f"Unexpected service worker URL: {sw.url}"
                print(f"  PASS service worker booted: {sw.url}")

                if args.url:
                    transcripts.append(run_live_url_preview(ctx, sw, args.url, args.dump_transcripts))
                else:
                    selected = FIXTURES
                    if args.fixture:
                        wanted = set(args.fixture)
                        selected = [f for f in FIXTURES if f["name"] in wanted]
                        if not selected:
                            raise ValueError(f"Unknown fixture(s): {sorted(wanted)}")

                    for spec in selected:
                        transcripts.append(check_fixture(ctx, sw, spec, args.dump_transcripts))

                    if not args.fixture:
                        check_hud_and_highlights(ctx, sw, build_info)
                        check_highlighter_hardening(ctx, sw)
                        check_extension_ui(ctx, ext_id, build_info)
            finally:
                ctx.close()

    if args.out_json:
        args.out_json.parent.mkdir(parents=True, exist_ok=True)
        args.out_json.write_text(json.dumps(transcripts, indent=2) + "\n", encoding="utf-8")
        print(f"  Wrote transcripts JSON -> {args.out_json}")

    print("\nALL PLAYWRIGHT E2E SMOKE TESTS PASSED!")


if __name__ == "__main__":
    main()
