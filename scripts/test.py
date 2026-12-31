#!/usr/bin/env python3
"""
Zero-dependency automated test suite for VoxBridge TTS.
Runs in ~2 seconds using Python 3 + JavaScriptCore (jsc) or Node.js (node).

Covers all agent-verifiable regression checks:
  1. Manifests, build artifacts, zip/xpi archives, and Kokoro vendor/WASM integrity
  2. Strict JS syntax validation across all Chrome & Firefox dist files
  3. Text chunking & abbreviation handling (text-processing.js)
  4. Kokoro device/dtype rules, 16-bit PCM WAV encoding, and ONNX concurrency queue
  5. AudioQueue state machine, Browser Voice fallback voice selection, retry & re-chunking
  6. Whole-page DOM extraction & live sentence highlighting (Google AI Overview, Shadow DOM, articles)
  7. Local/cloud HTTP provider adapters (Voicebox, OpenAI-compatible, Custom HTTP)

Usage:
  python3 scripts/test.py
  python3 scripts/test.py --runtime node
"""

import argparse
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
DIST = ROOT / "dist"

JSC_CANDIDATES = [
    "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc",
    "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc",
]


def find_js_runtime(preferred: str = "auto") -> tuple[str, str]:
    if preferred in ("auto", "jsc"):
        for path in JSC_CANDIDATES:
            if Path(path).is_file():
                return ("jsc", path)
        found = shutil.which("jsc")
        if found:
            return ("jsc", found)
        if preferred == "jsc":
            raise RuntimeError("JavaScriptCore (jsc) binary not found on this machine.")

    if preferred in ("auto", "node"):
        found_node = shutil.which("node")
        if found_node:
            return ("node", found_node)
        if preferred == "node":
            raise RuntimeError("Node.js (node) binary not found on PATH.")

    raise RuntimeError("Neither JavaScriptCore (jsc) nor Node.js (node) was found on PATH.")


def check_manifests_and_vendor():
    print("\n=== Suite 1: Manifests, Build Artifacts & Kokoro Vendor Integrity ===")
    checks = 0

    for target in ("chrome", "firefox"):
        d = DIST / target
        manifest_path = d / "manifest.json"
        assert manifest_path.is_file(), f"{target}: missing manifest.json (run scripts/build.py)"
        m = json.loads(manifest_path.read_text(encoding="utf-8"))

        assert m.get("manifest_version") == 3, f"{target}: manifest_version != 3"
        csp = m.get("content_security_policy", {}).get("extension_pages", "")
        assert "'wasm-unsafe-eval'" in csp, f"{target}: missing wasm-unsafe-eval CSP"

        for sz, icon_rel in m.get("icons", {}).items():
            assert (d / icon_rel).is_file(), f"{target}: missing icon {icon_rel} ({sz}px)"
        assert (d / m["action"]["default_popup"]).is_file(), f"{target}: missing popup"
        assert (d / m["options_ui"]["page"]).is_file(), f"{target}: missing options page"

        for cs in m.get("content_scripts", []):
            for js_rel in cs.get("js", []):
                assert (d / js_rel).is_file(), f"{target}: missing content script {js_rel}"

        war_resources = [
            res
            for block in m.get("web_accessible_resources", [])
            for res in block.get("resources", [])
        ]
        assert not any("kokoro" in r for r in war_resources), (
            f"{target}: vendor/kokoro must not be exposed in web_accessible_resources"
        )

        if target == "chrome":
            assert (d / m["background"]["service_worker"]).is_file(), "chrome: missing service_worker"
            assert "offscreen" in m.get("permissions", []), "chrome: missing offscreen permission"
            assert (d / "offscreen/offscreen.html").is_file(), "chrome: missing offscreen.html"
            assert (d / "offscreen/offscreen.js").is_file(), "chrome: missing offscreen.js"
        else:
            for script in m["background"].get("scripts", []):
                assert (d / script).is_file(), f"firefox: missing background script {script}"
            assert "offscreen" not in m.get("permissions", []), "firefox: should not request offscreen"
            assert "version_name" not in m, "firefox: manifest should not set Chromium-only version_name"
            assert "gecko" in m.get("browser_specific_settings", {}), "firefox: missing gecko settings"
            assert "gecko_android" in m.get("browser_specific_settings", {}), "firefox: missing gecko_android settings"
            assert (
                m["browser_specific_settings"]["gecko_android"].get("strict_min_version") == "120.0"
            ), "firefox: gecko_android strict_min_version != 120.0"
        checks += 1

    # Verify build provenance metadata matches across targets and Chrome version_name
    chrome_bi_path = DIST / "chrome" / "build-info.json"
    firefox_bi_path = DIST / "firefox" / "build-info.json"
    assert chrome_bi_path.is_file() and firefox_bi_path.is_file(), "Missing build-info.json in dist/"
    chrome_bi = json.loads(chrome_bi_path.read_text(encoding="utf-8"))
    firefox_bi = json.loads(firefox_bi_path.read_text(encoding="utf-8"))
    assert chrome_bi == firefox_bi, "Chrome and Firefox build-info.json differ"
    assert chrome_bi.get("commit") and chrome_bi.get("label"), f"Incomplete build-info.json: {chrome_bi}"
    chrome_manifest = json.loads((DIST / "chrome" / "manifest.json").read_text(encoding="utf-8"))
    assert chrome_manifest.get("version_name") == chrome_bi["label"], (
        f"chrome: version_name {chrome_manifest.get('version_name')!r} != build-info label {chrome_bi['label']!r}"
    )
    checks += 1

    # Verify packaged archives are valid zip files
    for archive_name in ("voxbridge-chrome.zip", "voxbridge-firefox.xpi"):
        archive = DIST / archive_name
        assert archive.is_file(), f"Missing packaged archive {archive_name}"
        with zipfile.ZipFile(archive, "r") as zf:
            names = set(zf.namelist())
            assert "manifest.json" in names, f"{archive_name}: missing manifest.json"
            assert "content/content.bundle.js" in names, f"{archive_name}: missing content.bundle.js"
            assert "build-info.json" in names, f"{archive_name}: missing build-info.json"
        checks += 1

    # Verify bundled Kokoro runtime consistency if present
    vendor_dir = SRC / "vendor" / "kokoro"
    if (vendor_dir / "ready.json").is_file():
        ready = json.loads((vendor_dir / "ready.json").read_text(encoding="utf-8"))
        assert ready.get("ready") is True, "vendor/kokoro/ready.json ready != true"

        kokoro_js = (vendor_dir / "kokoro.mjs").read_text(encoding="utf-8", errors="replace")
        assert len(kokoro_js) > 100_000, "kokoro.mjs looks truncated"
        assert not re.search(r"""from\s+['"]/npm/""", kokoro_js), "kokoro.mjs has unresolved /npm/ imports"

        # Verify embedded @huggingface/transformers version matches ready.json
        m_ver = re.search(r'version\s*:\s*["\']([0-9]+\.[0-9]+\.[0-9]+[^"\']*)["\']', kokoro_js)
        if m_ver and ready.get("transformersVersion"):
            assert m_ver.group(1) == ready["transformersVersion"], (
                f"Kokoro transformers version mismatch: kokoro.mjs={m_ver.group(1)} vs ready.json={ready['transformersVersion']}"
            )

        wasm_path = vendor_dir / "ort-wasm-simd-threaded.jsep.wasm"
        assert wasm_path.is_file(), "Missing ort-wasm-simd-threaded.jsep.wasm"
        assert wasm_path.read_bytes()[:4] == b"\x00asm", "ort-wasm-simd-threaded.jsep.wasm is not valid WASM"
        assert (vendor_dir / "ort-wasm-simd-threaded.jsep.mjs").is_file(), "Missing ort-wasm-simd-threaded.jsep.mjs"

        # Confirm vendor copied into both dist targets
        for target in ("chrome", "firefox"):
            assert (DIST / target / "vendor/kokoro/ready.json").is_file(), f"{target}: missing dist vendor ready.json"
            assert (DIST / target / "vendor/kokoro/ort-wasm-simd-threaded.jsep.wasm").is_file(), (
                f"{target}: missing dist vendor wasm"
            )
        print("  PASS: Kokoro-82M vendor bundle & WASM version match verified")
        checks += 1
    else:
        print("  INFO: Kokoro-82M vendor runtime not bundled (optional)")

    print(f"  PASS: {checks} manifest/artifact/vendor groups validated")


def check_js_syntax(runtime_kind: str, runtime_bin: str):
    print("\n=== Suite 2: Strict JS Syntax Validation (Chrome & Firefox dist) ===")
    checked = 0
    errors = []

    for target in ("chrome", "firefox"):
        target_dir = DIST / target
        for js_file in sorted(target_dir.rglob("*.js")):
            # Skip vendored third-party bundles
            if "vendor" in js_file.parts:
                continue
            checked += 1
            if runtime_kind == "jsc":
                if js_file.name == "content.bundle.js":
                    code = f"checkSyntax({str(js_file)!r});"
                else:
                    code = f"checkModuleSyntax(read({str(js_file)!r}));"
                res = subprocess.run([runtime_bin, "-e", code], capture_output=True, text=True, encoding="utf-8", errors="replace")
            else:
                if js_file.name == "content.bundle.js":
                    res = subprocess.run([runtime_bin, "--check", str(js_file)], capture_output=True, text=True, encoding="utf-8", errors="replace")
                else:
                    res = subprocess.run(
                        [runtime_bin, "--input-type=module", "--check"],
                        input=js_file.read_text(encoding="utf-8"),
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                    )
            if res.returncode != 0:
                errors.append((str(js_file.relative_to(ROOT)), (res.stderr or res.stdout).strip()))

    if errors:
        for rel, err in errors:
            print(f"  FAIL: Syntax error in {rel}:\n{err}")
        sys.exit(1)

    print(f"  PASS: All {checked} dist JS files passed strict syntax validation ({runtime_kind})")


def check_bundler_guards():
    print("\n=== Suite 2b: Build Bundler Safety Guards & Artifact Parity ===")
    build_path = ROOT / "scripts" / "build.py"
    spec = importlib.util.spec_from_file_location("voxbridge_build", build_path)
    assert spec and spec.loader, "Could not load scripts/build.py"
    build_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build_mod)

    checks = 0
    # Valid ESM stripping
    cleaned = build_mod.strip_esm_syntax("import { a, b } from './x.js';\nexport function greet() { return 1; }\nexport const VALUE = 2;")
    assert "import " not in cleaned and "export " not in cleaned, f"Unexpected leftover ESM: {cleaned!r}"
    assert "function greet()" in cleaned and "const VALUE = 2;" in cleaned
    checks += 1

    # Unsupported ESM rejection
    unsupported_samples = [
        "export default foo;",
        "import 'polyfill';",
        "export { a, b };",
        "export * from './x.js';",
        "import('./lazy.js');",
    ]
    for sample in unsupported_samples:
        try:
            build_mod.strip_esm_syntax(sample)
        except ValueError:
            checks += 1
        else:
            raise AssertionError(f"strip_esm_syntax failed to reject unsupported ESM: {sample!r}")

    # Top-level declaration extraction ignores indented declarations
    sample_code = "\n".join([
        "const TOP_A = 1;",
        "let topB = 2;",
        "var topC = 3;",
        "function topFn() {",
        "  const inner = 4;",
        "  function innerFn() {}",
        "}",
        "async function topAsync() {}",
        "class TopClass {}",
    ])
    decls = build_mod.extract_top_level_declarations(sample_code)
    assert decls == ["TOP_A", "topB", "topC", "topFn", "topAsync", "TopClass"], f"Unexpected decls: {decls}"
    checks += 1

    # BUILD_INFO stamping replaces placeholder and rejects files missing BUILD_INFO
    fake_info = {"version": "1.0.0", "commit": "abc1234", "dirty": False, "commitDate": "2026-12-30T00:00:00Z", "label": "v1.0.0 (abc1234)"}
    stamped = build_mod.stamp_build_info_js("export const BUILD_INFO = {\n  commit: 'dev'\n};", fake_info)
    assert '"commit": "abc1234"' in stamped and "export const BUILD_INFO = {" in stamped, f"Unexpected stamped output: {stamped!r}"
    checks += 1
    try:
        build_mod.stamp_build_info_js("export const OTHER = 1;", fake_info)
    except ValueError:
        checks += 1
    else:
        raise AssertionError("stamp_build_info_js failed to reject missing BUILD_INFO declaration")

    # Chrome and Firefox content bundles exist, are identical, and match build_content_bundle()
    expected_bundle = build_mod.build_content_bundle()
    chrome_bundle = (DIST / "chrome" / "content" / "content.bundle.js").read_text(encoding="utf-8")
    firefox_bundle = (DIST / "firefox" / "content" / "content.bundle.js").read_text(encoding="utf-8")
    assert chrome_bundle == firefox_bundle, "Chrome and Firefox content.bundle.js differ"
    assert chrome_bundle == expected_bundle, "dist content.bundle.js is stale relative to src/ (re-run scripts/build.py)"
    checks += 1

    print(f"  PASS: {checks} bundler safety guard & bundle parity checks passed")


JS_TEST_HARNESS = r"""
// ============================================================================
// VoxBridge Automated JS Test Harness (runs under macOS JavaScriptCore)
// ============================================================================

const ROOT = __ROOT__;
let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (!cond) {
    print('  FAIL: ' + msg);
    failed++;
  } else {
    passed++;
  }
}

function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    print('  FAIL: ' + msg + ' (expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual) + ')');
    failed++;
  } else {
    passed++;
  }
}

function stripEsm(relPath) {
  let code = read(ROOT + '/' + relPath);
  code = code.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, '');
  code = code.replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '');
  return code;
}

// Base64 polyfills for jsc (not built into raw jsc shell)
if (typeof globalThis.btoa !== 'function') {
  const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  globalThis.btoa = function btoa(bin) {
    let out = '';
    for (let i = 0; i < bin.length; i += 3) {
      const a = bin.charCodeAt(i);
      const b = i + 1 < bin.length ? bin.charCodeAt(i + 1) : 0;
      const c = i + 2 < bin.length ? bin.charCodeAt(i + 2) : 0;
      const triple = (a << 16) | (b << 8) | c;
      out += CHARS[(triple >> 18) & 63];
      out += CHARS[(triple >> 12) & 63];
      out += i + 1 < bin.length ? CHARS[(triple >> 6) & 63] : '=';
      out += i + 2 < bin.length ? CHARS[triple & 63] : '=';
    }
    return out;
  };
}
if (typeof globalThis.atob !== 'function') {
  const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  globalThis.atob = function atob(b64) {
    const clean = b64.replace(/=+$/, '');
    let out = '';
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < clean.length; i++) {
      const idx = CHARS.indexOf(clean[i]);
      if (idx === -1) continue;
      buffer = (buffer << 6) | idx;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out += String.fromCharCode((buffer >> bits) & 0xff);
      }
    }
    return out;
  };
}
if (typeof globalThis.Blob !== 'function') {
  globalThis.Blob = class MockBlob {
    constructor(parts = [], opts = {}) {
      this.parts = parts;
      this.type = opts.type || '';
    }
    async arrayBuffer() {
      const part = this.parts[0];
      if (part instanceof ArrayBuffer) return part;
      if (ArrayBuffer.isView(part)) return part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength);
      return new ArrayBuffer(0);
    }
  };
}
if (typeof globalThis.AbortController !== 'function') {
  globalThis.AbortController = class MockAbortController {
    constructor() {
      const listeners = [];
      this.signal = {
        aborted: false,
        addEventListener(ev, fn) {
          if (ev === 'abort' && typeof fn === 'function') listeners.push(fn);
        },
        removeEventListener(ev, fn) {
          if (ev !== 'abort') return;
          const idx = listeners.indexOf(fn);
          if (idx >= 0) listeners.splice(idx, 1);
        },
      };
      this._listeners = listeners;
    }
    abort() {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      for (const fn of this._listeners.slice()) fn();
    }
  };
}
// Always install deterministic timer queue for fast, synchronous unit tests under jsc
{
  const timers = [];
  let nextId = 1;
  globalThis.setTimeout = (fn, ms = 0) => {
    const id = nextId++;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const t = timers.find((x) => x.id === id);
    if (t) t.cleared = true;
  };
  globalThis.setInterval = (fn, ms = 0) => setTimeout(fn, ms);
  globalThis.clearInterval = (id) => clearTimeout(id);
  globalThis.__flushTimers = () => {
    while (timers.length > 0) {
      const t = timers.shift();
      if (!t.cleared) t.fn();
    }
  };
}

// ============================================================================
// Suite 3: Text Processing & Chunking
// ============================================================================
print('\n=== Suite 3: Text Processing & Chunking ===');
{
  const mod = new Function(
    stripEsm('src/shared/constants.js') + '\n' +
    stripEsm('src/shared/text-processing.js') + '\n' +
    'return { CHUNKING_MODES, READING_PROFILES, resolveReadingFilters, splitIntoChunks, normalizeTextForSpeech, formatTextForSpeech, isSpeakableChunk };'
  )();

  assertEq(
    mod.normalizeTextForSpeech('Hello\u200B  world\r\n\r\n\r\nNext'),
    'Hello world\n\nNext',
    'normalizeTextForSpeech strips zero-width chars and collapses newlines'
  );

  // DR-008 / DR-009: Drop punctuation/symbol-only chunks (>>), don't split URLs at ?, normalize minus/URLs/~/vs.
  const punctChunks = mod.splitIntoChunks('>>\n\n---\n\n▶\n\nReal reply text here.', {
    mode: mod.CHUNKING_MODES.SENTENCE,
    maxChars: 240,
  });
  assertEq(punctChunks.length, 1, 'splitIntoChunks drops punctuation/symbol-only chunks like >>');
  assertEq(punctChunks[0], 'Real reply text here.', 'Only speakable chunk survives punctuation filter');
  assertEq(mod.splitIntoChunks('>>', { mode: mod.CHUNKING_MODES.FULL }).length, 0, 'Full mode drops punctuation-only text');

  const urlChunks = mod.splitIntoChunks('Watch https://www.youtube.com/watch?v=cGgP9dgxQ_s Embed now.', {
    mode: mod.CHUNKING_MODES.SENTENCE,
    maxChars: 240,
  });
  assertEq(urlChunks.length, 1, 'Sentence chunking never splits bare URLs at ?');
  assert(urlChunks[0].includes('https://www.youtube.com/watch?v=cGgP9dgxQ_s'), 'Preserves complete bare URL intact in display chunk');

  assertEq(
    mod.formatTextForSpeech('Check https://x.com/gundam_info/status/2136790604504011216.'),
    'Check link to x.com.',
    'formatTextForSpeech shortens long bare URLs to spoken hostname without 19-digit IDs'
  );
  assertEq(
    mod.formatTextForSpeech('Watch https://www.youtube.com/watch?v=cGgP9dgxQ_s Embed'),
    'Watch link to youtube.com Embed',
    'formatTextForSpeech strips www. from spoken URL hostname'
  );
  assertEq(
    mod.formatTextForSpeech('A link marked − indicates a negative relation, e.g. −15.'),
    'A link marked minus indicates a negative relation, e.g. minus 15.',
    'formatTextForSpeech normalizes Unicode minus U+2212 to spoken minus'
  );
  assertEq(
    mod.formatTextForSpeech('The Biggest Claims vs. Reality at ~7,000-foot elevation ▶'),
    'The Biggest Claims versus Reality at about 7,000-foot elevation',
    'formatTextForSpeech cleans vs., ~number, and decorative play symbol'
  );

  // DR-010 / US-13: Reading verbosity presets (clean / social / accessibility) + emoji & hashtag filtering
  const cleanFilters = mod.resolveReadingFilters({ readingProfile: mod.READING_PROFILES.CLEAN });
  const socialFilters = mod.resolveReadingFilters({ readingProfile: mod.READING_PROFILES.SOCIAL });
  const a11yFilters = mod.resolveReadingFilters({ readingProfile: mod.READING_PROFILES.ACCESSIBILITY });
  assert(cleanFilters.stripEmojis && cleanFilters.stripHashtags && cleanFilters.stripSocialMetrics && cleanFilters.stripFiguresAndCaptions && cleanFilters.shortenUrls && !cleanFilters.includeUiControls, 'US-13: clean profile defaults match Clean Prose preset');
  assert(socialFilters.stripEmojis && !socialFilters.stripHashtags && !socialFilters.stripSocialMetrics && socialFilters.stripFiguresAndCaptions && socialFilters.shortenUrls && !socialFilters.includeUiControls, 'US-13: social profile keeps hashtags & social metrics while stripping emojis');
  assert(!a11yFilters.stripEmojis && !a11yFilters.stripHashtags && !a11yFilters.stripSocialMetrics && !a11yFilters.stripFiguresAndCaptions && !a11yFilters.shortenUrls && a11yFilters.includeUiControls, 'US-13: accessibility profile preserves all content, counts & UI controls');

  const shortCaption = 'How Dumbledore Tricked Gringotts Into Telling the Truth 🎣 #harrypotter';
  assertEq(
    mod.formatTextForSpeech(shortCaption, { readingProfile: 'clean' }),
    'How Dumbledore Tricked Gringotts Into Telling the Truth',
    'US-13 clean: strips emoji (🎣) and trailing hashtag (#harrypotter)'
  );
  assertEq(
    mod.formatTextForSpeech(shortCaption, { readingProfile: 'social' }),
    'How Dumbledore Tricked Gringotts Into Telling the Truth #harrypotter',
    'US-13 social: strips emoji (🎣) while preserving #harrypotter'
  );
  assertEq(
    mod.formatTextForSpeech(shortCaption, { readingProfile: 'accessibility' }),
    shortCaption,
    'US-13 accessibility: preserves emoji and hashtag verbatim'
  );
  assertEq(
    mod.formatTextForSpeech('Frisco King #movie #friscoking', { readingProfile: 'clean' }),
    'Frisco King',
    'US-13 clean: strips trailing multi-hashtag clusters'
  );
  assertEq(
    mod.formatTextForSpeech('Using #WebGPU in C# © 2026', { readingProfile: 'clean' }),
    'Using WebGPU in C# © 2026',
    'US-13 clean: strips inline # prefix while preserving C# and ©'
  );
  assertEq(
    mod.formatTextForSpeech('See https://x.com/gundam_info/status/2136790604504011216', { readingProfile: 'accessibility' }),
    'See https://x.com/gundam_info/status/2136790604504011216',
    'US-13 accessibility: preserves full bare URL when shortenUrls is false'
  );

  const sample = [
    'Dr. Smith arrived at 9 a.m. in the U.S. capital. He carried three heavy notebooks! Did anyone notice?',
    'The second paragraph tells a longer story about how local AI narration flows much better when sentences stay grouped together. Listeners immediately notice when prosody resets between lines. Keeping a paragraph intact avoids that studio-booth jump.',
    'Third short paragraph.'
  ].join('\n\n');

  const s = mod.splitIntoChunks(sample, { mode: mod.CHUNKING_MODES.SENTENCE, maxChars: 240 });
  const b = mod.splitIntoChunks(sample, { mode: mod.CHUNKING_MODES.BALANCED, maxChars: 280 });
  const p = mod.splitIntoChunks(sample, { mode: mod.CHUNKING_MODES.PARAGRAPH, maxChars: 1600 });
  const f = mod.splitIntoChunks(sample, { mode: mod.CHUNKING_MODES.FULL, maxChars: 8000 });

  assert(s.some((c) => c.includes('Dr. Smith arrived at 9 a.m. in the U.S. capital.')), 'Abbreviation merging keeps Dr. / a.m. / U.S. intact');
  assert(s.length >= 6, 'Sentence mode produces fine-grained sentence chunks');
  assertEq(p.length, 3, 'Paragraph mode keeps 3 paragraphs intact');
  assertEq(f.length, 1, 'Full mode produces 1 cohesive chunk');
  assert(b.length <= s.length && b.length >= p.length, 'Balanced mode sits between sentence and paragraph counts');
  print('  PASS: Text processing & chunking modes verified');
}

// ============================================================================
// Suite 4: Kokoro Device/Dtype, 16-bit WAV Encoder, & ONNX Concurrency Queue
// ============================================================================
async function testKokoroSuite() {
  print('\n=== Suite 4: Kokoro Precision Rules, WAV Encoding & Concurrency Queue ===');
  globalThis.chrome = { runtime: { getURL: (p) => 'chrome-extension://test/' + p, sendMessage: () => {} } };
  globalThis.navigator = { gpu: {}, userAgent: 'Chrome/130' };

  const mod = new Function(
    stripEsm('src/shared/browser-api.js') + '\n' +
    stripEsm('src/shared/constants.js') + '\n' +
    stripEsm('src/providers/kokoro-engine.js') + '\n' +
    stripEsm('src/providers/kokoro-browser.js') + '\n' +
    stripEsm('src/offscreen/offscreen.js') + '\n' +
    'return { resolveKokoroDeviceAndDtype, encodeFloat32ToWavBlob, enqueueKokoroInference, cancelKokoroRequests, clampKokoroSpeed, ensureDirectKokoroModel, resetDirectKokoroModelForTest, inspectKokoroAudioSamples, runKokoroGenerateWithGuard, createKokoroSession, createKokoroQueue, createOffscreenMessageHandler };'
  )();

  // WebGPU must ALWAYS force fp32 regardless of requested quantization
  const autoGpu = mod.resolveKokoroDeviceAndDtype('auto', 'q8');
  assertEq(autoGpu.device, 'webgpu', 'auto selects webgpu when navigator.gpu exists');
  assertEq(autoGpu.dtype, 'fp32', 'webgpu forces fp32 even when q8 requested');

  const explicitGpu = mod.resolveKokoroDeviceAndDtype('webgpu', 'q4');
  assertEq(explicitGpu.dtype, 'fp32', 'explicit webgpu forces fp32 even when q4 requested');

  const wasmQ8 = mod.resolveKokoroDeviceAndDtype('wasm', 'q8');
  assertEq(wasmQ8.device, 'wasm', 'explicit wasm stays wasm');
  assertEq(wasmQ8.dtype, 'q8', 'wasm honors q8 quantization');

  globalThis.navigator = { userAgent: 'Firefox/130' };
  const autoNoGpu = mod.resolveKokoroDeviceAndDtype('auto', 'q8');
  assertEq(autoNoGpu.device, 'wasm', 'auto falls back to wasm without navigator.gpu');
  assertEq(autoNoGpu.dtype, 'q8', 'auto wasm fallback uses q8');

  // WAV encoding verification
  const samples = new Float32Array([0, 0.5, -0.5, 2.0, -2.0, NaN, Infinity]);
  const wavBlob = mod.encodeFloat32ToWavBlob(samples, 24000);
  const wavBuf = await wavBlob.arrayBuffer();
  const dv = new DataView(wavBuf);
  const tag = (off) => String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
  assertEq(tag(0), 'RIFF', 'WAV starts with RIFF');
  assertEq(tag(8), 'WAVE', 'WAV contains WAVE header');
  assertEq(tag(12), 'fmt ', 'WAV contains fmt chunk');
  assertEq(dv.getUint16(20, true), 1, 'WAV format is PCM (1)');
  assertEq(dv.getUint32(24, true), 24000, 'WAV sample rate is 24000 Hz');
  assertEq(dv.getUint16(34, true), 16, 'WAV bit depth is 16-bit');
  assertEq(tag(36), 'data', 'WAV contains data chunk');
  assertEq(dv.getUint32(40, true), samples.length * 2, 'WAV data byte length matches 16-bit samples');
  assertEq(dv.getInt16(44 + 6, true), 32767, 'WAV clamps >1.0 sample to +32767');
  assertEq(dv.getInt16(44 + 8, true), -32768, 'WAV clamps <-1.0 sample to -32768');
  assertEq(dv.getInt16(44 + 10, true), 0, 'WAV converts NaN sample to 0');
  assertEq(dv.getInt16(44 + 12, true), 0, 'WAV converts Infinity sample to 0');

  // Concurrency serialization: 4 overlapping calls must NEVER overlap (maxActive === 1)
  let active = 0;
  let maxActive = 0;
  const order = [];
  const makeTask = (id, shouldFail = false) => async () => {
    active++;
    if (active > maxActive) maxActive = active;
    order.push('start-' + id);
    await Promise.resolve();
    await Promise.resolve();
    order.push('end-' + id);
    active--;
    if (shouldFail) throw new Error('boom-' + id);
    return 'ok-' + id;
  };

  const p1 = mod.enqueueKokoroInference(makeTask(1));
  const p2 = mod.enqueueKokoroInference(makeTask(2, true));
  const p3 = mod.enqueueKokoroInference(makeTask(3));
  const p4 = mod.enqueueKokoroInference(makeTask(4));

  const r1 = await p1;
  let r2Err = '';
  try { await p2; } catch (e) { r2Err = e.message; }
  const r3 = await p3;
  const r4 = await p4;

  assertEq(maxActive, 1, 'enqueueKokoroInference strictly serializes overlapping ONNX calls (maxActive === 1)');
  assertEq(order.join(','), 'start-1,end-1,start-2,end-2,start-3,end-3,start-4,end-4', 'tasks run strictly FIFO without overlap');
  assertEq(r1, 'ok-1', 'task 1 resolves');
  assertEq(r2Err, 'boom-2', 'task 2 error propagates to caller');
  assertEq(r3, 'ok-3', 'queue recovers cleanly after failed task');
  assertEq(r4, 'ok-4', 'subsequent task completes cleanly');

  // DR-007: Kokoro speed clamping + leading silence pad (40ms = 960 samples @ 24kHz)
  assertEq(mod.clampKokoroSpeed(2.0), 1.25, 'clampKokoroSpeed caps 2.0x to 1.25x to prevent onset syllable clipping');
  assertEq(mod.clampKokoroSpeed(1.5), 1.25, 'clampKokoroSpeed caps 1.5x to 1.25x');
  assertEq(mod.clampKokoroSpeed(1.0), 1.0, 'clampKokoroSpeed preserves 1.0x');
  assertEq(mod.clampKokoroSpeed(0.75), 0.85, 'clampKokoroSpeed floors 0.75x to 0.85x');

  const paddedBlob = mod.encodeFloat32ToWavBlob(new Float32Array([0.5, -0.5]), 24000, 40);
  const paddedBuf = await paddedBlob.arrayBuffer();
  const pdv = new DataView(paddedBuf);
  assertEq(pdv.getUint32(40, true), (960 + 2) * 2, 'WAV leadingSilenceMs=40 prepends 960 silence samples @ 24kHz');
  assertEq(pdv.getInt16(44, true), 0, 'First padded sample is digital silence (0)');
  assertEq(pdv.getInt16(44 + 959 * 2, true), 0, 'Last padded sample is digital silence (0)');
  assert(pdv.getInt16(44 + 960 * 2, true) > 16000, 'Waveform begins immediately after leading silence pad');

  // DR-009: Stale queued Kokoro jobs return { cancelled: true } in 0ms without running ONNX inference
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise((r) => { markFirstStarted = r; });
  const ranTokens = [];
  const k1 = mod.enqueueKokoroInference(
    () => new Promise((resolve) => {
      ranTokens.push(1);
      releaseFirst = () => resolve('done-1');
      markFirstStarted();
    }),
    { clientId: 'tab-skip', token: 1 }
  );
  await firstStarted; // k1 is now actively running ONNX inference
  const k2 = mod.enqueueKokoroInference(() => { ranTokens.push(2); return 'done-2'; }, { clientId: 'tab-skip', token: 2 });
  const k3 = mod.enqueueKokoroInference(() => { ranTokens.push(3); return 'done-3'; }, { clientId: 'tab-skip', token: 3 });
  const k4 = mod.enqueueKokoroInference(() => { ranTokens.push(4); return 'done-4'; }, { clientId: 'tab-skip', token: 4 });
  const k5 = mod.enqueueKokoroInference(() => { ranTokens.push(5); return 'done-5'; }, { clientId: 'tab-skip', token: 5 });

  releaseFirst();
  const [kr1, kr2, kr3, kr4, kr5] = await Promise.all([k1, k2, k3, k4, k5]);
  assertEq(kr1, 'done-1', 'in-flight job 1 completes');
  assertEq(kr2?.cancelled, true, 'superseded job 2 returns { cancelled: true }');
  assertEq(kr3?.cancelled, true, 'superseded job 3 returns { cancelled: true }');
  assertEq(kr4?.cancelled, true, 'superseded job 4 returns { cancelled: true }');
  assertEq(kr5, 'done-5', 'latest target job 5 runs immediately after job 1');
  assertEq(ranTokens.join(','), '1,5', 'stale queued Kokoro jobs never invoke ONNX inference');

  // Explicit cancelKokoroRequests supersedes queued work even without a follow-up request
  let releaseBlocker;
  let markBlockerStarted;
  const blockerStarted = new Promise((r) => { markBlockerStarted = r; });
  const b1 = mod.enqueueKokoroInference(
    () => new Promise((resolve) => {
      releaseBlocker = () => resolve('b1');
      markBlockerStarted();
    }),
    { clientId: 'tab-cancel', token: 10 }
  );
  await blockerStarted;
  let cancelledTaskRan = false;
  const b2 = mod.enqueueKokoroInference(
    () => { cancelledTaskRan = true; return 'b2'; },
    { clientId: 'tab-cancel', token: 11 }
  );
  mod.cancelKokoroRequests('tab-cancel', 12);
  releaseBlocker();
  const br2 = await b2;
  await b1;
  assertEq(br2?.cancelled, true, 'cancelKokoroRequests marks queued jobs cancelled');
  assertEq(cancelledTaskRan, false, 'cancelled Kokoro task never runs');

  // H3: WebGPU -> WASM fallback caches under requested key so subsequent chunks do NOT reload the model
  globalThis.navigator = { gpu: {}, userAgent: 'Chrome/130' };
  mod.resetDirectKokoroModelForTest();
  const loadCalls = [];
  const fakeInstance = { generate: async () => ({ audio: new Float32Array([0.1]), sampling_rate: 24000 }) };
  const fakeImport = async () => ({
    env: { backends: { onnx: { wasm: {} } } },
    KokoroTTS: {
      from_pretrained: async (_id, opts) => {
        loadCalls.push(`${opts.device}|${opts.dtype}`);
        if (opts.device === 'webgpu') throw new Error('WebGPU adapter unavailable');
        return fakeInstance;
      },
    },
  });
  const inst1 = await mod.ensureDirectKokoroModel({
    modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
    requestedDevice: 'auto',
    requestedDtype: 'q8',
    importModule: fakeImport,
  });
  const inst2 = await mod.ensureDirectKokoroModel({
    modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
    requestedDevice: 'auto',
    requestedDtype: 'q8',
    importModule: fakeImport,
  });
  assertEq(inst1, fakeInstance, 'H3: first load falls back from WebGPU fp32 to WASM q8');
  assertEq(inst2, fakeInstance, 'H3: second chunk returns cached WASM instance');
  assertEq(loadCalls.join(','), 'webgpu|fp32,wasm|q8', 'H3: subsequent chunks reuse WASM session without reloading');

  // DR-014 / DR-015: inspectKokoroAudioSamples & runKokoroGenerateWithGuard failover
  const healthySamples = new Float32Array([0.1, -0.2, 0.35, -0.15, 0.05]);
  assertEq(mod.inspectKokoroAudioSamples(healthySamples).ok, true, 'DR-014: healthy waveform passes sample check');
  const nanSamples = new Float32Array([NaN, NaN, 0.1, 0.2]);
  assertEq(mod.inspectKokoroAudioSamples(nanSamples).ok, false, 'DR-014: NaN waveform fails sample check');
  const extremeSamples = new Float32Array([0.1, 50.0, -40.0, 0.2]);
  assertEq(mod.inspectKokoroAudioSamples(extremeSamples).ok, false, 'DR-014: extreme amplitude waveform fails sample check');
  const silentSamples = new Float32Array([0, 0, 0, 0]);
  assertEq(mod.inspectKokoroAudioSamples(silentSamples).ok, false, 'DR-014: all-zero silent waveform fails sample check');

  // Validation error scope triggers WASM failover even when WebGPU returned finite samples
  let pushCount = 0;
  let popCount = 0;
  let fallbackCalls = 0;
  const gpuWithValidationErr = {
    pushErrorScope: (filter) => { if (filter === 'validation') pushCount++; },
    popErrorScope: async () => { popCount++; return { message: "BindGroup with 'ReduceMeanShared' label is invalid" }; },
    addEventListener: () => {},
  };
  const webGpuInst = { generate: async () => ({ audio: healthySamples, sampling_rate: 24000 }) };
  const wasmInst = { generate: async () => ({ audio: healthySamples, sampling_rate: 24000 }) };
  const guardedVal = await mod.runKokoroGenerateWithGuard({
    instance: webGpuInst,
    activeDevice: 'webgpu',
    gpuDevice: gpuWithValidationErr,
    text: 'Test card 56',
    voice: 'af_heart',
    speed: 1.0,
    onFallbackToWasm: async () => { fallbackCalls++; return wasmInst; },
  });
  assertEq(pushCount, 1, 'DR-014: pushErrorScope(validation) called before WebGPU generate');
  assertEq(popCount, 1, 'DR-014: popErrorScope() balanced after WebGPU generate');
  assertEq(fallbackCalls, 1, 'DR-014: GPUValidationError triggers WASM failover once');
  assertEq(guardedVal.fellBackToWasm, true, 'DR-014: returns fellBackToWasm=true on validation error');
  assert(
    guardedVal.notice.includes('WebGPU') && guardedVal.notice.includes('WASM'),
    'DR-014: failover notice mentions both WebGPU and WASM'
  );

  // Corrupted NaN samples with clean popErrorScope also trigger WASM failover
  let nanFallbackCalls = 0;
  const gpuClean = {
    pushErrorScope: () => {},
    popErrorScope: async () => null,
    addEventListener: () => {},
  };
  const guardedNan = await mod.runKokoroGenerateWithGuard({
    instance: { generate: async () => ({ audio: nanSamples, sampling_rate: 24000 }) },
    activeDevice: 'webgpu',
    gpuDevice: gpuClean,
    text: 'Test card 2/66',
    voice: 'af_heart',
    speed: 1.0,
    onFallbackToWasm: async () => { nanFallbackCalls++; return wasmInst; },
  });
  assertEq(nanFallbackCalls, 1, 'DR-015: corrupted NaN samples trigger WASM failover even without GPU error');
  assertEq(guardedNan.fellBackToWasm, true, 'DR-015: returns fellBackToWasm=true on NaN output');

  // Healthy WebGPU run never invokes onFallbackToWasm
  let healthyFallbackCalls = 0;
  const guardedOk = await mod.runKokoroGenerateWithGuard({
    instance: webGpuInst,
    activeDevice: 'webgpu',
    gpuDevice: gpuClean,
    text: 'Healthy sentence',
    voice: 'af_heart',
    speed: 1.0,
    onFallbackToWasm: async () => { healthyFallbackCalls++; return wasmInst; },
  });
  assertEq(healthyFallbackCalls, 0, 'DR-014: healthy WebGPU run does not trigger WASM fallback');
  assertEq(guardedOk.fellBackToWasm, false, 'DR-014: healthy WebGPU run returns fellBackToWasm=false');

  // Phase 3a: Shared createKokoroSession().synthesize() persists WASM session across subsequent chunks after mid-session WebGPU failover
  {
    const session = mod.createKokoroSession();
    const sessionLoads = [];
    let webGpuGenCalls = 0;
    let wasmGenCalls = 0;
    const sessionGpu = {
      pushErrorScope: () => {},
      popErrorScope: async () => ({ message: 'Invalid ConvTranspose2D bind group' }),
      addEventListener: () => {},
    };
    const sessionImport = async () => ({
      env: { backends: { onnx: { wasm: {}, webgpu: { device: sessionGpu } } } },
      KokoroTTS: {
        from_pretrained: async (_id, opts) => {
          sessionLoads.push(`${opts.device}|${opts.dtype}`);
          if (opts.device === 'webgpu') {
            return {
              generate: async () => {
                webGpuGenCalls++;
                return { audio: healthySamples, sampling_rate: 24000 };
              },
            };
          }
          return {
            generate: async () => {
              wasmGenCalls++;
              return { audio: healthySamples, sampling_rate: 24000 };
            },
          };
        },
      },
    });

    const chunk1 = await session.synthesize({
      requestedDevice: 'auto',
      requestedDtype: 'q8',
      voice: 'af_heart',
      speed: 2.0,
      text: 'Card 56 triggers WebGPU validation error.',
      importModule: sessionImport,
    });
    assert(Boolean(chunk1.audioBase64) && chunk1.mimeType === 'audio/wav', 'Session synthesize returns base64 WAV on failover');
    assertEq(chunk1.generatedSpeed, 1.25, 'Session synthesize clamps 2.0x speed to 1.25x');
    assert(Boolean(chunk1.notice) && chunk1.notice.includes('WASM'), 'Chunk 1 surfaces WebGPU->WASM failover notice');
    assertEq(session.getState().activeDevice, 'wasm', 'Session activeDevice switches permanently to wasm');

    const chunk2 = await session.synthesize({
      requestedDevice: 'auto',
      requestedDtype: 'q8',
      voice: 'af_heart',
      speed: 1.0,
      text: 'Card 57 stays cleanly on cached WASM.',
      importModule: sessionImport,
    });
    assert(Boolean(chunk2.audioBase64) && !chunk2.notice, 'Chunk 2 synthesizes cleanly on cached WASM with no repeat error notice');
    assertEq(sessionLoads.join(','), 'webgpu|fp32,wasm|q8', 'Session loads WebGPU once, fails over to WASM once, and reuses WASM on Chunk 2');
    assertEq(webGpuGenCalls, 1, 'WebGPU generate is never retried after mid-session failover');
    assertEq(wasmGenCalls, 2, 'WASM generate serves both the failover retry and Chunk 2');
  }

  // Phase 3a: Offscreen message handler lifecycle (progress routing, synthesis, cancel, unload)
  {
    const progressSent = [];
    let offscreenGenCalls = 0;
    let releaseFirstOffscreen = null;
    let markFirstOffscreen = null;
    const firstOffscreenInFlight = new Promise((r) => { markFirstOffscreen = r; });

    const mockOffscreenRuntime = {
      sendMessage(msg) {
        progressSent.push(msg);
        return Promise.resolve({ ok: true });
      },
    };
    const offscreenImport = async () => ({
      env: { backends: { onnx: { wasm: {} } } },
      KokoroTTS: {
        from_pretrained: async (_id, opts) => {
          opts.progress_callback?.({ status: 'downloading', file: 'model_quantized.onnx', progress: 42.4 });
          return {
            generate: async (txt) => {
              offscreenGenCalls++;
              if (txt === 'Hold first') {
                markFirstOffscreen();
                await new Promise((r) => { releaseFirstOffscreen = r; });
              }
              return { audio: healthySamples, sampling_rate: 24000 };
            },
          };
        },
      },
    });

    const handler = mod.createOffscreenMessageHandler({
      runtime: mockOffscreenRuntime,
      importModule: offscreenImport,
    });
    const sendOffscreen = (msg) =>
      new Promise((resolve) => {
        const isAsync = handler(msg, {}, (res) => resolve(res));
        if (!isAsync) Promise.resolve().then(() => resolve(undefined));
      });

    assertEq(handler({ type: 'VOXBRIDGE_KOKORO_SYNTHESIZE' }, {}, () => {}), false, 'Offscreen handler ignores messages without target=offscreen');

    const pFirst = sendOffscreen({
      type: 'VOXBRIDGE_KOKORO_SYNTHESIZE',
      target: 'offscreen',
      payload: { text: 'Hold first', voice: 'af_heart', speed: 1.0, device: 'wasm', dtype: 'q8', clientId: 'tab-77', token: 1, tabId: 77 },
    });
    await firstOffscreenInFlight;
    const pStale = sendOffscreen({
      type: 'VOXBRIDGE_KOKORO_SYNTHESIZE',
      target: 'offscreen',
      payload: { text: 'Stale second', voice: 'af_heart', speed: 1.0, device: 'wasm', dtype: 'q8', clientId: 'tab-77', token: 2, tabId: 77 },
    });
    const cancelAck = await new Promise((resolve) => {
      handler({ type: 'VOXBRIDGE_KOKORO_CANCEL', target: 'offscreen', payload: { clientId: 'tab-77', token: 3 } }, {}, resolve);
    });
    assertEq(cancelAck?.ok, true, 'Offscreen KOKORO_CANCEL responds ok synchronously');

    releaseFirstOffscreen();
    const [resFirst, resStale] = await Promise.all([pFirst, pStale]);
    assertEq(resFirst?.ok, true, 'Offscreen KOKORO_SYNTHESIZE resolves ok');
    assert(Boolean(resFirst?.audioBase64) && resFirst?.mimeType === 'audio/wav', 'Offscreen KOKORO_SYNTHESIZE returns WAV payload');
    assertEq(progressSent.length, 1, 'Offscreen progress callback emits KOKORO_PROGRESS');
    assertEq(progressSent[0]?.targetTabId, 77, 'Offscreen KOKORO_PROGRESS forwards targetTabId 77');
    assertEq(progressSent[0]?.payload?.progress, 42, 'Offscreen KOKORO_PROGRESS rounds progress percentage');
    assertEq(resStale?.ok === true && resStale?.cancelled === true, true, 'Offscreen cancelled request returns { ok: true, cancelled: true }');
    assertEq(offscreenGenCalls, 1, 'Offscreen cancelled queued request never invokes ONNX generate');

    const unloadRes = await sendOffscreen({ type: 'VOXBRIDGE_KOKORO_UNLOAD', target: 'offscreen' });
    assertEq(unloadRes?.ok, true, 'Offscreen KOKORO_UNLOAD resolves ok');
  }

  print('  PASS: Shared Kokoro engine, precision rules, WAV encoding, WebGPU failover persistence & offscreen adapter verified');
}

// ============================================================================
// Suite 5: AudioQueue Fallback, Voice Selection, Prefetch Deferral & Retry
// ============================================================================
async function testAudioQueueSuite() {
  print('\n=== Suite 5: AudioQueue Fallback, Voice Selection & Retry ===');
  const spoken = [];
  let cancelCount = 0;
  const mockVoices = [
    { name: 'Albert', lang: 'en-US', default: true, voiceURI: 'Albert' },
    { name: 'Bad News', lang: 'en-US', default: false, voiceURI: 'Bad News' },
    { name: 'Zarvox', lang: 'en-US', default: false, voiceURI: 'Zarvox' },
    { name: 'Samantha', lang: 'en-US', default: false, voiceURI: 'Samantha' },
  ];

  globalThis.SpeechSynthesisUtterance = class MockUtterance {
    constructor(text) {
      this.text = text;
      this.rate = 1.0;
      this.voice = null;
      this.onend = null;
      this.onerror = null;
    }
  };
  globalThis.window = {
    speechSynthesis: {
      speaking: false,
      pending: false,
      getVoices: () => mockVoices,
      cancel: () => { cancelCount++; },
      speak: (u) => { spoken.push(u); },
      pause: () => {},
      resume: () => {},
    },
  };

  let runtimeHandler = async () => ({ ok: true, audioBase64: btoa('fake'), mimeType: 'audio/wav' });
  globalThis.chrome = {
    runtime: {
      sendMessage: (msg, cb) => {
        Promise.resolve(runtimeHandler(msg)).then(
          (res) => cb && cb(res),
          (err) => {
            globalThis.chrome.runtime.lastError = { message: err.message };
            cb && cb(undefined);
            globalThis.chrome.runtime.lastError = null;
          }
        );
      },
    },
  };

  const mod = new Function(
    stripEsm('src/shared/browser-api.js') + '\n' +
    stripEsm('src/shared/constants.js') + '\n' +
    stripEsm('src/shared/text-processing.js') + '\n' +
    stripEsm('src/content/playback-config.js') + '\n' +
    stripEsm('src/content/route-watcher.js') + '\n' +
    stripEsm('src/content/media-session.js') + '\n' +
    stripEsm('src/content/audio-output.js') + '\n' +
    stripEsm('src/content/audio-queue.js') + '\n' +
    'return { AudioQueue, SpaRouteWatcher, createDefaultConfig, CHUNKING_MODES, clampPlaybackRate, resolvePlaybackPreset, pickWebSpeechVoice, mapQueueStatusToPlaybackState };'
  )();

  // 5-3c: Extracted helper modules (playback-config / audio-output / media-session)
  assertEq(mod.clampPlaybackRate(9), 2.5, '3c: clampPlaybackRate caps at 2.5');
  assertEq(mod.clampPlaybackRate(0.1), 0.5, '3c: clampPlaybackRate floors at 0.5');
  assertEq(mod.clampPlaybackRate('abc'), 1.0, '3c: clampPlaybackRate defaults non-numeric to 1.0');
  const nullPreset = mod.resolvePlaybackPreset(null, 'x');
  assert(nullPreset.preset === null && nullPreset.provider === null, '3c: resolvePlaybackPreset is null-safe');
  const cfg3c = mod.createDefaultConfig();
  const resolved3c = mod.resolvePlaybackPreset(cfg3c, 'missing-preset');
  assertEq(resolved3c.preset?.id, cfg3c.defaultPresetId, '3c: resolvePlaybackPreset falls back to default preset');
  const voices3c = [
    { name: 'Albert', lang: 'en-US', default: true },
    { name: 'Samantha', lang: 'en-US' },
    { name: 'Custom', voiceURI: 'custom-uri', lang: 'fr-FR' },
  ];
  assertEq(mod.pickWebSpeechVoice(voices3c, '')?.name, 'Samantha', '3c: pickWebSpeechVoice prefers natural voice over novelty');
  assertEq(mod.pickWebSpeechVoice(voices3c, 'custom-uri')?.name, 'Custom', '3c: pickWebSpeechVoice honours preferred voiceURI');
  assertEq(mod.pickWebSpeechVoice([], 'x'), null, '3c: pickWebSpeechVoice returns null for empty list');
  assertEq(mod.mapQueueStatusToPlaybackState('loading'), 'paused', '3c: loading maps to paused playbackState');
  assertEq(mod.mapQueueStatusToPlaybackState('ended'), 'none', '3c: ended maps to none playbackState');

  // 5a: Fallback from Kokoro preset (voice="af_heart") must pick Samantha, NOT Albert or null
  const notices = [];
  const q1 = new mod.AudioQueue({ onNotice: (n) => notices.push(n) });
  const cfg1 = mod.createDefaultConfig();
  cfg1.settings.autoFallbackToWebSpeech = true;
  runtimeHandler = async () => ({ ok: false, error: 'Simulated failure' });

  await q1.start(
    'This is the first complete sentence for fallback testing. This is the second complete sentence for fallback testing.',
    {
      config: cfg1,
      presetId: 'preset-kokoro-browser',
    }
  );

  assertEq(q1.sentences.length, 2, 'Sentence mode splits into 2 chunks');
  assertEq(spoken.length, 1, 'Fallback invokes speechSynthesis.speak for chunk 0');
  assertEq(spoken[0].voice?.name, 'Samantha', 'Fallback avoids Albert/null and picks natural macOS voice Samantha');
  assertEq(cancelCount, 0, 'No unnecessary speechSynthesis.cancel() when idle');

  // Natural advance via onend must NOT call speechSynthesis.cancel()
  spoken[0].onend();
  if (typeof globalThis.__flushTimers === 'function') globalThis.__flushTimers();
  await Promise.resolve();
  assertEq(cancelCount, 0, 'Natural advance between Web Speech chunks never calls cancel()');
  assertEq(spoken.length, 2, 'Natural advance speaks second chunk');

  // Manual stop() DOES call cancel()
  q1.stop();
  assertEq(cancelCount, 1, 'Manual stop() calls speechSynthesis.cancel()');

  // 5b: autoFallbackToWebSpeech = false sets status=error and never touches speechSynthesis
  const spokenBefore = spoken.length;
  const q2 = new mod.AudioQueue({ onNotice: () => {} });
  const cfg2 = mod.createDefaultConfig();
  cfg2.settings.autoFallbackToWebSpeech = false;
  await q2.start('Do not fall back.', { config: cfg2, presetId: 'preset-kokoro-browser' });
  assertEq(q2.status, 'error', 'Error status when autoFallbackToWebSpeech is disabled');
  assertEq(spoken.length, spokenBefore, 'speechSynthesis is never invoked when fallback is disabled');

  // 5c: Kokoro browser defers prefetch until Chunk 0 synthesis finishes
  const synthLog = [];
  let resolveChunk0;
  runtimeHandler = (msg) => {
    synthLog.push(msg.payload.text);
    if (synthLog.length === 1) {
      return new Promise((r) => { resolveChunk0 = r; });
    }
    return Promise.resolve({ ok: true, audioBase64: btoa('audio'), mimeType: 'audio/wav' });
  };
  const q3 = new mod.AudioQueue({});
  q3.playAudioPayload = async () => {}; // Stub playback
  const cfg3 = mod.createDefaultConfig();
  const runP = q3.start('Chunk zero sentence. Chunk one sentence.', {
    config: cfg3,
    presetId: 'preset-kokoro-browser',
  });
  await Promise.resolve();
  assertEq(synthLog.length, 1, 'KOKORO_BROWSER defers prefetch while Chunk 0 is still synthesizing');
  resolveChunk0({ ok: true, audioBase64: btoa('audio0'), mimeType: 'audio/wav' });
  await runP;
  assertEq(synthLog.length, 2, 'KOKORO_BROWSER synthesizes Chunk 1 cleanly once Chunk 0 is ready');

  // 5d: Transient "Could not establish connection" retries once automatically
  let attempts = 0;
  runtimeHandler = async () => {
    attempts++;
    if (attempts === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
    return { ok: true, audioBase64: btoa('recovered'), mimeType: 'audio/wav' };
  };
  const q4 = new mod.AudioQueue({});
  q4.playAudioPayload = async () => {};
  await q4.start('Single retry test.', { config: cfg3, presetId: 'preset-kokoro-browser' });
  assertEq(attempts, 2, 'Transient MV3 disconnect retries once and succeeds');
  assertEq(q4.status, 'ended', 'Queue finishes cleanly after transient retry');

  // 5e: Live re-chunking preserves approximate reading position
  const q5 = new mod.AudioQueue({});
  q5.config = cfg3;
  q5.presetId = 'preset-kokoro-browser';
  q5.rawText = 'Sentence one. Sentence two. Sentence three.\n\nParagraph two starts here. More text follows.';
  q5.buildChunks(q5.rawText);
  q5.currentIndex = q5.sentences.length - 1;
  q5.chunkingModeOverride = mod.CHUNKING_MODES.PARAGRAPH;
  q5.rechunkPreservingPosition();
  assertEq(q5.sentences.length, 2, 'Re-chunking to paragraph mode yields 2 paragraphs');
  assertEq(q5.currentIndex, 1, 'Re-chunking preserves position in paragraph 2');

  // 5f: DR-007 instant Pause while status === 'loading' aborts playback start & resumes cleanly
  let resolveLoadingChunk;
  const cancelMsgs = [];
  runtimeHandler = (msg) => {
    if (msg.type === 'VOXBRIDGE_KOKORO_CANCEL') {
      cancelMsgs.push(msg.payload);
      return Promise.resolve({ ok: true });
    }
    if (!resolveLoadingChunk) {
      return new Promise((r) => { resolveLoadingChunk = r; });
    }
    return Promise.resolve({ ok: true, audioBase64: btoa('resumed'), mimeType: 'audio/wav', generatedSpeed: 1.0 });
  };
  let playedCount = 0;
  const q6 = new mod.AudioQueue({});
  q6.playAudioPayload = async () => { playedCount++; };
  const startLoadingP = q6.start(
    'This is the first slow chunk waiting for Kokoro synthesis. This is the second chunk ready for jumping.',
    {
      config: cfg3,
      presetId: 'preset-kokoro-browser',
    }
  );
  await Promise.resolve();
  assertEq(q6.sentences.length, 2, 'Test text splits into 2 chunks');
  assertEq(q6.status, 'loading', 'Queue enters loading state while synthesizing');
  q6.togglePlayPause();
  assertEq(q6.status, 'paused', 'DR-007: Clicking Play/Pause during loading immediately transitions to paused');
  assert(cancelMsgs.length >= 1, 'Pause during loading dispatches KOKORO_CANCEL');
  resolveLoadingChunk({ ok: true, audioBase64: btoa('late'), mimeType: 'audio/wav', generatedSpeed: 1.0 });
  await startLoadingP;
  assertEq(playedCount, 0, 'DR-007: Late-resolving synthesis does not start playback after Pause');
  assertEq(q6.status, 'paused', 'Queue stays paused after late synthesis resolves');

  // 5g: DR-008 silent paused jump updates index & highlight without synthesizing or flashing loading
  const seenStatuses = [];
  const seenHighlights = [];
  let synthCallsDuringPausedJump = 0;
  runtimeHandler = (msg) => {
    if (msg.type === 'VOXBRIDGE_SYNTHESIZE') synthCallsDuringPausedJump++;
    return Promise.resolve({ ok: true, audioBase64: btoa('ok'), mimeType: 'audio/wav', generatedSpeed: 1.0 });
  };
  q6.onStateChange = (st) => seenStatuses.push(st.status);
  q6.onSentenceChange = (idx, txt) => seenHighlights.push({ idx, txt });
  q6.jumpTo(1);
  assertEq(q6.currentIndex, 1, 'DR-008: Paused jump updates currentIndex');
  assertEq(q6.status, 'paused', 'DR-008: Paused jump keeps status paused');
  assertEq(synthCallsDuringPausedJump, 0, 'DR-008: Paused jump triggers zero synthesis calls');
  assert(!seenStatuses.includes('loading'), 'DR-008: Paused jump never flashes Synthesizing/loading');
  assertEq(seenHighlights[seenHighlights.length - 1]?.idx, 1, 'DR-008: Paused jump updates page highlight');

  // Resuming after a paused jump synthesizes and plays the jumped-to chunk cleanly
  let markResumedPlayed;
  const resumedPlayed = new Promise((r) => { markResumedPlayed = r; });
  q6.playAudioPayload = async () => { playedCount++; markResumedPlayed(); };
  q6.resume();
  await resumedPlayed;
  assertEq(synthCallsDuringPausedJump, 1, 'Resuming after paused jump synthesizes target chunk');
  assertEq(playedCount, 1, 'Resuming after paused jump plays target chunk');

  // 5h: DR-009 rapid Next/Prev skipping debounces into 1 final synthesis call
  const skipSynthTexts = [];
  runtimeHandler = (msg) => {
    if (msg.type === 'VOXBRIDGE_SYNTHESIZE') {
      skipSynthTexts.push(msg.payload.text);
      return Promise.resolve({ ok: true, audioBase64: btoa('ok'), mimeType: 'audio/wav', generatedSpeed: 1.0 });
    }
    return Promise.resolve({ ok: true });
  };
  const q7 = new mod.AudioQueue({});
  q7.playAudioPayload = async () => new Promise(() => {}); // Hold in playing state
  const q7Cfg = mod.createDefaultConfig();
  q7Cfg.presets.find((p) => p.id === 'preset-kokoro-browser').prefetchCount = 0;
  q7.start('One sentence here. Two sentence here. Three sentence here. Four sentence here. Five sentence here.', {
    config: q7Cfg,
    presetId: 'preset-kokoro-browser',
  });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  const beforeSkips = skipSynthTexts.length;
  q7.next();
  q7.next();
  q7.next();
  q7.next();
  assertEq(q7.currentIndex, 4, 'Rapid next() updates currentIndex immediately to chunk 4');
  assertEq(skipSynthTexts.length, beforeSkips, 'Debounced rapid skips do not spam background synthesis immediately');
  globalThis.__flushTimers();
  await Promise.resolve();
  await Promise.resolve();
  assertEq(skipSynthTexts.length, beforeSkips + 1, 'Debounced rapid skips dispatch only 1 synthesis for the final target chunk');
  assert(skipSynthTexts[skipSynthTexts.length - 1].includes('Five sentence here.'), 'Final synthesized chunk matches rapid-skip target');

  // 5i: DR-007 2x Kokoro playback applies remaining speed via pitch-preserved playbackRate (2.0 / 1.25 = 1.6)
  const capturedRates = [];
  runtimeHandler = (msg) => {
    if (msg.type === 'VOXBRIDGE_SYNTHESIZE') {
      return Promise.resolve({ ok: true, audioBase64: btoa('wav'), mimeType: 'audio/wav', generatedSpeed: 1.25 });
    }
    return Promise.resolve({ ok: true });
  };
  const q8 = new mod.AudioQueue({});
  q8.playAudioPayload = async (_b64, _mime, _sid, rate) => { capturedRates.push(rate); };
  const cfg2x = mod.createDefaultConfig();
  cfg2x.presets.find((p) => p.id === 'preset-kokoro-browser').speed = 2.0;
  cfg2x.presets.find((p) => p.id === 'preset-kokoro-browser').prefetchCount = 0;
  await q8.start('DevEx and Pandemic at double speed.', {
    config: cfg2x,
    presetId: 'preset-kokoro-browser',
  });
  assertEq(capturedRates.length, 1, '2x Kokoro chunk played cleanly');
  assert(Math.abs(capturedRates[0] - 1.6) < 0.001, 'DR-007: 2x Kokoro applies 1.6x playbackRate on top of 1.25x clamped model audio (net 2.0x)');

  // 5j: DR-010 / US-11 dedicated HUD Stop button resets playback to idle without losing chunks, and Play restarts from chunk 0
  let stopCancelCalls = 0;
  let stopHighlightIdx = 99;
  const stopSynthLog = [];
  runtimeHandler = (msg) => {
    if (msg.type === 'VOXBRIDGE_KOKORO_CANCEL') {
      stopCancelCalls++;
      return Promise.resolve({ ok: true });
    }
    if (msg.type === 'VOXBRIDGE_SYNTHESIZE') {
      stopSynthLog.push(msg.payload.text);
      return Promise.resolve({ ok: true, audioBase64: btoa('ok'), mimeType: 'audio/wav', generatedSpeed: 1.0 });
    }
    return Promise.resolve({ ok: true });
  };
  let releaseQ9Play;
  let markQ9Playing;
  const q9Playing = new Promise((r) => { markQ9Playing = r; });
  const q9 = new mod.AudioQueue({
    onSentenceChange: (idx) => { stopHighlightIdx = idx; },
  });
  q9.playAudioPayload = async () => new Promise((r) => { releaseQ9Play = r; markQ9Playing(); });
  const cfgStop = mod.createDefaultConfig();
  cfgStop.presets.find((p) => p.id === 'preset-kokoro-browser').prefetchCount = 0;
  q9.start('First complete sentence in this queue. Second complete sentence in this queue.', {
    config: cfgStop,
    presetId: 'preset-kokoro-browser',
  });
  await q9Playing;
  q9.currentIndex = 1;
  q9.stop();
  assertEq(q9.status, 'idle', 'US-11 HUD Stop: transitions queue to idle');
  assertEq(q9.currentIndex, 0, 'US-11 HUD Stop: resets currentIndex to 0');
  assertEq(stopHighlightIdx, -1, 'US-11 HUD Stop: clears active sentence highlight');
  assert(stopCancelCalls >= 1, 'US-11 HUD Stop: sends KOKORO_CANCEL');
  assertEq(q9.sentences.length, 2, 'US-11 HUD Stop: preserves sentences so HUD remains reusable');

  // Clicking Play after HUD Stop restarts from chunk 0
  let markQ9Replayed;
  const q9Replayed = new Promise((r) => { markQ9Replayed = r; });
  q9.playAudioPayload = async () => { markQ9Replayed(); };
  q9.togglePlayPause();
  await q9Replayed;
  assert(stopSynthLog[stopSynthLog.length - 1].includes('First complete sentence'), 'US-11 HUD Stop: Play replays cleanly from chunk 0');

  // 5k: DR-010 / US-11 SPA route change invalidates stale chunks & SpaRouteWatcher fires on URL transition
  let currentHref = 'https://www.youtube.com/shorts/98Wsu2sO2pw';
  const listeners = new Map();
  globalThis.window.addEventListener = (ev, fn) => {
    if (!listeners.has(ev)) listeners.set(ev, []);
    listeners.get(ev).push(fn);
  };
  globalThis.window.removeEventListener = (ev, fn) => {
    if (!listeners.has(ev)) return;
    listeners.set(ev, listeners.get(ev).filter((x) => x !== fn));
  };
  globalThis.document = { addEventListener: () => {}, removeEventListener: () => {} };

  const routeEvents = [];
  const watcher = new mod.SpaRouteWatcher({
    getHref: () => currentHref,
    pollMs: 0,
    onRouteChange: (next, prev) => {
      routeEvents.push({ next, prev });
      q9.invalidateForRouteChange();
    },
  });
  watcher.start();
  // Same URL triggers nothing
  for (const fn of listeners.get('yt-navigate-finish') || []) fn();
  assertEq(routeEvents.length, 0, 'US-11 SPA watcher: ignores yt-navigate-finish when URL has not changed');

  // Navigate to Short #2
  currentHref = 'https://www.youtube.com/shorts/ZIA99_OCF7M';
  for (const fn of listeners.get('yt-navigate-finish') || []) fn();
  assertEq(routeEvents.length, 1, 'US-11 SPA watcher: detects YouTube Short navigation via yt-navigate-finish');
  assertEq(routeEvents[0].prev, 'https://www.youtube.com/shorts/98Wsu2sO2pw', 'US-11 SPA watcher: reports previous URL');
  assertEq(q9.status, 'stale', 'US-11 SPA invalidation: transitions queue to stale status');
  assertEq(q9.sentences.length, 0, 'US-11 SPA invalidation: clears stale chunks from previous Short');
  assertEq(q9.rawText, '', 'US-11 SPA invalidation: clears stale rawText');

  // After stop(), further route changes do not fire
  watcher.stop();
  currentHref = 'https://www.youtube.com/shorts/thirdShort';
  watcher.check();
  assertEq(routeEvents.length, 1, 'US-11 SPA watcher: stops firing after stop()');

  // 5l: H2 stale prefetch resolving during an earlier session must never poison/stall a subsequent jumpTo
  let resolvePrefetchedChunk1;
  runtimeHandler = (msg) => {
    if (msg.type === 'VOXBRIDGE_KOKORO_CANCEL') return Promise.resolve({ ok: true });
    if (msg.type === 'VOXBRIDGE_SYNTHESIZE') {
      if (msg.payload.text.includes('Second HTTP sentence')) {
        if (!resolvePrefetchedChunk1) {
          return new Promise((r) => { resolvePrefetchedChunk1 = r; });
        }
        return Promise.resolve({ ok: true, audioBase64: btoa('chunk1-fresh'), mimeType: 'audio/mpeg', generatedSpeed: 1.0 });
      }
      return Promise.resolve({ ok: true, audioBase64: btoa('other'), mimeType: 'audio/mpeg', generatedSpeed: 1.0 });
    }
    return Promise.resolve({ ok: true });
  };
  const q10Played = [];
  const q10HoldResolvers = [];
  let markChunk0Playing;
  const chunk0Playing = new Promise((r) => { markChunk0Playing = r; });
  let markChunk1Playing;
  const chunk1Playing = new Promise((r) => { markChunk1Playing = r; });
  const q10 = new mod.AudioQueue({});
  q10.playAudioPayload = async (b64) => {
    const decoded = atob(b64);
    q10Played.push(decoded);
    if (q10Played.length === 1) markChunk0Playing();
    if (decoded.startsWith('chunk1-')) markChunk1Playing();
    return new Promise((r) => { q10HoldResolvers.push(r); });
  };
  const cfgHttp = mod.createDefaultConfig();
  cfgHttp.settings.prefetchCount = 1;
  cfgHttp.presets.find((p) => p.id === 'preset-kokoro-local').chunkingMode = mod.CHUNKING_MODES.SENTENCE;
  q10.start(
    'First HTTP sentence here. Second HTTP sentence here. Third HTTP sentence here.',
    { config: cfgHttp, presetId: 'preset-kokoro-local' }
  );
  await chunk0Playing;
  assert(typeof resolvePrefetchedChunk1 === 'function', 'H2: HTTP provider prefetches chunk 1 while chunk 0 plays');

  // Jump to chunk 2 (bumping sessionId while chunk 1 prefetch is still in flight), then let old prefetch resolve
  q10.jumpTo(2);
  resolvePrefetchedChunk1({ ok: true, audioBase64: btoa('chunk1-prefetched'), mimeType: 'audio/mpeg', generatedSpeed: 1.0 });
  await Promise.resolve();
  await Promise.resolve();

  // Now jump back to chunk 1: it must play cleanly (either fresh or valid cached audio) and NOT stall in 'loading'
  q10.jumpTo(1);
  await chunk1Playing;
  assert(
    q10Played.includes('chunk1-fresh') || q10Played.includes('chunk1-prefetched'),
    'H2: jumping to a previously prefetched chunk plays audio instead of stalling on {cancelled:true}'
  );
  assertEq(q10.status, 'playing', 'H2: queue transitions cleanly to playing after jumpTo');
  q10.stop(false);
  for (const r of q10HoldResolvers) r();

  print('  PASS: AudioQueue fallback, pause-during-loading, paused jump, skip debounce, H2 prefetch cache, 2x rate, HUD Stop & SPA route guard verified');
}

// ============================================================================
// Suite 6: Whole-Page DOM Extraction & Highlighting
// ============================================================================
print('\n=== Suite 6: Whole-Page DOM Extraction & Highlighting ===');
{
  function createMockDOM(urlStr = 'https://example.com/article') {
    const urlMatch = urlStr.match(/^https?:\/\/([^/]+)(\/[^?]*)?/i);
    const hostname = urlMatch ? urlMatch[1] : 'example.com';
    const pathname = urlMatch && urlMatch[2] ? urlMatch[2] : '/';

    class MockNode {
      constructor(nodeType) {
        this.nodeType = nodeType;
        this.childNodes = [];
        this.parentNode = null;
        this.parentElement = null;
        this.assignedSlot = null;
      }
    }
    class MockText extends MockNode {
      constructor(value) { super(3); this.nodeValue = value; }
      get textContent() { return this.nodeValue; }
    }
    class MockShadowRoot extends MockNode {
      constructor(host) { super(11); this.host = host; }
      appendChild(child) { child.parentNode = this; child.parentElement = null; this.childNodes.push(child); return child; }
      getElementById(id) { return findById(this, id); }
      querySelectorAll(sel) { return matchSelectorAll(this, sel); }
      querySelector(sel) { return matchSelectorAll(this, sel)[0] || null; }
    }
    class MockElement extends MockNode {
      constructor(tagName, attrs = {}, style = {}, rect = null) {
        super(1);
        this.tagName = tagName.toUpperCase();
        this.attrs = {};
        for (const [k, v] of Object.entries(attrs)) this.attrs[k.toLowerCase()] = String(v);
        this.id = this.attrs.id || '';
        this.className = this.attrs.class || '';
        this.hidden = 'hidden' in this.attrs && this.attrs.hidden !== 'false';
        this._style = {
          display: getDefaultDisplay(this.tagName),
          visibility: 'visible',
          opacity: '1',
          fontFamily: 'Arial, sans-serif',
          clip: 'auto',
          clipPath: 'none',
          overflow: 'visible',
          overflowX: 'visible',
          overflowY: 'visible',
          ...style,
        };
        this._rect = rect || { width: 600, height: 40, top: 100, bottom: 140 };
        this.shadowRoot = null;
        this._assignedNodes = null;
      }
      getAttribute(name) { const k = name.toLowerCase(); return k in this.attrs ? this.attrs[k] : null; }
      appendChild(child) { child.parentNode = this; child.parentElement = this; this.childNodes.push(child); return child; }
      attachShadow() { this.shadowRoot = new MockShadowRoot(this); return this.shadowRoot; }
      assignedNodes() { return this._assignedNodes || []; }
      getBoundingClientRect() { return this._rect; }
      contains(other) { let cur = other; while (cur) { if (cur === this) return true; cur = cur.parentNode; } return false; }
      matches(selector) { return matchesSingleOrList(this, selector); }
      querySelectorAll(sel) { return matchSelectorAll(this, sel); }
      querySelector(sel) { return matchSelectorAll(this, sel)[0] || null; }
      get textContent() { let out = ''; for (const c of this.childNodes) out += c.textContent; return out; }
      set textContent(v) { this.childNodes = []; if (v) this.appendChild(new MockText(String(v))); }
      get innerText() { return this.textContent; }
      scrollIntoView() {}
    }
    function getDefaultDisplay(tag) {
      const inline = new Set(['SPAN', 'A', 'B', 'STRONG', 'I', 'EM', 'CODE', 'SMALL', 'SUP', 'SUB', 'SLOT']);
      if (inline.has(tag)) return 'inline';
      if (tag === 'LI') return 'list-item';
      if (tag === 'TD' || tag === 'TH') return 'table-cell';
      if (tag === 'TR') return 'table-row';
      if (tag === 'TABLE') return 'table';
      return 'block';
    }
    function matchesSimple(el, part) {
      part = part.trim();
      if (!part) return false;
      if (part === '*') return true;
      let rem = part;
      const tagM = rem.match(/^([a-zA-Z0-9_-]+)/);
      if (tagM) { if (el.tagName !== tagM[1].toUpperCase()) return false; rem = rem.slice(tagM[0].length); }
      while (rem.length > 0) {
        let m;
        if ((m = rem.match(/^#([a-zA-Z0-9_-]+)/))) { if (el.id !== m[1]) return false; rem = rem.slice(m[0].length); }
        else if ((m = rem.match(/^\.([a-zA-Z0-9_-]+)/))) { if (!(el.className || '').split(/\s+/).includes(m[1])) return false; rem = rem.slice(m[0].length); }
        else if ((m = rem.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/))) {
          const val = el.getAttribute(m[1]);
          if (m[2] !== undefined) { if (val !== m[2]) return false; }
          else if (val === null) return false;
          rem = rem.slice(m[0].length);
        } else return false;
      }
      return true;
    }
    function matchesSingleOrList(el, sel) { return sel.split(',').some((s) => matchesSimple(el, s)); }
    class MockNodeList {
      constructor(items) {
        this.length = items.length;
        for (let i = 0; i < items.length; i++) this[i] = items[i];
      }
      item(i) { return this[i] || null; }
      forEach(fn, thisArg) { for (let i = 0; i < this.length; i++) fn.call(thisArg, this[i], i, this); }
      [Symbol.iterator]() {
        let i = 0;
        const self = this;
        return { next() { return i < self.length ? { value: self[i++], done: false } : { value: undefined, done: true }; } };
      }
    }
    function matchSelectorAll(root, sel) {
      const out = [];
      const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 1) { if (matchesSingleOrList(c, sel)) out.push(c); walk(c); } } };
      walk(root);
      return new MockNodeList(out);
    }
    function findById(root, id) {
      for (const c of root.childNodes) { if (c.nodeType === 1) { if (c.id === id) return c; const f = findById(c, id); if (f) return f; } }
      return null;
    }

    const docEl = new MockElement('html');
    const head = new MockElement('head');
    const body = new MockElement('body');
    docEl.appendChild(head);
    docEl.appendChild(body);
    const highlightsMap = new Map();

    globalThis.window = { location: { hostname, pathname, href: urlStr }, getComputedStyle: (el) => el._style || {}, innerHeight: 900 };
    globalThis.document = {
      documentElement: docEl, head, body, title: 'Test Page',
      getElementById: (id) => findById(docEl, id),
      querySelectorAll: (sel) => matchSelectorAll(docEl, sel),
      querySelector: (sel) => matchSelectorAll(docEl, sel)[0] || null,
      createElement: (tag) => new MockElement(tag),
      createRange: () => ({
        setStart(n, o) { this.startContainer = n; this.startOffset = o; },
        setEnd(n, o) { this.endContainer = n; this.endOffset = o; },
        getBoundingClientRect: () => ({ width: 100, height: 20, top: 200, bottom: 220 }),
      }),
    };
    globalThis.CSS = { highlights: highlightsMap };
    globalThis.Highlight = function Highlight(range) { this.range = range; };

    function h(tag, attrs = {}, children = [], style = {}, rect = null) {
      const el = new MockElement(tag, attrs, style, rect);
      for (const child of children) {
        if (typeof child === 'string') el.appendChild(new MockText(child));
        else if (child) el.appendChild(child);
      }
      return el;
    }
    return { h, body, highlightsMap };
  }

  const domMod = new Function(
    stripEsm('src/shared/constants.js') + '\n' +
    stripEsm('src/content/site-rules.js') + '\n' +
    stripEsm('src/content/readability.js') + '\n' +
    stripEsm('src/content/highlighter.js') + '\n' +
    'return { SITE_RULES, matchSiteRules, findSiteRuleById, extractReadablePageText, extractReadableFromRoot, resolveSectionFromTarget, detectPageSections, PageHighlighter };'
  )();

  // 6a: Google Search SERP with AI Overview inside #rcnt/#center_col above #search[role="main"]
  {
    const { h, body } = createMockDOM('https://www.google.com/search?q=photosynthesis');
    body.appendChild(h('div', { id: 'top_nav', role: 'navigation' }, [h('a', {}, ['AI Mode']), h('a', {}, ['Images'])]));
    body.appendChild(h('div', { id: 'rcnt' }, [
      h('div', { id: 'center_col' }, [
        h('div', { id: 'm-x-content', 'data-subtree': 'aimfl', class: 'mToc3b cNav2d' }, [
          h('script', {}, ['window.google_pmc = "' + 'x'.repeat(20000) + '";']),
          h('div', { role: 'heading', 'aria-level': '2' }, ['AI Overview']),
          h('span', { class: 'google-symbols', 'aria-hidden': 'true' }, ['sparkle_icon'], { fontFamily: 'Google Symbols' }, { width: 18, height: 18 }),
          h('div', { class: 'Y3BBE' }, [
            h('span', {}, ['Photosynthesis']),
            h('span', {}, [' converts sunlight into chemical energy in green plants.']),
            h('button', {}, ['link']),
          ]),
          h('div', { role: 'button' }, ['Show more']),
        ]),
        h('div', { id: 'search', role: 'main' }, [
          h('h1', { class: 'sr-only' }, ['Search Results'], { clip: 'rect(0px, 0px, 0px, 0px)', overflow: 'hidden' }, { width: 1, height: 1 }),
          h('div', { id: 'rso' }, [h('a', {}, [h('h3', {}, ['Photosynthesis - Wikipedia'])])]),
        ]),
      ]),
    ]));
    body.appendChild(h('div', { id: 'footcnt' }, [h('footer', {}, ['Send feedback'])]));

    const { text, root } = domMod.extractReadablePageText();
    assertEq(root.id, 'rcnt', 'Google SERP picks #rcnt');
    assert(text.includes('AI Overview'), 'Captures AI Overview heading');
    assert(text.includes('Photosynthesis converts sunlight into chemical energy in green plants.'), 'Captures div/span AI Overview prose');
    assert(!text.includes('sparkle_icon') && !text.includes('Show more') && !text.includes('Search Results'), 'Strips icons, buttons, and sr-only labels');
    assert(!text.includes('AI Mode') && !text.includes('Send feedback'), 'Strips Google top nav and footer');
    assert(text.indexOf('AI Overview') < text.indexOf('Photosynthesis - Wikipedia'), 'AI Overview precedes organic results');
  }

  // 6b: Full-width sibling AI Overview above #center_col / #search[role="main"]
  {
    const { h, body } = createMockDOM('https://www.google.com.au/search?q=quantum');
    const aiBlock = h('div', { class: 'M8OgIe' }, [
      h('div', { role: 'heading', 'aria-level': '2' }, ['AI Overview']),
      h('div', {}, [h('span', {}, ['Quantum computing harnesses superposition and entanglement to solve complex problems rapidly.'])]),
    ]);
    const centerCol = h('div', { id: 'center_col' }, [
      h('div', { id: 'search', role: 'main' }, [h('a', {}, [h('h3', {}, ['IBM Quantum'])])]),
    ]);
    body.appendChild(h('div', { id: 'main' }, [aiBlock, centerCol]));
    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Quantum computing harnesses superposition'), 'Captures sibling full-width AI Overview via semantic heading');
  }

  // 6c: Google AI Mode (udm=50) + table formatting + hidden stale ancestor
  {
    const { h, body } = createMockDOM('https://www.google.com/search?q=rust+vs+go&udm=50');
    body.appendChild(h('div', {}, [h('div', { 'data-subtree': 'aimfl' }, [h('div', {}, ['Hidden stale AI response that must never be read aloud.'])])], { display: 'none' }));
    body.appendChild(h('main', {}, [
      h('div', { 'data-subtree': 'aimc' }, [
        h('div', {}, [h('span', {}, ['Rust uses ownership and borrowing for memory safety without garbage collection.'])]),
        h('table', {}, [h('tr', {}, [h('td', {}, ['Rust']), h('td', {}, ['Ownership'])])]),
      ]),
    ]));
    const { text } = domMod.extractReadablePageText();
    assert(!text.includes('Hidden stale AI response'), 'Skips stale AI container under display:none ancestor');
    assert(text.includes('Rust uses ownership') && text.includes('Rust — Ownership'), 'Extracts AI Mode prose and formats table rows');
  }

  // 6d: Visible large aria-hidden wrapper vs collapsed/icon aria-hidden
  {
    const { h, body } = createMockDOM('https://www.google.com/search?q=test');
    body.appendChild(h('div', { id: 'rcnt' }, [
      h('div', { 'data-subtree': 'aimfl', 'aria-hidden': 'true' }, [
        h('div', {}, ['Visibly rendered AI Overview text temporarily wrapped in aria-hidden while a menu is open.']),
        h('span', { 'aria-hidden': 'true' }, ['›'], {}, { width: 10, height: 14 }),
        h('div', { 'aria-hidden': 'true' }, ['Zero-height collapsed text must stay hidden completely.'], { overflow: 'hidden' }, { width: 600, height: 0 }),
      ], {}, { width: 650, height: 220 }),
    ]));
    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Visibly rendered AI Overview text'), 'Preserves visible prose inside large aria-hidden container');
    assert(!text.includes('Zero-height collapsed text') && !text.includes('›'), 'Skips collapsed and decorative aria-hidden nodes');
  }

  // 6e: Shadow DOM + <slot> + ignoring #voxbridge-player-host
  {
    const { h, body } = createMockDOM('https://example.com/wc');
    const host = h('ai-card', {}, []);
    const slotted = h('div', {}, ['Slotted light-DOM paragraph with plenty of readable content for extraction.']);
    host.appendChild(slotted);
    const sr = host.attachShadow();
    sr.appendChild(h('div', {}, ['Shadow DOM intro paragraph rendered directly inside an open shadow root.']));
    const slot = h('slot', {}, []);
    slot._assignedNodes = [slotted];
    slotted.assignedSlot = slot;
    sr.appendChild(slot);

    const playerHost = h('div', { id: 'voxbridge-player-host' }, []);
    playerHost.attachShadow().appendChild(h('div', {}, ['VoxBridge TTS Playing 1 / 5']));
    body.appendChild(h('main', {}, [host]));
    body.appendChild(playerHost);

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Shadow DOM intro') && text.includes('Slotted light-DOM paragraph'), 'Extracts Shadow DOM and slotted children');
    assert(!text.includes('VoxBridge TTS'), 'Never reads #voxbridge-player-host');
  }

  // 6f: Standard news <article> + no false-positive noise match + PageHighlighter split-span
  {
    const { h, body, highlightsMap } = createMockDOM('https://news.example.com/story');
    body.appendChild(h('header', {}, [h('h1', {}, ['Battery Breakthrough'])]));
    const article = h('article', {}, [
      h('p', {}, [
        h('span', {}, ['Solid-state']),
        h('span', {}, [' cells double ']),
        h('b', {}, ['range']),
        h('span', {}, ['.']),
        h('button', {}, ['Cite']),
        h('span', {}, ['Production starts next year.']),
      ]),
      h('div', { class: 'share-bar' }, ['Share on X']),
      h('div', { class: 'stock-protocol-note' }, ['Analysts expect the new protocol to lift stock valuations across the sector.']),
    ]);
    body.appendChild(h('main', {}, [article, h('aside', {}, [h('p', {}, ['Sidebar newsletter'])])]));

    const { text, root } = domMod.extractReadablePageText();
    assertEq(root.tagName, 'ARTICLE', 'Standard article picks <article>');
    assert(text.startsWith('Battery Breakthrough'), 'Prepends visible external <h1>');
    assert(text.includes('lift stock valuations') && !text.includes('Share on X') && !text.includes('Sidebar newsletter'), 'Token-bounded noise filter preserves stock/protocol while stripping share-bar & aside');

    const hl = new domMod.PageHighlighter();
    hl.indexRoot(article);
    assert(hl.fullText.includes('Solid-state cells double range.'), 'Highlighter joins split spans without bogus space before period');
    assert(!hl.fullText.includes('Cite'), 'Highlighter skips button text');
    hl.highlightSentence('Solid-state cells double range.', true);
    assert(highlightsMap.has('voxbridge-spoken'), 'Highlighter creates CSS Custom Highlight');
  }

  // ==========================================================================
  // US-09 Site-Family Compatibility Matrix (5 Families, 16 Real-World Fixtures)
  // ==========================================================================
  print('\n=== Suite 6b: US-09 Site-Family Compatibility Matrix (16 Sites) ===');

  // --- Family 1: Search Engines & AI Answers ---

  // 1a. Google Search AI Overview with embedded YouTube card, right-hand citation Markdown table & #rhs (DR-007)
  {
    const { h, body } = createMockDOM('https://www.google.com/search?q=history+of+roblox');
    body.appendChild(h('div', { id: 'top_nav', role: 'navigation' }, [h('a', {}, ['AI Mode']), h('a', {}, ['Images'])]));
    body.appendChild(h('div', { id: 'rcnt' }, [
      h('div', { id: 'center_col' }, [
        h('div', { id: 'tads', 'data-text-ad': '1' }, [h('a', {}, ['Sponsored Roblox Promo'])]),
        h('div', { id: 'm-x-content', 'data-subtree': 'aimfl' }, [
          h('div', { 'data-subtree': 'aimc' }, [
            h('div', { role: 'heading', 'aria-level': '2' }, ['AI Overview']),
            h('div', { class: 'Y3BBE' }, [h('span', {}, ['Roblox began as a physics-inspired block-building project by David Baszucki and Erik Cassel in the mid-2000s, officially launching on September 1, 2006.'])]),
            h('video-voyager', { 'data-vid': 'abc123XYZ', 'data-surl': 'https://www.youtube.com/watch?v=abc123XYZ' }, [
              h('a', { href: 'https://www.youtube.com/watch?v=abc123XYZ' }, [
                h('div', {}, ['The Entire History of Roblox in 12 Minutes']),
                h('div', {}, ['76.9K views · 4 months ago']),
                h('div', {}, ['YouTube · Neklo']),
              ]),
            ]),
            h('div', { class: 'Y3BBE' }, [h('span', {}, ['By 2020 the platform expanded globally and went public via direct listing in 2021.'])]),
            h('div', { 'data-crb': '1' }, [h('button', {}, ['Show more']), h('span', {}, ['AI responses may include mistakes.'])]),
          ]),
          h('div', { role: 'complementary', 'aria-label': 'Sources', 'data-subtree': 'aimhl' }, [
            h('ul', { role: 'list' }, [
              h('li', {}, [
                h('a', { href: 'https://en.wikipedia.org/wiki/Roblox' }, [
                  h('div', {}, ['Wikipedia']),
                  h('div', {}, ['Roblox - Wikipedia']),
                  h('div', {}, ['#### Roblox | | Roblox | | --- | --- | | Logo used since 2022 | | Developer | Roblox Corporation | |']),
                ]),
              ]),
            ]),
          ]),
        ]),
        h('div', { id: 'search', role: 'main' }, [
          h('div', { id: 'rso' }, [
            h('div', { class: 'g' }, [
              h('a', { href: 'https://en.wikipedia.org/wiki/Roblox' }, [h('h3', {}, ['Roblox - Wikipedia'])]),
              h('div', {}, ['Roblox is an online game platform and game creation system developed by Roblox Corporation.']),
            ]),
          ]),
        ]),
        h('div', { id: 'botstuff' }, [h('div', {}, ['People also search for']), h('div', {}, ['Minecraft'])]),
      ]),
      h('div', { id: 'rhs', role: 'complementary' }, [
        h('div', {}, ['Video game platform · Initial release date: September 1, 2006']),
      ]),
    ]));
    body.appendChild(h('div', { id: 'footcnt' }, [h('footer', {}, ['Send feedback'])]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Roblox began as a physics-inspired') && text.includes('went public via direct listing in 2021'), 'Google DR-007: keeps full AI Overview prose');
    assert(!text.includes('Entire History of Roblox in 12 Minutes') && !text.includes('76.9K views') && !text.includes('YouTube · Neklo'), 'Google DR-007: strips embedded YouTube card');
    assert(!text.includes('#### Roblox') && !text.includes('| --- |') && !text.includes('Logo used since 2022'), 'Google DR-007: strips right-hand citation Markdown table');
    assert(!text.includes('Sponsored Roblox Promo') && !text.includes('People also search for') && !text.includes('Initial release date'), 'Google DR-007: strips ads, #botstuff, and #rhs sidebar');
  }

  // 1a-ii. Google AI Overview DR-008 regressions: inline [role="button"] entity links + live plain-div YouTube card
  {
    const { h, body, highlightsMap } = createMockDOM('https://www.google.com/search?q=history+of+roblox');
    const aiContent = h('div', { 'data-subtree': 'aimc' }, [
      h('div', { role: 'heading', 'aria-level': '2' }, ['AI Overview']),
      h('div', { class: 'Y3BBE' }, [
        'Physics roots: Co-founders ',
        h('span', { role: 'button', tabindex: '0' }, ['David Baszucki']),
        ' and ',
        h('a', { role: 'button', tabindex: '0' }, ['Erik Cassel']),
        ' previously worked on educational physics software at Knowledge Revolution.',
        h('span', { role: 'button', 'aria-label': 'View related links' }, []),
        h('span', { role: 'button', 'aria-haspopup': 'menu' }, ['Options']),
        h('span', { role: 'button' }, ['1']),
      ]),
      // Live Firefox inline YouTube card (plain <div>, NOT <video-voyager>)
      h('div', { class: 'yt-live-card' }, [
        h('a', { href: 'https://www.youtube.com/watch?v=roblox123' }, [
          h('div', {}, ['The ENTIRE History of Roblox in 12 Minutes']),
        ]),
        h('div', {}, ['6.8K views · 4 months ago']),
        h('div', {}, ['YouTube · Neklo']),
      ]),
      // Also test a JS-driven YouTube card without an <a href>
      h('div', { class: 'yt-jsaction-card' }, [
        h('div', {}, ['Roblox Documentary Mini']),
        h('div', {}, ['12.4K views · 2 months ago']),
        h('div', {}, ['YouTube · GameHistory']),
      ]),
      h('div', { class: 'Y3BBE' }, [
        h('span', {}, ['The mural ']),
        h('mark', {}, ['(removed in 2018)—\u200B']),
        h('span', {}, [' sparked decades of internet theories and marketing campaigns.']),
      ]),
      h('div', { role: 'button' }, ['Show more']),
      h('span', { role: 'button' }, ['Show more']),
    ]);
    body.appendChild(h('div', { id: 'rcnt' }, [
      h('div', { id: 'center_col' }, [
        h('div', { id: 'm-x-content', 'data-subtree': 'aimfl' }, [aiContent]),
      ]),
    ]));

    const { text, root } = domMod.extractReadablePageText();
    assert(text.includes('Co-founders David Baszucki and Erik Cassel previously worked'), 'DR-008 CRITICAL: preserves inline [role="button"] entity names inside Google AI Overview prose');
    assert(!text.includes('Options') && !text.includes('Show more'), 'DR-008: still excludes block/menu/UI [role="button"] controls');
    assert(!text.includes('ENTIRE History of Roblox') && !text.includes('6.8K views') && !text.includes('YouTube · Neklo'), 'DR-008: excludes live plain-div YouTube card with watch link');
    assert(!text.includes('Roblox Documentary Mini') && !text.includes('12.4K views') && !text.includes('YouTube · GameHistory'), 'DR-008: excludes live JS-driven YouTube card with views·ago + YouTube metadata');

    // DR-006 / DR-008 highlighting across inline [role="button"] entities, zero-width spaces & em-dashes
    const hl = new domMod.PageHighlighter();
    hl.indexRoot(root);
    hl.highlightSentence('Physics roots: Co-founders David Baszucki and Erik Cassel previously worked on educational physics software at Knowledge Revolution.', true);
    assert(highlightsMap.has('voxbridge-spoken'), 'DR-008: highlights prose containing inline [role="button"] entity links');

    hl.highlightSentence('The mural (removed in 2018)— sparked decades of internet theories and marketing campaigns.', true);
    const emRange = highlightsMap.get('voxbridge-spoken')?.range;
    assert(Boolean(emRange), 'DR-006: highlights styled <mark> + em-dash + zero-width space sentence');
    assert(emRange && emRange.endContainer.nodeValue.includes('marketing campaigns.'), 'DR-006: highlight extends all the way through trailing words past em-dash');

    // Stale highlight clearing on non-matching chunk
    hl.highlightSentence('Completely unmatched chunk text that should clear highlight.', true);
    assert(!highlightsMap.has('voxbridge-spoken'), 'DR-008: clears stale highlight immediately when chunk cannot match');
  }

  // 1b. Bing Search + Copilot Answer
  {
    const { h, body } = createMockDOM('https://www.bing.com/search?q=history+of+roblox');
    body.appendChild(h('header', { id: 'b_header' }, [h('nav', { class: 'b_magellan' }, [h('a', {}, ['All']), h('a', {}, ['Copilot'])])]));
    body.appendChild(h('div', { id: 'b_content' }, [
      h('main', { 'aria-label': 'Search Results' }, [
        h('ol', { id: 'b_results' }, [
          h('li', { class: 'b_ad b_adTop' }, [h('h2', {}, [h('a', {}, ['Ad · Play Online Games Free'])]), h('p', {}, ['Sponsored ad copy that must be skipped.'])]),
          h('li', { class: 'b_ans b_top b_copilot' }, [
            h('div', { class: 'b_wpt_bg' }, [
              h('h2', {}, ['Copilot Answer']),
              h('p', {}, ['Roblox was founded by David Baszucki and Erik Cassel in 2004 under the name DynaBlocks before launching as Roblox in 2006.']),
            ]),
            h('div', { class: 'gs_cit', role: 'complementary' }, [h('a', { href: 'https://en.wikipedia.org/wiki/Roblox' }, ['Wikipedia · Roblox'])]),
            h('div', { class: 'b_bop' }, [h('button', {}, ['Like'])]),
          ]),
          h('li', { class: 'b_algo' }, [
            h('h2', {}, [h('a', { href: 'https://en.wikipedia.org/wiki/Roblox' }, ['Roblox - Wikipedia'])]),
            h('div', { class: 'b_caption' }, [
              h('div', { class: 'b_attribution' }, [h('cite', {}, ['https://en.wikipedia.org/wiki/Roblox'])]),
              h('p', {}, ['Roblox is an online game platform and game creation system developed by Roblox Corporation.']),
            ]),
          ]),
          h('li', { class: 'b_rs' }, [h('h2', {}, ['Related searches']), h('ul', {}, [h('li', {}, [h('a', {}, ['when was roblox made'])])])]),
          h('li', { class: 'b_pag' }, [h('nav', {}, [h('a', {}, ['1']), h('a', {}, ['Next'])])]),
        ]),
      ]),
      h('aside', {}, [h('ol', { id: 'b_context' }, [h('li', { class: 'b_ans' }, [h('p', {}, ['Headquarters: San Mateo, California.'])])])]),
    ]));
    body.appendChild(h('footer', { id: 'b_footer' }, [h('span', {}, ['© 2026 Microsoft'])]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Copilot Answer') && text.includes('founded by David Baszucki') && text.includes('Roblox is an online game platform'), 'Bing: captures Copilot answer and organic results');
    assert(!text.includes('Sponsored ad copy') && !text.includes('Wikipedia · Roblox') && !text.includes('Related searches') && !text.includes('Headquarters: San Mateo') && !text.includes('Microsoft'), 'Bing: excludes ads, citations, related searches, sidebar & footer');
  }

  // 1c. DuckDuckGo + Search Assist
  {
    const { h, body } = createMockDOM('https://duckduckgo.com/?q=history+of+roblox');
    body.appendChild(h('header', { id: 'header_wrapper' }, [h('nav', {}, [h('a', {}, ['All']), h('a', {}, ['Duck.ai'])])]));
    body.appendChild(h('div', { id: 'react-layout' }, [
      h('section', { 'data-testid': 'mainline' }, [
        h('div', { 'data-testid': 'duckassist' }, [
          h('h2', {}, ['Search Assist']),
          h('p', {}, ['Roblox was created by David Baszucki and Erik Cassel in 2004 and officially released in 2006 as a user-generated gaming platform.']),
          h('div', { 'data-testid': 'duckassist-sources' }, [h('a', {}, ['Wikipedia Citation Source'])]),
          h('div', { 'data-testid': 'duckassist-feedback' }, [h('button', {}, ['Helpful'])]),
        ]),
        h('ol', { class: 'react-results--main' }, [
          h('li', { 'data-layout': 'ad' }, [
            h('article', { 'data-testid': 'ad' }, [h('span', { 'data-testid': 'ad-badge' }, ['Ad']), h('h2', {}, [h('a', {}, ['Sponsored Game Builder Promo'])]), h('div', {}, ['Build games fast with our sponsored toolkit.'])]),
          ]),
          h('li', { 'data-layout': 'organic' }, [
            h('article', { 'data-testid': 'result' }, [
              h('h2', {}, [h('a', { 'data-testid': 'result-title-a' }, ['Roblox - Wikipedia'])]),
              h('div', { 'data-result': 'snippet' }, ['Roblox is an online game platform and game creation system developed by Roblox Corporation that lets users play games created by other users.']),
            ]),
          ]),
          h('li', { 'data-layout': 'organic' }, [
            h('article', { 'data-testid': 'result' }, [
              h('h2', {}, [h('a', { 'data-testid': 'result-title-a' }, ['Roblox Corporate History'])]),
              h('div', { 'data-result': 'snippet' }, ['From DynaBlocks to a global immersive platform connecting millions of daily creators worldwide.']),
            ]),
          ]),
        ]),
        h('div', { 'data-testid': 'related-searches' }, [h('h3', {}, ['Related Searches']), h('a', {}, ['roblox release date'])]),
      ]),
      h('section', { 'data-testid': 'sidebar', role: 'complementary' }, [
        h('div', { class: 'module--about' }, [h('h2', {}, ['Roblox']), h('p', {}, ['Sidebar encyclopedia card with stock ticker RBLX.'])]),
      ]),
    ]));
    body.appendChild(h('footer', {}, [h('span', {}, ['Privacy, simplified.'])]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Search Assist') && text.includes('created by David Baszucki') && text.includes('Roblox Corporate History'), 'DuckDuckGo: picks mainline (not single article) with Search Assist + all results');
    assert(!text.includes('Sponsored Game Builder Promo') && !text.includes('Wikipedia Citation Source') && !text.includes('Related Searches') && !text.includes('Sidebar encyclopedia card'), 'DuckDuckGo: excludes ads, sources, related searches & sidebar');
  }

  // 1d. Yahoo Search (div-only layout)
  {
    const { h, body } = createMockDOM('https://search.yahoo.com/search?p=history+of+roblox');
    body.appendChild(h('div', { id: 'hd', role: 'banner' }, [h('nav', {}, [h('a', {}, ['All']), h('a', {}, ['Images'])])]));
    body.appendChild(h('div', { id: 'bd' }, [
      h('div', { id: 'cols' }, [
        h('div', { id: 'left' }, [
          h('div', { id: 'main' }, [
            h('div', { class: 'searchSuperTop' }, [h('div', { class: 'dd Ad' }, [h('a', {}, ['Super Top Sponsored Deal'])])]),
            h('ol', { class: 'searchCenterTopAds' }, [h('li', {}, [h('div', { class: 'dd Ad' }, [h('p', {}, ['Host your game servers today with sponsored discount.'])])])]),
            h('div', { id: 'web' }, [
              h('ol', { class: 'searchCenterMiddle' }, [
                h('li', {}, [
                  h('div', { class: 'dd algo algo-sr' }, [
                    h('div', { class: 'compTitle' }, [h('h3', { class: 'title' }, [h('a', {}, ['Roblox - Wikipedia'])])]),
                    h('div', { class: 'compText aAbs' }, [h('p', {}, ['Roblox is an online game platform and game creation system developed by Roblox Corporation, originally created in 2004.'])]),
                  ]),
                ]),
                h('li', {}, [
                  h('div', { class: 'dd algo algo-sr' }, [
                    h('div', { class: 'compTitle' }, [h('h3', { class: 'title' }, [h('a', {}, ['History of Roblox | Britannica'])])]),
                    h('div', { class: 'compText aAbs' }, [h('p', {}, ['Founders David Baszucki and Erik Cassel built the early physics sandbox before opening the platform.'])]),
                  ]),
                ]),
                h('li', {}, [h('div', { class: 'dd AlsoTry' }, [h('h3', {}, ['Related searches']), h('ul', {}, [h('li', {}, [h('a', {}, ['roblox history timeline'])])])])]),
              ]),
            ]),
            h('ol', { class: 'searchCenterBottomAds' }, [h('li', {}, [h('div', { class: 'dd Ad' }, [h('p', {}, ['Bottom Sponsored Ad'])])])]),
            h('div', { class: 'searchCenterFooter' }, [h('div', { class: 'compPagination' }, [h('a', {}, ['1']), h('a', { class: 'next' }, ['Next'])])]),
          ]),
        ]),
        h('div', { id: 'right', role: 'complementary' }, [
          h('div', { class: 'searchRightTop' }, [h('p', {}, ['Right-rail sidebar Knowledge Panel summary with stock quotes that should not interrupt main results.'])]),
        ]),
      ]),
    ]));
    body.appendChild(h('div', { id: 'ft', role: 'contentinfo' }, [h('span', {}, ['© 2026 Yahoo'])]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Roblox is an online game platform') && text.includes('Founders David Baszucki and Erik Cassel'), 'Yahoo: extracts main #web results cleanly');
    assert(!text.includes('Super Top Sponsored Deal') && !text.includes('sponsored discount') && !text.includes('Bottom Sponsored Ad') && !text.includes('Related searches') && !text.includes('Right-rail sidebar'), 'Yahoo: excludes top/bottom ads, AlsoTry, pagination & #right sidebar');
  }

  // --- Family 2: Wikis & Docs Frameworks ---

  // 2a. Wikipedia Vector 2022 (DR-003: <header><h1> title, leading <figure>, sup.reference, infobox, navbox, reflist, [edit])
  {
    const { h, body } = createMockDOM('https://en.wikipedia.org/wiki/Causal_loop_diagram');
    body.appendChild(h('a', { class: 'mw-jump-link', href: '#bodyContent' }, ['Jump to content']));
    body.appendChild(h('main', { id: 'content', class: 'mw-body' }, [
      h('header', { class: 'mw-body-header vector-page-titlebar' }, [
        h('h1', { id: 'firstHeading', class: 'firstHeading mw-first-heading' }, [h('span', { class: 'mw-page-title-main' }, ['Causal loop diagram'])]),
      ]),
      h('div', { class: 'vector-page-toolbar' }, [h('a', {}, ['Article']), h('a', {}, ['View history'])]),
      h('div', { id: 'bodyContent' }, [
        h('div', { id: 'siteSub' }, ['From Wikipedia, the free encyclopedia']),
        h('div', { id: 'mw-content-text' }, [
          h('div', { class: 'mw-parser-output' }, [
            h('div', { class: 'shortdescription noprint' }, ['Type of diagram']),
            h('div', { role: 'note', class: 'hatnote' }, ['For other uses, see CLD (disambiguation).']),
            h('table', { class: 'metadata ambox' }, [h('tr', {}, [h('td', {}, ['This article needs additional citations for verification.'])])]),
            h('table', { class: 'infobox' }, [h('tr', {}, [h('th', {}, ['Field']), h('td', {}, ['System dynamics — ' + 'x'.repeat(650)])])]),
            h('figure', { class: 'mw-default-size mw-halign-right', typeof: 'mw:File/Thumb' }, [
              h('figcaption', {}, ['Example of a positive reinforcing loop between two values.', h('sup', { class: 'reference' }, [h('a', {}, ['[notes 1]'])])]),
            ]),
            h('p', {}, [
              'A ', h('b', {}, ['causal loop diagram']), ' (CLD) is a causal diagram that visualizes how different variables in a system are causally interrelated.',
              h('sup', { class: 'reference' }, [h('a', {}, ['[1]'])]),
            ]),
            h('div', { id: 'toc', class: 'toc' }, [h('ul', {}, [h('li', {}, ['1 History — ' + 'Section '.repeat(100)])])]),
            h('div', { class: 'mw-heading mw-heading2' }, [
              h('h2', { id: 'History' }, ['History']),
              h('span', { class: 'mw-editsection' }, ['[', h('a', {}, ['edit']), ']']),
            ]),
            h('p', {}, ['Jay Forrester pioneered system dynamics modeling at MIT during the late 1950s to study industrial feedback behavior.']),
            h('div', { class: 'mw-heading mw-heading2' }, [
              h('h2', { id: 'See_also' }, ['See also']),
              h('span', { class: 'mw-editsection' }, ['[', h('a', {}, ['edit']), ']']),
            ]),
            h('ul', {}, [h('li', {}, [h('a', {}, ['System dynamics'])])]),
            h('div', { class: 'mw-heading mw-heading2' }, [
              h('h2', { id: 'External_links' }, ['External links']),
              h('span', { class: 'mw-editsection' }, ['[', h('a', {}, ['edit']), ']']),
            ]),
            h('ul', {}, [h('li', {}, ['The story of what impacts cod population in the UK via National Centre for Research Methods.'])]),
            h('div', { class: 'reflist mw-references-wrap' }, [h('ol', { class: 'references' }, [h('li', {}, ['^ Meadows, Donella (2008). Thinking in Systems. ' + 'Ref detail. '.repeat(60)])])]),
            h('div', { class: 'navbox' }, [h('table', {}, [h('tr', {}, [h('td', {}, ['Systems theory topics: Cybernetics — ' + 'Link '.repeat(130)])])])]),
          ]),
        ]),
        h('div', { id: 'catlinks', class: 'catlinks' }, ['Categories: Diagrams']),
        h('div', { class: 'printfooter' }, ['Retrieved from https://en.wikipedia.org']),
      ]),
    ]));

    const { text, root } = domMod.extractReadablePageText();
    assert(text.startsWith('Causal loop diagram'), 'Wikipedia DR-003: preserves <header><h1> title at start');
    assert(text.includes('A causal loop diagram (CLD) is a causal diagram that visualizes how different variables in a system are causally interrelated.'), 'Wikipedia DR-003: reads lead paragraph cleanly');
    assert(text.includes('History') && text.includes('Jay Forrester pioneered system dynamics modeling'), 'Wikipedia DR-003: reads sections in order');
    assert(!text.includes('Example of a positive reinforcing loop') && !text.includes('[notes 1]') && !text.includes('[1]') && !text.includes('[edit]'), 'Wikipedia DR-003: strips figure caption, footnotes & [edit]');
    assert(!text.includes('From Wikipedia') && !text.includes('For other uses') && !text.includes('additional citations') && !text.includes('Meadows, Donella') && !text.includes('Systems theory topics') && !text.includes('Categories:'), 'Wikipedia DR-003: strips chrome, infobox, hatnote, ambox, large reflist & navbox');
    assert(!text.includes('See also') && !text.includes('External links') && !text.includes('cod population in the UK'), 'Wikipedia DR-008: stops extraction at See also / External links end-matter headings');

    // DR-008: Leading bold/link Wikipedia lead paragraph highlights from exact start ("A ") through end (skipping <figure> & <sup>)
    const wikiHl = new domMod.PageHighlighter();
    wikiHl.indexRoot(root);
    wikiHl.highlightSentence('A causal loop diagram (CLD) is a causal diagram that visualizes how different variables in a system are causally interrelated.', true);
    const wikiRange = globalThis.CSS.highlights.get('voxbridge-spoken')?.range;
    assert(Boolean(wikiRange), 'Wikipedia DR-008: highlights lead sentence starting with leading <b> markup');
    assertEq(wikiRange?.startContainer?.nodeValue, 'A ', 'Wikipedia DR-008: startContainer lands cleanly on leading "A " text node (not preceding figure)');
    assertEq(wikiRange?.startOffset, 0, 'Wikipedia DR-008: highlight starts at offset 0 of opening sentence');
    assert(wikiRange?.endContainer?.nodeValue?.includes('causally interrelated.'), 'Wikipedia DR-008: highlight reaches exact end of sentence before footnote [1]');
  }

  // 2b. Fandom / Wikia (MediaWiki-derived)
  {
    const { h, body } = createMockDOM('https://lotr.fandom.com/wiki/Gandalf');
    body.appendChild(h('div', { class: 'fandom-sticky-header' }, [h('span', {}, ['The One Wiki to Rule Them All'])]));
    body.appendChild(h('main', { class: 'page__main' }, [
      h('div', { class: 'page-header' }, [
        h('div', { class: 'page-header__meta' }, [h('div', { class: 'page-header__categories' }, ['in: Characters, Maiar'])]),
        h('div', { class: 'page-header__actions' }, [h('a', {}, ['View source']), h('a', {}, ['Comments (42)'])]),
        h('h1', { id: 'firstHeading', class: 'page-header__title' }, ['Gandalf']),
      ]),
      h('div', { id: 'content', class: 'page-content' }, [
        h('div', { id: 'mw-content-text' }, [
          h('div', { class: 'mw-parser-output' }, [
            h('aside', { class: 'portable-infobox' }, [h('h2', {}, ['Gandalf the Grey'])]),
            h('figure', { class: 'thumb tright' }, [h('figcaption', { class: 'thumbcaption' }, ['Gandalf arriving in the Shire by cart.'])]),
            h('p', {}, ['Gandalf, known as the Grey and later the White, was one of the five Istari sent to Middle-earth during the Third Age.', h('sup', { class: 'reference' }, [h('a', {}, ['[1]'])])]),
            h('h2', {}, [h('span', { class: 'mw-headline' }, ['Biography']), h('span', { class: 'mw-editsection' }, ['[', h('a', {}, ['Edit']), ']'])]),
            h('p', {}, ['Before taking mortal form as an old wizard, he dwelt in Valinor under the name Olorin.']),
          ]),
        ]),
      ]),
      h('div', { id: 'articleComments', class: 'article-comments' }, [h('p', {}, ['User123: Best wizard ever! ' + 'Great character comment. '.repeat(35)])]),
    ]));
    body.appendChild(h('div', { id: 'mixed-content-footer', class: 'mcf-wrapper' }, [h('h2', {}, ['Fan Feed'])]));

    const { text } = domMod.extractReadablePageText();
    assert(text.startsWith('Gandalf') && text.includes('one of the five Istari') && text.includes('dwelt in Valinor'), 'Fandom: extracts title and article prose');
    assert(!text.includes('in: Characters') && !text.includes('View source') && !text.includes('Gandalf arriving in the Shire') && !text.includes('[Edit]') && !text.includes('User123') && !text.includes('Fan Feed'), 'Fandom: strips header meta, figure caption, large comments & fan feed');
  }

  // 2c. Docusaurus v3 (<article> with <header><h1>, .hash-link, version badge, admonition)
  {
    const { h, body } = createMockDOM('https://docusaurus.io/docs/installation');
    body.appendChild(h('aside', { class: 'theme-doc-sidebar-container' }, [h('ul', {}, [h('li', {}, ['Sidebar Intro'])])]));
    body.appendChild(h('main', { class: 'docMainContainer' }, [
      h('article', {}, [
        h('nav', { class: 'theme-doc-breadcrumbs' }, [h('ul', {}, [h('li', {}, ['Getting Started'])])]),
        h('span', { class: 'theme-doc-version-badge' }, ['Version: 3.5']),
        h('div', { class: 'theme-doc-markdown markdown' }, [
          h('header', {}, [h('h1', {}, ['Installation'])]),
          h('p', {}, ['Docusaurus is a modern static site generator that helps you ship documentation sites quickly using React and Markdown.']),
          h('h2', { id: 'requirements' }, ['Requirements', h('a', { class: 'hash-link', href: '#requirements' }, ['#'])]),
          h('p', {}, ['Node.js version 18.0 or above is required before scaffolding your project workspace.']),
          h('div', { class: 'theme-admonition' }, [h('p', {}, ['Tip: Use nvm to switch Node versions seamlessly.'])]),
        ]),
        h('footer', { class: 'theme-doc-footer' }, [h('a', {}, ['Edit this page'])]),
      ]),
      h('nav', { class: 'pagination-nav' }, [h('a', {}, ['Next: Configuration'])]),
    ]));

    const { text } = domMod.extractReadablePageText();
    assert(text.startsWith('Installation') && text.includes('modern static site generator') && text.includes('Tip: Use nvm'), 'Docusaurus: preserves <header><h1> title, body & admonitions');
    assert(!text.includes('Version: 3.5') && !text.includes('Requirements#') && !text.includes('Getting Started') && !text.includes('Edit this page') && !text.includes('Next: Configuration'), 'Docusaurus: strips version badge, hash-link #, breadcrumbs & footer');
  }

  // 2d. Sphinx / ReadTheDocs (.headerlink ¶, .viewcode-link [source], .footnote-reference)
  {
    const { h, body } = createMockDOM('https://docs.python-requests.org/en/latest/user/quickstart/');
    body.appendChild(h('nav', { class: 'wy-nav-side' }, [h('a', {}, ['Requests Docs'])]));
    body.appendChild(h('div', { role: 'main', class: 'document' }, [
      h('section', { id: 'quickstart' }, [
        h('h1', {}, ['Quickstart', h('a', { class: 'headerlink', href: '#quickstart' }, ['¶'])]),
        h('p', {}, ['Requests allows you to send HTTP/1.1 requests extremely easily without manually adding query strings.', h('a', { class: 'footnote-reference' }, ['[1]'])]),
        h('dl', { class: 'py function' }, [
          h('dt', { class: 'sig' }, ['requests.get(url, params=None)', h('span', { class: 'viewcode-link' }, ['[source]']), h('a', { class: 'headerlink' }, ['¶'])]),
          h('dd', {}, [h('p', {}, ['Sends a GET request and returns a Response object.'])]),
        ]),
      ]),
    ]));
    body.appendChild(h('div', { class: 'rst-versions', role: 'note' }, ['v: latest — Downloads']));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Quickstart') && text.includes('send HTTP/1.1 requests') && text.includes('Sends a GET request'), 'Sphinx/RTD: extracts docs and API descriptions');
    assert(!text.includes('¶') && !text.includes('[source]') && !text.includes('[1]') && !text.includes('v: latest') && !text.includes('Requests Docs'), 'Sphinx/RTD: strips pilcrow ¶, [source], footnotes, nav & version widget');
  }

  // --- Family 3: Forums & Imageboards ---

  // 3a. New Reddit (<shreddit-post> & <shreddit-comment> open Shadow DOM + slots)
  {
    const { h, body } = createMockDOM('https://www.reddit.com/r/webdev/comments/abc/local_tts/');
    body.appendChild(h('div', { id: 'left-sidebar-container', role: 'navigation' }, [h('a', {}, ['Explore Communities'])]));

    const post = h('shreddit-post', { id: 't3_abc' }, []);
    const creditSlotEl = h('div', { slot: 'credit-bar' }, [h('a', {}, ['r/webdev']), h('faceplate-timeago', {}, ['5 hr. ago']), h('a', {}, ['u/alice'])]);
    const titleSlotEl = h('h1', { slot: 'title' }, ['Local WebGPU TTS Benchmarks']);
    const flairSlotEl = h('shreddit-post-flair', { slot: 'post-flair' }, [h('span', {}, ['Discussion'])]);
    const bodySlotEl = h('div', { slot: 'text-body' }, [h('div', { class: 'md' }, [h('p', {}, ['We benchmarked quantized neural speech models running directly inside browser tabs with zero cloud latency.'])])]);
    post.appendChild(creditSlotEl); post.appendChild(titleSlotEl); post.appendChild(flairSlotEl); post.appendChild(bodySlotEl);
    const postSr = post.attachShadow();
    const sCredit = h('slot', { name: 'credit-bar' }, []); sCredit._assignedNodes = [creditSlotEl]; creditSlotEl.assignedSlot = sCredit;
    const sTitle = h('slot', { name: 'title' }, []); sTitle._assignedNodes = [titleSlotEl]; titleSlotEl.assignedSlot = sTitle;
    const sFlair = h('slot', { name: 'post-flair' }, []); sFlair._assignedNodes = [flairSlotEl]; flairSlotEl.assignedSlot = sFlair;
    const sBody = h('slot', { name: 'text-body' }, []); sBody._assignedNodes = [bodySlotEl]; bodySlotEl.assignedSlot = sBody;
    postSr.appendChild(sCredit); postSr.appendChild(sTitle); postSr.appendChild(sFlair); postSr.appendChild(sBody);
    postSr.appendChild(h('div', { 'data-testid': 'action-row' }, [h('faceplate-number', {}, ['1.4K']), h('shreddit-post-share-button', {}, ['Share'])]));

    const c1 = h('shreddit-comment', { thingid: 't1_c1' }, []);
    const c1Meta = h('div', { slot: 'commentMeta' }, [h('a', {}, ['bob']), h('faceplate-timeago', {}, ['3h ago'])]);
    const c1Body = h('div', { slot: 'comment' }, [h('p', {}, ['FP32 on WebGPU cut time-to-first-audio in half on Apple Silicon laptops.'])]);
    const c1Act = h('shreddit-comment-action-row', { slot: 'actionRow' }, [h('faceplate-number', {}, ['312']), h('span', {}, ['Reply'])]);
    c1.appendChild(c1Meta); c1.appendChild(c1Body); c1.appendChild(c1Act);
    const c1Sr = c1.attachShadow();
    const sc1Meta = h('slot', { name: 'commentMeta' }, []); sc1Meta._assignedNodes = [c1Meta]; c1Meta.assignedSlot = sc1Meta;
    const sc1Body = h('slot', { name: 'comment' }, []); sc1Body._assignedNodes = [c1Body]; c1Body.assignedSlot = sc1Body;
    const sc1Act = h('slot', { name: 'actionRow' }, []); sc1Act._assignedNodes = [c1Act]; c1Act.assignedSlot = sc1Act;
    c1Sr.appendChild(sc1Meta); c1Sr.appendChild(sc1Body); c1Sr.appendChild(sc1Act);

    body.appendChild(h('main', { id: 'main-content' }, [
      post,
      h('shreddit-comments-sort-dropdown', {}, [h('span', {}, ['Sort by: Best'])]),
      h('shreddit-comment-tree', { id: 'comment-tree' }, [c1]),
    ]));
    body.appendChild(h('aside', { id: 'right-sidebar-container' }, [h('p', {}, ['Community rules and 980K members.'])]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Local WebGPU TTS Benchmarks') && text.includes('benchmarked quantized neural speech') && text.includes('FP32 on WebGPU cut time-to-first-audio'), 'New Reddit: extracts Shadow DOM post title, body & comments');
    assert(!text.includes('r/webdev') && !text.includes('5 hr. ago') && !text.includes('Discussion') && !text.includes('1.4K') && !text.includes('Sort by: Best') && !text.includes('312') && !text.includes('Community rules'), 'New Reddit: strips credit-bar, flair, votes, sort dropdown & sidebars');
  }

  // 3b. Old Reddit (form.usertext wraps .usertext-body + .side sidebar with h1)
  {
    const { h, body } = createMockDOM('https://old.reddit.com/r/programming/comments/old1/pure_html/');
    body.appendChild(h('div', { id: 'header', role: 'banner' }, [h('a', {}, ['all'])]));
    body.appendChild(h('div', { class: 'side' }, [
      h('div', { class: 'titlebox' }, [
        h('h1', { class: 'hover redditname' }, [h('a', {}, ['programming'])]),
        h('span', { class: 'subscribers' }, ['6,200,000 readers']),
        h('form', { class: 'usertext' }, [h('div', { class: 'usertext-body' }, [h('div', { class: 'md' }, [h('p', {}, ['Sidebar posting guidelines.'])])])]),
      ]),
    ]));
    body.appendChild(h('div', { class: 'content', role: 'main' }, [
      h('div', { id: 'siteTable' }, [
        h('div', { class: 'thing link self' }, [
          h('div', { class: 'midcol' }, [h('div', { class: 'score' }, ['412'])]),
          h('div', { class: 'entry' }, [
            h('p', { class: 'title' }, [h('a', { class: 'title' }, ['Why Pure HTML Forums Age Well']), h('span', { class: 'domain' }, ['(self.programming)'])]),
            h('p', { class: 'tagline' }, ['submitted 4 hours ago by alice']),
            h('ul', { class: 'flat-list buttons' }, [h('li', {}, [h('a', {}, ['87 comments'])]), h('li', {}, [h('a', {}, ['report'])])]),
            h('div', { class: 'expando' }, [
              h('form', { class: 'usertext warn-on-unload' }, [
                h('div', { class: 'usertext-body' }, [h('div', { class: 'md' }, [h('p', {}, ['Server-rendered HTML threads load instantaneously and stay readable without heavy client bundles.'])])]),
              ]),
            ]),
          ]),
        ]),
      ]),
      h('div', { class: 'commentarea' }, [
        h('div', { class: 'menuarea' }, [h('span', {}, ['sorted by: best'])]),
        h('form', { class: 'usertext cloneable' }, [h('div', { class: 'usertext-edit' }, [h('textarea', {}, ['Draft reply']), h('button', {}, ['save'])])]),
        h('div', { class: 'thing comment' }, [
          h('div', { class: 'entry' }, [
            h('p', { class: 'tagline' }, ['[–] bob 95 points 3 hours ago']),
            h('form', { class: 'usertext warn-on-unload' }, [
              h('div', { class: 'usertext-body' }, [h('div', { class: 'md' }, [h('p', {}, ['Classic markup makes keyboard navigation and screen readers effortless to maintain.'])])]),
            ]),
            h('ul', { class: 'flat-list buttons' }, [h('li', {}, [h('a', {}, ['permalink'])]), h('li', {}, [h('a', {}, ['reply'])])]),
          ]),
        ]),
      ]),
    ]));
    body.appendChild(h('div', { class: 'footer-parent' }, [h('p', {}, ['User Agreement'])]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Why Pure HTML Forums Age Well') && text.includes('Server-rendered HTML threads load instantaneously') && text.includes('Classic markup makes keyboard navigation'), 'Old Reddit: reads post title, form.usertext OP & comment bodies');
    assert(!text.startsWith('programming') && !text.includes('Sidebar posting guidelines') && !text.includes('412') && !text.includes('self.programming') && !text.includes('submitted 4 hours ago') && !text.includes('sorted by: best') && !text.includes('permalink') && !text.includes('User Agreement'), 'Old Reddit: excludes .side H1/guidelines, scores, taglines & buttons');
  }

  // 3c. 4chan (form#delform wraps .board > .thread; keep OP subject & greentext, strip postInfo/fileText/quotelinks)
  {
    const { h, body } = createMockDOM('https://boards.4chan.org/g/thread/98765432');
    body.appendChild(h('div', { id: 'boardNavDesktop' }, ['[a / g / v]']));
    body.appendChild(h('div', { class: 'boardBanner' }, [h('div', { class: 'boardTitle' }, ['/g/ - Technology'])]));
    body.appendChild(h('div', { class: 'navLinks' }, ['[Catalog]']));
    body.appendChild(h('form', { name: 'post' }, [h('textarea', {}, ['Reply box'])]));
    body.appendChild(h('form', { name: 'delform', id: 'delform' }, [
      h('div', { class: 'board' }, [
        h('div', { class: 'thread', id: 't98765432' }, [
          h('div', { class: 'postContainer opContainer' }, [
            h('div', { class: 'post op' }, [
              h('div', { class: 'fileText' }, ['File: tts-bench.png (420 KB, 1920x1080)']),
              h('div', { class: 'postInfo desktop' }, [
                h('span', { class: 'subject' }, ['Local Neural TTS Thread']),
                h('span', { class: 'nameBlock' }, [h('span', { class: 'name' }, ['Anonymous'])]),
                h('span', { class: 'dateTime' }, ['12/26/26(Sat)14:30:05']),
                h('span', { class: 'postNum' }, ['No.98765432']),
                h('div', { class: 'backlink' }, [h('a', { class: 'quotelink' }, ['>>98765433'])]),
              ]),
              h('blockquote', { class: 'postMessage' }, ['Has anyone tried running Kokoro locally in the browser with ONNX WebGPU? Curious how fast it generates long articles.']),
            ]),
          ]),
          h('div', { class: 'postContainer replyContainer' }, [
            h('div', { class: 'sideArrows' }, ['>>']),
            h('div', { class: 'post reply' }, [
              h('div', { class: 'postInfo desktop' }, [
                h('span', { class: 'nameBlock' }, ['Anonymous']),
                h('span', { class: 'postNum' }, ['No.98765433']),
              ]),
              h('div', { class: 'fileText' }, ['File: profile.jpg (185 KB, 1200x800)']),
              h('blockquote', { class: 'postMessage' }, [
                h('a', { class: 'quotelink' }, ['>>98765432']),
                h('br', {}),
                h('span', { class: 'quote' }, ['>running on CPU only is painful']),
                h('br', {}),
                'Switch to fp32 on WebGPU and it streams faster than real time with zero stutter.',
              ]),
            ]),
          ]),
        ]),
      ]),
      h('div', { class: 'bottomCtrl' }, [h('span', {}, ['Delete Post'])]),
    ]));
    body.appendChild(h('div', { id: 'absbot' }, ['All trademarks and copyrights on this page.']));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Local Neural TTS Thread') && text.includes('running Kokoro locally') && text.includes('running on CPU only is painful') && text.includes('streams faster than real time'), '4chan: reads form#delform thread subject, OP, greentext & replies');
    assert(!text.includes('/g/ - Technology') && !text.includes('tts-bench.png') && !text.includes('Anonymous') && !text.includes('98765432') && !text.includes('>>') && !text.includes('Delete Post') && !text.includes('trademarks'), '4chan: strips board chrome, fileText, postInfo metadata & >>quotelinks');
  }

  // 3c-ii. 4chan multi-thread board index page (DR-009 / US-10: pick .board over first .thread + strip .summary)
  {
    const { h, body } = createMockDOM('https://boards.4chan.org/a/');
    body.appendChild(h('div', { id: 'boardNavDesktop' }, ['[a / g / v]']));
    body.appendChild(h('form', { name: 'delform', id: 'delform' }, [
      h('div', { class: 'board' }, [
        h('div', { class: 'thread', id: 't100' }, [
          h('div', { class: 'postContainer opContainer' }, [
            h('div', { class: 'post op' }, [
              h('div', { class: 'postInfo desktop' }, [
                h('span', { class: 'subject' }, ['One Piece']),
                h('span', { class: 'nameBlock' }, ['Anonymous']),
              ]),
              h('blockquote', { class: 'postMessage' }, ['How is Usopp supposed to beat a teleporting sniper in the final arc?']),
            ]),
          ]),
          h('span', { class: 'summary desktop' }, ['100 replies and 43 images omitted. ', h('a', {}, ['Click here']), ' to view.']),
          h('div', { class: 'postContainer replyContainer' }, [
            h('div', { class: 'sideArrows' }, ['>>']),
            h('div', { class: 'post reply' }, [
              h('blockquote', { class: 'postMessage' }, ['Observation Haki will carry the whole duel.']),
            ]),
          ]),
        ]),
        h('div', { class: 'thread', id: 't200' }, [
          h('div', { class: 'postContainer opContainer' }, [
            h('div', { class: 'post op' }, [
              h('div', { class: 'postInfo desktop' }, [
                h('span', { class: 'subject' }, ['Mobile Suit Gundam PV2']),
                h('span', { class: 'nameBlock' }, ['Anonymous']),
              ]),
              h('blockquote', { class: 'postMessage' }, ['The new hand-drawn mecha animation trailer looks surprisingly sharp.']),
            ]),
          ]),
          h('span', { class: 'summary desktop' }, ['10 replies and 10 images omitted. ', h('a', {}, ['Click here']), ' to view.']),
          h('div', { class: 'postContainer replyContainer' }, [
            h('div', { class: 'post reply' }, [
              h('blockquote', { class: 'postMessage' }, ['In 30 years of watching Gundam this is the cleanest mechanical design yet.']),
            ]),
          ]),
        ]),
      ]),
      h('div', { class: 'bottomCtrl' }, [h('span', {}, ['Delete Post'])]),
    ]));

    const { text, root } = domMod.extractReadablePageText();
    assert(root.className.includes('board'), '4chan DR-009 / US-10: multi-thread board index picks .board instead of first .thread');
    assert(text.includes('One Piece') && text.includes('teleporting sniper') && text.includes('Mobile Suit Gundam PV2') && text.includes('30 years of watching Gundam'), '4chan DR-009 / US-10: extracts all visible threads on board index');
    assert(!text.includes('100 replies and 43 images omitted') && !text.includes('Click here to view') && !text.includes('10 replies and 10 images omitted'), '4chan DR-009: excludes .summary omitted-reply banners');
  }

  // 3d. Hacker News (pure table layout: #hnmain > tr#bigbox > .fatitem + .comment-tree)
  {
    const { h, body } = createMockDOM('https://news.ycombinator.com/item?id=42000001');
    document.title = 'Ask HN: Best practices | Hacker News';
    body.appendChild(h('table', { id: 'hnmain' }, [
      h('tbody', {}, [
        h('tr', {}, [h('td', {}, [h('span', { class: 'pagetop' }, [h('b', {}, ['Hacker News']), h('a', {}, ['submit']), h('a', {}, ['login'])])])]),
        h('tr', { id: 'bigbox' }, [
          h('td', {}, [
            h('table', { class: 'fatitem' }, [
              h('tbody', {}, [
                h('tr', { class: 'athing submission' }, [
                  h('td', { class: 'title' }, [h('span', { class: 'titleline' }, [h('a', {}, ['Ask HN: Best practices for local neural TTS in browsers?']), h('span', { class: 'sitebit comhead' }, ['(example.com)'])])]),
                ]),
                h('tr', {}, [h('td', { class: 'subtext' }, [h('span', { class: 'subline' }, ['284 points by alice 5 hours ago | favorite | 94 comments'])])]),
                h('tr', {}, [h('td', {}, [h('div', { class: 'toptext' }, ['We are building an open-source extension that runs ONNX speech synthesis locally.'])])]),
              ]),
            ]),
            h('table', { class: 'comment-tree' }, [
              h('tbody', {}, [
                h('tr', { class: 'athing comtr' }, [
                  h('td', { class: 'default' }, [
                    h('span', { class: 'comhead' }, ['bob 4 hours ago | parent | [–]']),
                    h('div', { class: 'commtext' }, ['Q8 quantization hits the sweet spot between fidelity and WASM throughput.', h('div', { class: 'reply' }, [h('a', {}, ['reply'])])]),
                  ]),
                ]),
                h('tr', { class: 'athing comtr' }, [
                  h('td', { class: 'default' }, [
                    h('span', { class: 'comhead' }, ['carol 2 hours ago | root | [–]']),
                    h('div', { class: 'commtext' }, ['Pre-synthesizing one chunk ahead completely hides model inference jitter.', h('div', { class: 'reply' }, [h('a', {}, ['reply'])])]),
                  ]),
                ]),
              ]),
            ]),
          ]),
        ]),
        h('tr', {}, [h('td', {}, [h('span', { class: 'yclinks' }, ['Guidelines | FAQ | Security'])])]),
      ]),
    ]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Ask HN: Best practices for local neural TTS') && text.includes('open-source extension') && text.includes('Q8 quantization hits the sweet spot') && text.includes('Pre-synthesizing one chunk ahead'), 'Hacker News: extracts title, OP & all comments from table layout');
    assert(!text.includes('Hacker News') && !text.includes('example.com') && !text.includes('284 points') && !text.includes('bob 4 hours ago') && !text.includes('reply') && !text.includes('Guidelines'), 'Hacker News: strips pagetop, sitebit, subtext, comhead, reply & yclinks');
  }

  // --- Family 4: Long-Form Reading (AO3, Substack, Medium) ---

  // 4a. AO3 (Archive of Our Own: #workskin root, skip site-logo h1, dl.work.meta, #feedback/#kudos/large comments)
  {
    const { h, body } = createMockDOM('https://archiveofourown.org/works/123456');
    body.appendChild(h('div', { id: 'header', class: 'region' }, [h('h1', { class: 'heading' }, [h('a', {}, ['Archive of Our Own'])])]));
    body.appendChild(h('div', { id: 'main', class: 'works-show region', role: 'main' }, [
      h('ul', { class: 'work navigation actions', role: 'menu' }, [h('li', {}, [h('a', {}, ['Entire Work'])])]),
      h('dl', { class: 'work meta group' }, [
        h('dt', {}, ['Additional Tags:']), h('dd', {}, ['Slow Burn, Coffee Shop AU']),
        h('dt', {}, ['Hits:']), h('dd', {}, ['9,420']),
      ]),
      h('div', { id: 'workskin' }, [
        h('div', { class: 'preface group' }, [
          h('h2', { class: 'title heading' }, ['Rain Over Baker Street']),
          h('div', { class: 'summary module' }, [h('blockquote', { class: 'userstuff' }, [h('p', {}, ['A quiet evening turns into an unexpected case.'])])]),
        ]),
        h('div', { id: 'chapters' }, [
          h('div', { class: 'chapter', id: 'chapter-1' }, [
            h('div', { class: 'chapter preface group' }, [h('h3', { class: 'title' }, ['Chapter 1: The Fog'])]),
            h('div', { class: 'userstuff module', role: 'article' }, [
              h('h3', { class: 'landmark heading' }, ['Chapter Text'], { opacity: '0' }),
              h('p', {}, ['The rain rattled steadily against the tall bay window while the kettle began to hum in the kitchen.']),
            ]),
          ]),
          h('div', { class: 'chapter', id: 'chapter-2' }, [
            h('div', { class: 'chapter preface group' }, [h('h3', { class: 'title' }, ['Chapter 2: The Telegram'])]),
            h('div', { class: 'userstuff module', role: 'article' }, [
              h('p', {}, ['By dawn a soaked courier climbed the stairs carrying a wax-sealed envelope from Scotland Yard.']),
            ]),
          ]),
        ]),
      ]),
      h('div', { id: 'feedback', class: 'feedback' }, [
        h('div', { id: 'kudos' }, [h('p', { class: 'kudos' }, ['alice, bob, and 412 guests left kudos on this work!'])]),
        h('div', { id: 'comments_placeholder' }, [h('ol', { class: 'thread' }, [h('li', { class: 'comment group', role: 'article' }, [h('p', {}, ['OMG please update soon! ' + 'Loved this! '.repeat(70)])])])]),
      ]),
    ]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Rain Over Baker Street') && text.includes('Chapter 1: The Fog') && text.includes('rain rattled steadily') && text.includes('Chapter 2: The Telegram') && text.includes('wax-sealed envelope'), 'AO3: picks #workskin with preface + all chapters');
    assert(!text.includes('Archive of Our Own') && !text.includes('Slow Burn') && !text.includes('9,420') && !text.includes('Chapter Text') && !text.includes('412 guests left kudos') && !text.includes('OMG please update soon'), 'AO3: excludes site-logo H1, tag wall, stats, kudos & large comments');
  }

  // 4b. Substack (inline subscribe widgets, paywall, post-ufi & recommendations)
  {
    const { h, body } = createMockDOM('https://newsletter.substack.com/p/distributed-systems');
    body.appendChild(h('div', { class: 'topbar' }, [h('h1', { class: 'navbar-title' }, ['Systems Weekly'])]));
    body.appendChild(h('article', { class: 'newsletter-post single-post' }, [
      h('div', { class: 'post-header' }, [
        h('h1', { class: 'post-title' }, ['Why Raft Replaced Paxos']),
        h('h3', { class: 'subtitle' }, ['Understandability as a first-class engineering metric.']),
        h('div', { class: 'post-ufi' }, [h('a', {}, ['142 Likes']), h('a', {}, ['28 Comments'])]),
      ]),
      h('div', { class: 'available-content' }, [
        h('div', { class: 'body markup' }, [
          h('p', {}, ['Consensus algorithms allow a cluster of machines to agree on a single replicated log despite network partitions.']),
          h('div', { class: 'subscription-widget-wrap' }, [h('p', {}, ['Thanks for reading Systems Weekly! Subscribe for free.'])]),
          h('div', { class: 'captioned-button-wrap' }, [h('p', {}, ['Enjoying this deep dive? Upgrade to paid'])]),
          h('p', {}, ['Raft decomposes consensus into leader election, log replication, and safety invariants.']),
        ]),
        h('div', { class: 'paywall' }, [h('h4', {}, ['This post is for paid subscribers'])]),
      ]),
      h('div', { class: 'post-recommendations' }, [h('h4', {}, ['Ready for more?']), h('a', {}, ['Another Unrelated Essay'])]),
    ]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('Why Raft Replaced Paxos') && text.includes('Consensus algorithms allow a cluster') && text.includes('Raft decomposes consensus'), 'Substack: extracts title, subtitle & essay body');
    assert(!text.includes('Systems Weekly') && !text.includes('142 Likes') && !text.includes('Subscribe for free') && !text.includes('Upgrade to paid') && !text.includes('paid subscribers') && !text.includes('Ready for more'), 'Substack: strips topbar, UFI, inline subscribe widgets, paywall & recommendations');
  }

  // 4c. Medium (.speechify-ignore chrome, paywall, recommendations)
  {
    const { h, body } = createMockDOM('https://medium.com/@dev/webassembly-2026');
    body.appendChild(h('div', { id: 'root' }, [
      h('article', {}, [
        h('div', { class: 'speechify-ignore' }, [h('div', {}, ['Member-only story']), h('span', {}, ['6 min read']), h('span', {}, ['1.2K'])]),
        h('section', {}, [
          h('h1', { class: 'pw-post-title' }, ['WebAssembly Beyond the Browser']),
          h('h2', { class: 'pw-subtitle-paragraph' }, ['Portable sandboxes from edge workers to local AI runtimes.']),
          h('p', { class: 'pw-post-body-paragraph', 'data-selectable-paragraph': '' }, ['WebAssembly delivers near-native throughput with deterministic memory isolation across CPU architectures.']),
        ]),
        h('div', { id: 'paywall-background-color', class: 'paywall' }, [h('p', {}, ['Become a member to read this story.'])]),
        h('div', { class: 'speechify-ignore' }, [h('p', {}, ['12K Followers · Principal Engineer'])]),
      ]),
      h('section', { class: 'recommendations' }, [h('div', { 'data-testid': 'post-preview' }, [h('h3', {}, ['Recommended from Medium'])])]),
    ]));

    const { text } = domMod.extractReadablePageText();
    assert(text.includes('WebAssembly Beyond the Browser') && text.includes('near-native throughput'), 'Medium: extracts title, subtitle & story prose');
    assert(!text.includes('Member-only story') && !text.includes('6 min read') && !text.includes('Become a member') && !text.includes('12K Followers') && !text.includes('Recommended from Medium'), 'Medium: strips .speechify-ignore chrome, paywall & recommendations');
  }

  // --- Family 5: Browser PDF (PDF.js .textLayer) ---

  // 5a. PDF.js multi-page viewer (adjacent span spacing, soft <br> line wrap, de-hyphenation, exclude toolbar/sidebar/annotations)
  {
    const { h, body } = createMockDOM('https://mozilla.github.io/pdf.js/web/viewer.html?file=paper.pdf');
    body.appendChild(h('div', { id: 'outerContainer' }, [
      h('div', { id: 'sidebarContainer' }, [h('div', { id: 'outlineView' }, [h('a', {}, ['1. Introduction']), h('a', {}, ['2. Methodology'])])]),
      h('div', { id: 'mainContainer' }, [
        h('div', { class: 'toolbar' }, [
          h('div', { id: 'toolbarContainer' }, [
            h('span', { id: 'numPages', class: 'toolbarLabel' }, ['of 12']),
            h('span', { class: 'toolbarLabel' }, ['Presentation Mode']),
          ]),
        ]),
        h('div', { id: 'findbar', class: 'findbar' }, [h('span', { id: 'findResultsCount' }, ['3 of 9 matches'])]),
        h('div', { id: 'secondaryToolbar', class: 'secondaryToolbar' }, [h('div', { class: 'toolbarLabel' }, ['Document Properties'])]),
        h('div', { id: 'viewerContainer' }, [
          h('div', { id: 'viewer', class: 'pdfViewer' }, [
            h('div', { class: 'page', 'data-page-number': '1' }, [
              h('div', { class: 'canvasWrapper' }, [h('canvas', {}, [])]),
              h('div', { class: 'textLayer' }, [
                h('span', { class: 'markedContent' }, [
                  h('span', { role: 'presentation' }, ['Attention']),
                  h('span', { role: 'presentation' }, ['mechanisms']),
                  h('span', { role: 'presentation' }, ['allow neural net-']),
                  h('br', { role: 'presentation' }),
                  h('span', { role: 'presentation' }, ['works to weigh distant tokens dynamically across long sequences.']),
                ]),
                h('div', { class: 'endOfContent' }, []),
              ], { opacity: '0.2' }),
              h('div', { class: 'annotationLayer' }, [h('section', { class: 'popupAnnotation' }, [h('p', {}, ['Reviewer comment popup'])])]),
            ]),
            h('div', { class: 'page', 'data-page-number': '2' }, [
              h('div', { class: 'textLayer' }, [
                h('span', { role: 'presentation' }, ['Page two demonstrates multi-page extraction without slicing off later pages.']),
              ], { opacity: '0.2' }),
            ]),
          ]),
        ]),
      ]),
    ]));

    const { text, root } = domMod.extractReadablePageText();
    assertEq(root.id, 'viewer', 'PDF.js: selects #viewer root across all pages');
    assert(text.includes('Attention mechanisms allow neural networks to weigh distant tokens dynamically across long sequences.'), 'PDF.js: joins adjacent spans with spaces, unwraps soft <br> and de-hyphenates line-end words');
    assert(text.includes('Page two demonstrates multi-page extraction'), 'PDF.js: preserves multi-page content');
    assert(!text.includes('1. Introduction') && !text.includes('of 12') && !text.includes('Presentation Mode') && !text.includes('3 of 9 matches') && !text.includes('Document Properties') && !text.includes('Reviewer comment popup'), 'PDF.js: excludes sidebar, toolbars, findbar & annotation popups');
  }

  // ==========================================================================
  // DR-010 / US-12 & US-13: YouTube Shorts, Section Detection & Verbosity Presets
  // ==========================================================================
  print('\n=== Suite 6c: DR-010 YouTube Shorts, Section Switcher (US-12) & Verbosity Presets (US-13) ===');

  // 6c-1. YouTube Shorts with active Short, inactive sibling Short, div#anchored-panel Comments & left nav
  {
    const { h, body } = createMockDOM('https://www.youtube.com/shorts/ZIA99_OCF7M');
    const navLink = h('a', {}, ['Playlists']);
    const guideNav = h('nav', { id: 'guide-content', 'aria-label': 'YouTube Navigation' }, [
      h('a', {}, ['History']),
      navLink,
      h('a', {}, ['Watch Later']),
      h('a', {}, ['Subscriptions']),
    ]);
    const commentText = h('span', {}, ['If you told me this was a parody of Harry Potter I would totally believe you.']);
    const anchoredPanel = h('div', { id: 'anchored-panel', class: 'anchored-panel style-scope ytd-shorts' }, [
      h('h2', {}, ['Comments']),
      h('span', {}, ['414']),
      h('div', { class: 'comment-item' }, [
        h('a', {}, ['@Celticpie 1888']),
        h('span', { id: 'published-time-text', class: 'published-time-text' }, ['5 hours ago']),
        h('div', { id: 'content-text' }, [commentText]),
        h('span', { id: 'vote-count-middle' }, ['504']),
      ]),
    ]);
    const activeShort = h('ytd-reel-video-renderer', { 'is-active': '' }, [
      h('div', { class: 'metadata' }, [
        h('a', {}, ['@ClippyJr']),
        h('h2', {}, ['How Dumbledore Tricked Gringotts Into Telling the Truth 🎣 #harrypotter']),
      ]),
      h('div', { id: 'actions' }, [
        h('div', {}, ['1.4K']),
        h('div', {}, ['414']),
        h('button', {}, ['Save']),
        h('button', {}, ['Share']),
        h('button', {}, ['Remix']),
      ]),
    ]);
    const inactiveShort = h('ytd-reel-video-renderer', {}, [
      h('h2', {}, ['Off-screen preloaded Short that must never leak into active reading.']),
    ]);
    body.appendChild(guideNav);
    body.appendChild(h('ytd-shorts', { id: 'shorts-container' }, [activeShort, inactiveShort, anchoredPanel]));

    // US-13 Clean Prose preset
    const cleanOut = domMod.extractReadablePageText({ readingProfile: 'clean' });
    assert(cleanOut.text.includes('How Dumbledore Tricked Gringotts'), 'YT Shorts clean: extracts active Short title');
    assert(cleanOut.text.includes('parody of Harry Potter'), 'YT Shorts clean: extracts open #anchored-panel comments');
    assert(!cleanOut.text.includes('Off-screen preloaded Short'), 'YT Shorts clean: skips inactive virtualized Short');
    assert(!cleanOut.text.includes('1.4K') && !cleanOut.text.includes('414') && !cleanOut.text.includes('Save') && !cleanOut.text.includes('Share') && !cleanOut.text.includes('Remix') && !cleanOut.text.includes('5 hours ago') && !cleanOut.text.includes('504'), 'YT Shorts clean: strips action rail buttons, counts & relative timestamps');
    assert(!cleanOut.text.includes('Watch Later') && !cleanOut.text.includes('Subscriptions'), 'YT Shorts clean: excludes left navigation sidebar in whole-page mode');

    // US-13 Social & Comments preset
    const socialOut = domMod.extractReadablePageText({ readingProfile: 'social' });
    assert(socialOut.text.includes('5 hours ago') && socialOut.text.includes('504'), 'YT Shorts social: preserves comment timestamps & vote counts');
    assert(!socialOut.text.includes('Save') && !socialOut.text.includes('Remix'), 'YT Shorts social: still skips <button> UI controls');

    // US-13 Full Accessibility preset
    const a11yOut = domMod.extractReadablePageText({ readingProfile: 'accessibility' });
    assert(a11yOut.text.includes('Save') && a11yOut.text.includes('Share') && a11yOut.text.includes('Remix') && a11yOut.text.includes('1.4K') && a11yOut.text.includes('5 hours ago'), 'YT Shorts accessibility: preserves UI buttons, counters & timestamps');

    // US-12 resolveSectionFromTarget on div#anchored-panel Comments
    const secComments = domMod.resolveSectionFromTarget(commentText);
    assertEq(secComments.element.id, 'anchored-panel', 'US-12 YT Shorts: right-clicking comment resolves div#anchored-panel');
    assertEq(secComments.label, 'Comments', 'US-12 YT Shorts: labels #anchored-panel as Comments');
    const commentsOnly = domMod.extractReadableFromRoot(secComments.element, { readingProfile: 'clean', explicitSection: true });
    assert(commentsOnly.text.includes('parody of Harry Potter') && !commentsOnly.text.includes('Dumbledore Tricked Gringotts'), 'US-12 YT Shorts: Read This Section on Comments reads only Comments');

    // US-12 resolveSectionFromTarget on left navigation sidebar
    const secNav = domMod.resolveSectionFromTarget(navLink);
    assertEq(secNav.element.id, 'guide-content', 'US-12 YT Shorts: right-clicking nav item resolves #guide-content');
    const navOnly = domMod.extractReadableFromRoot(secNav.element, { readingProfile: 'clean', explicitSection: true });
    assert(navOnly.text.includes('History') && navOnly.text.includes('Playlists') && navOnly.text.includes('Watch Later') && navOnly.text.includes('Subscriptions'), 'US-12 YT Shorts: Read This Section on sidebar extracts navigation links cleanly');

    // US-12 detectPageSections on YouTube Shorts
    const ytSections = domMod.detectPageSections(new WeakMap(), { readingProfile: 'clean' });
    const ytLabels = ytSections.map((s) => s.label);
    assert(ytLabels.includes('Short Info') && ytLabels.includes('Comments') && ytSections.some((s) => s.kind === 'nav'), 'US-12 YT Shorts: detectPageSections lists Short Info, Comments & Navigation');
  }

  // 6c-2. Wikipedia section detection + Accessibility figure captions toggle (US-12 & US-13)
  {
    const { h, body } = createMockDOM('https://en.wikipedia.org/wiki/System_dynamics');
    const toc = h('nav', { id: 'vector-toc', class: 'vector-toc' }, [
      h('h2', {}, ['Contents']),
      h('ul', {}, [h('li', {}, ['1 Overview']), h('li', {}, ['2 Applications'])]),
    ]);
    const infoboxCell = h('td', {}, ['Jay Forrester at MIT Sloan School of Management']);
    const infobox = h('table', { class: 'infobox' }, [h('tr', {}, [h('th', {}, ['Founder']), infoboxCell])]);
    const mwBody = h('div', { class: 'mw-parser-output' }, [
      infobox,
      h('figure', {}, [h('figcaption', {}, ['Feedback loop diagram caption explaining reinforcing dynamics.'])]),
      h('p', {}, ['System dynamics is an approach to understanding the nonlinear behavior of complex systems over time.']),
    ]);
    body.appendChild(toc);
    body.appendChild(h('main', {}, [mwBody]));

    const wikiClean = domMod.extractReadablePageText({ readingProfile: 'clean' });
    const wikiA11y = domMod.extractReadablePageText({ readingProfile: 'accessibility' });
    assert(!wikiClean.text.includes('Feedback loop diagram caption'), 'US-13 Wikipedia clean: skips figure caption');
    assert(wikiA11y.text.includes('Feedback loop diagram caption'), 'US-13 Wikipedia accessibility: reads figure caption');

    const wikiSections = domMod.detectPageSections();
    const wikiLabels = wikiSections.map((s) => s.label);
    assert(wikiLabels.includes('Article') && wikiLabels.includes('Contents') && wikiLabels.includes('Infobox'), 'US-12 Wikipedia: detectPageSections finds Article, Contents & Infobox');
    const resolvedInfobox = domMod.resolveSectionFromTarget(infoboxCell);
    assertEq(resolvedInfobox.label, 'Infobox', 'US-12 Wikipedia: right-clicking infobox resolves Infobox section');
  }

  // 6c-3. Reddit & 4chan section detection & target resolution (US-12)
  {
    const { h, body } = createMockDOM('https://www.reddit.com/r/webdev/comments/xyz/sections/');
    const commentNode = h('p', {}, ['This section switcher makes jumping directly to Reddit comments effortless.']);
    const commentTree = h('shreddit-comment-tree', { id: 'comment-tree' }, [commentNode]);
    body.appendChild(h('div', { id: 'left-sidebar-container', role: 'navigation' }, [h('a', {}, ['Home']), h('a', {}, ['Popular Communities'])]));
    body.appendChild(h('main', { id: 'main-content' }, [
      h('shreddit-post', {}, [h('h1', {}, ['Section Switcher Discussion']), h('p', {}, ['Testing section detection across Reddit posts and comments.'])]),
      commentTree,
    ]));
    body.appendChild(h('aside', { id: 'right-sidebar-container' }, [h('p', {}, ['Community rules and web development guidelines.'])]));

    const redditSections = domMod.detectPageSections();
    assert(redditSections.some((s) => s.kind === 'main') && redditSections.some((s) => s.label === 'Comments') && redditSections.some((s) => s.kind === 'nav') && redditSections.some((s) => s.kind === 'sidebar'), 'US-12 Reddit: detectPageSections detects Main, Comments, Navigation & Sidebar');
    const resolvedRedditComment = domMod.resolveSectionFromTarget(commentNode);
    assertEq(resolvedRedditComment.label, 'Comments', 'US-12 Reddit: right-clicking comment resolves Comments tree');
  }

  {
    const { h, body } = createMockDOM('https://boards.4chan.org/a/');
    const thread2Msg = h('blockquote', { class: 'postMessage' }, ['Second thread body specifically about classic hand-drawn mecha anime.']);
    body.appendChild(h('form', { id: 'delform' }, [
      h('div', { class: 'board' }, [
        h('div', { class: 'thread', id: 't1' }, [
          h('span', { class: 'subject' }, ['One Piece']),
          h('blockquote', { class: 'postMessage' }, ['First thread discussing grand line navigation and pacing.']),
        ]),
        h('div', { class: 'thread', id: 't2' }, [
          h('span', { class: 'subject' }, ['Mecha PV2']),
          thread2Msg,
        ]),
      ]),
    ]));

    const chanSections = domMod.detectPageSections();
    const chanLabels = chanSections.map((s) => s.label);
    assert(chanLabels.includes('All Threads') && chanLabels.includes('One Piece') && chanLabels.includes('Mecha PV2'), 'US-12 4chan: detectPageSections lists All Threads plus individual visible threads');
    const resolvedThread2 = domMod.resolveSectionFromTarget(thread2Msg);
    assertEq(resolvedThread2.label, 'Mecha PV2', 'US-12 4chan: right-clicking inside Thread 2 resolves Thread 2');
    const thread2Text = domMod.extractReadableFromRoot(resolvedThread2.element, { explicitSection: true }).text;
    assert(thread2Text.includes('hand-drawn mecha anime') && !thread2Text.includes('grand line navigation'), 'US-12 4chan: Read This Section reads only Thread 2');
  }

  // ==========================================================================
  // Suite 6d: Phase 3b Declarative SITE_RULES Registry & Highlighter Hardening
  // ==========================================================================
  print('\n=== Suite 6d: Phase 3b SITE_RULES Registry & PageHighlighter Hardening ===');

  // 6d-1: Registry integrity & hybrid hostname+path vs DOM-signature matching
  {
    assert(Array.isArray(domMod.SITE_RULES) && domMod.SITE_RULES.length >= 15, 'SITE_RULES exports >= 15 rules');
    const seenIds = new Set();
    for (const rule of domMod.SITE_RULES) {
      assert(rule && typeof rule.id === 'string' && rule.id.length > 0, 'Every SITE_RULES entry has non-empty id');
      assert(!seenIds.has(rule.id), `SITE_RULES id is unique: ${rule.id}`);
      seenIds.add(rule.id);
      assert(typeof rule.label === 'string' && rule.label.length > 0, `SITE_RULES ${rule.id} has non-empty label`);
      assert(rule.match && (typeof rule.match === 'object' || typeof rule.match === 'function'), `SITE_RULES ${rule.id} has match`);
      assertEq(domMod.findSiteRuleById(rule.id), rule, `findSiteRuleById finds ${rule.id}`);
    }

    const matchIds = (url, setupFn) => {
      const { h, body } = createMockDOM(url);
      if (setupFn) setupFn(h, body);
      return domMod.matchSiteRules(document).map((r) => r.id);
    };

    assert(matchIds('https://www.google.com/search?q=test').includes('google-search'), 'Matches google-search by host+path');
    assert(!matchIds('https://www.google.com/maps').includes('google-search'), 'Does not match google-search on /maps');
    assert(matchIds('https://www.bing.com/search?q=test').includes('bing-search'), 'Matches bing-search by host');
    assert(matchIds('https://duckduckgo.com/?q=test').includes('ddg-search'), 'Matches ddg-search by host');
    assert(matchIds('https://search.yahoo.com/search?p=test').includes('yahoo-search'), 'Matches yahoo-search by host');
    const ytShortsIds = matchIds('https://www.youtube.com/shorts/abc123');
    assert(ytShortsIds.includes('youtube-shorts') && ytShortsIds.includes('youtube'), 'Matches both youtube-shorts and youtube on /shorts');

    assert(
      matchIds('https://wiki.internal.local/wiki/Guide', (h, body) => {
        body.appendChild(h('div', { id: 'mw-content-text' }, [h('div', { class: 'mw-parser-output' }, ['Wiki prose'])]));
      }).includes('mediawiki'),
      'Matches mediawiki via DOM signature on custom hostname'
    );
    assert(
      matchIds('https://fiction.local/works/1', (h, body) => {
        body.appendChild(h('div', { id: 'workskin' }, ['Story prose']));
      }).includes('ao3'),
      'Matches ao3 via DOM signature on custom hostname'
    );
    assert(
      matchIds('https://board.local/g/', (h, body) => {
        body.appendChild(h('form', { id: 'delform' }, [h('div', { class: 'board' }, [h('div', { class: 'thread' }, [h('blockquote', { class: 'postMessage' }, ['Hi'])])])]));
      }).includes('4chan'),
      'Matches 4chan via DOM signature on custom hostname'
    );
    assert(
      matchIds('https://news.local/item?id=1', (h, body) => {
        body.appendChild(h('table', { id: 'hnmain' }, [h('tr', { class: 'fatitem' }, ['Post'])]));
      }).includes('hacker-news'),
      'Matches hacker-news via DOM signature on custom hostname'
    );
    assert(
      matchIds('https://forum.local/r/test', (h, body) => {
        body.appendChild(h('div', { id: 'main-content' }, [h('shreddit-post', {}, ['Post'])]));
      }).includes('new-reddit'),
      'Matches new-reddit via DOM signature on custom hostname'
    );
    assert(
      matchIds('https://docs.local/viewer.html', (h, body) => {
        body.appendChild(h('div', { id: 'viewer', class: 'pdfViewer' }, [h('div', { class: 'textLayer' }, ['PDF text'])]));
      }).includes('pdfjs'),
      'Matches pdfjs via DOM signature on custom hostname'
    );
  }

  // 6d-2: Repeated-sentence forward-only advance vs cached backward jump
  {
    const { h, body, highlightsMap } = createMockDOM('https://example.org/repeat');
    const p1 = h('p', { id: 'p1' }, ['Repeated sentence.']);
    const p2 = h('p', { id: 'p2' }, ['Middle sentence.']);
    const p3 = h('p', { id: 'p3' }, ['Repeated sentence.']);
    const article = h('article', {}, [p1, p2, p3]);
    body.appendChild(article);

    const hl = new domMod.PageHighlighter();
    hl.indexRoot(article);

    hl.highlightSentence('Repeated sentence.', true, { index: 0, allowBackward: false });
    assert(p1.contains(highlightsMap.get('voxbridge-spoken')?.range?.startContainer), 'Forward idx 0 hits p1');

    hl.highlightSentence('Middle sentence.', true, { index: 1, allowBackward: false });
    assert(p2.contains(highlightsMap.get('voxbridge-spoken')?.range?.startContainer), 'Forward idx 1 hits p2');

    hl.highlightSentence('Repeated sentence.', true, { index: 2, allowBackward: false });
    assert(p3.contains(highlightsMap.get('voxbridge-spoken')?.range?.startContainer), 'Forward idx 2 hits p3 (does not wrap to p1)');

    hl.highlightSentence('Repeated sentence.', true, { index: 3, allowBackward: false });
    assert(!highlightsMap.has('voxbridge-spoken'), 'Forward idx 3 clears highlight instead of wrapping to earlier match');

    hl.highlightSentence('Repeated sentence.', true, { index: 0, allowBackward: true });
    assert(p1.contains(highlightsMap.get('voxbridge-spoken')?.range?.startContainer), 'Backward jump idx 0 returns to cached p1');

    hl.destroy();
  }

  // 6d-3: Binary-search resolveOffset() across 60 text nodes
  {
    const { h, body } = createMockDOM('https://example.org/many-nodes');
    const nodes = [];
    const article = h('article', {}, []);
    for (let i = 0; i < 60; i++) {
      const p = h('p', {}, [`Chunk${String(i).padStart(2, '0')}word`]);
      nodes.push(p.childNodes[0]);
      article.appendChild(p);
    }
    body.appendChild(article);

    const hl = new domMod.PageHighlighter();
    hl.indexRoot(article);
    assertEq(hl.textIndex.length, 60, 'Indexed all 60 text nodes');

    const first = hl.textIndex[0];
    const mid = hl.textIndex[29];
    const last = hl.textIndex[59];
    assertEq(hl.resolveOffset(first.start, false).node, nodes[0], 'resolveOffset start hits first node');
    assertEq(hl.resolveOffset(mid.start + 3, false).node, nodes[29], 'resolveOffset mid hits node 29');
    assertEq(hl.resolveOffset(mid.start + 3, false).offset, 3, 'resolveOffset mid returns exact offset');
    assertEq(hl.resolveOffset(last.end, true).node, nodes[59], 'resolveOffset end hits last node');
    assertEq(hl.resolveOffset(last.end, true).offset, last.rawLength, 'resolveOffset end returns rawLength');
    // Gap offset between node 29 end and node 30 start (if separated by space)
    if (hl.textIndex[30].start > mid.end) {
      const gap = mid.end;
      assertEq(hl.resolveOffset(gap, false).node, nodes[30], 'resolveOffset gap start snaps forward to next node');
      assertEq(hl.resolveOffset(gap, true).node, nodes[29], 'resolveOffset gap end snaps back to previous node');
    }
    hl.destroy();
  }

  // 6d-4 & 6d-5: Lazy MutationObserver re-index + shadow/document style cleanup on destroy()
  {
    const prevMO = globalThis.MutationObserver;
    const observers = [];
    globalThis.MutationObserver = class MockMutationObserver {
      constructor(cb) {
        this.cb = cb;
        this.targets = [];
        this.disconnected = false;
        observers.push(this);
      }
      observe(target) { this.targets.push(target); }
      disconnect() { this.disconnected = true; }
      emit(records) { this.cb(records); }
    };

    try {
      const { h, body, highlightsMap } = createMockDOM('https://example.org/mutation');
      const host = h('div', { id: 'shadow-host' }, []);
      const sr = host.attachShadow();
      const dynamicP = h('p', { id: 'dyn' }, ['Original placeholder text.']);
      sr.appendChild(dynamicP);
      const playerHost = h('div', { id: 'voxbridge-player-host' }, []);
      const playerChild = h('div', {}, ['HUD status']);
      playerHost.appendChild(playerChild);
      body.appendChild(host);
      body.appendChild(playerHost);

      const hl = new domMod.PageHighlighter();
      hl.indexRoot(body);

      assert(Boolean(document.head.querySelector('#voxbridge-highlight-style')), 'Injects style into document.head');
      assert(Boolean(sr.querySelector('#voxbridge-highlight-style')), 'Injects style into open shadowRoot');
      assertEq(observers.length, 1, 'Creates a single shared MutationObserver');
      assert(observers[0].targets.includes(body) && observers[0].targets.includes(sr), 'Observes both root and open shadowRoot');

      // Mutating inside #voxbridge-player-host must be ignored
      observers[0].emit([{ type: 'characterData', target: playerChild, addedNodes: [], removedNodes: [] }]);
      assertEq(hl.indexDirty, false, 'Mutation inside #voxbridge-player-host leaves indexDirty false');

      // Appending #voxbridge-player-host into body must also be ignored
      observers[0].emit([{ type: 'childList', target: body, addedNodes: [playerHost], removedNodes: [] }]);
      assertEq(hl.indexDirty, false, 'Adding #voxbridge-player-host leaves indexDirty false');

      // Replacing text inside observed shadowRoot marks indexDirty true and re-indexes lazily
      dynamicP.textContent = 'Mutated sentence ready for highlighting.';
      observers[0].emit([{ type: 'childList', target: sr, addedNodes: [dynamicP], removedNodes: [] }]);
      assertEq(hl.indexDirty, true, 'Mutation inside shadowRoot sets indexDirty true');

      hl.highlightSentence('Mutated sentence ready for highlighting.', true, { index: 0, allowBackward: false });
      assertEq(hl.indexDirty, false, 'highlightSentence lazily re-indexes and clears indexDirty');
      assert(dynamicP.contains(highlightsMap.get('voxbridge-spoken')?.range?.startContainer), 'Lazy re-index matches mutated shadow text');

      hl.destroy();
      assertEq(observers[0].disconnected, true, 'destroy() disconnects MutationObserver');
      assert(!document.head.querySelector('#voxbridge-highlight-style'), 'destroy() removes document.head highlight style');
      assert(!sr.querySelector('#voxbridge-highlight-style'), 'destroy() removes shadowRoot highlight style');
      assert(!highlightsMap.has('voxbridge-spoken'), 'destroy() clears CSS.highlights');
    } finally {
      if (prevMO === undefined) delete globalThis.MutationObserver;
      else globalThis.MutationObserver = prevMO;
    }
  }

  print('  PASS: DOM extraction, highlighting, section switcher, SITE_RULES & highlighter hardening verified');
}

// ============================================================================
// Suite 7: HTTP Provider Adapters (Voicebox, OpenAI-Compat, Custom HTTP)
// ============================================================================
async function testProvidersSuite() {
  print('\n=== Suite 7: Provider HTTP Adapters (Mocked Fetch) ===');
  const requests = [];
  const makeResp = (status, body, contentType = 'application/json') => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? contentType : null) },
    async json() { return typeof body === 'string' ? JSON.parse(body) : body; },
    async text() { return typeof body === 'string' ? body : JSON.stringify(body); },
    async arrayBuffer() {
      const str = typeof body === 'string' ? body : 'AUDIOBYTES';
      const buf = new Uint8Array(str.length);
      for (let i = 0; i < str.length; i++) buf[i] = str.charCodeAt(i);
      return buf.buffer;
    },
  });

  globalThis.fetch = async (url, opts = {}) => {
    requests.push({ url, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body });
    if (url.endsWith('/health')) return makeResp(200, { gpu: 'mps', model_loaded: true });
    if (url.endsWith('/profiles')) return makeResp(200, [{ id: 'p1', name: 'Narrator', language: 'en' }]);
    if (url.endsWith('/models')) {
      if (url.includes('api.openai.com')) {
        return makeResp(200, { data: [{ id: 'gpt-4o-mini-tts' }, { id: 'whisper-1' }, { id: 'tts-1' }] });
      }
      if (url.includes('17493')) {
        return makeResp(200, { data: [{ id: 'qwen_voice_design' }, { id: 'whisper-large' }, { id: 'tts-1' }] });
      }
      return makeResp(200, [{ id: 'kokoro' }, { id: 'whisper-small' }, { id: 'kokoro' }]);
    }
    if (url.endsWith('/generate')) return makeResp(200, { generation_id: 'gen-42' });
    if (url.endsWith('/audio/gen-42')) return makeResp(200, 'RIFFWAVE', 'audio/wav');
    if (url.endsWith('/speak')) return makeResp(200, { ok: true });
    if (url.endsWith('/v1/audio/speech')) return makeResp(200, 'MP3DATA', 'audio/mpeg');
    if (url.includes('/custom-tts')) return makeResp(200, { data: { b64: 'data:audio/wav;base64,QUJD' } });
    return makeResp(404, 'Not found', 'text/plain');
  };

  // Ensure timers exist for AbortController timeouts inside providers
  const vb = new Function(
    stripEsm('src/shared/browser-api.js') + '\n' +
    stripEsm('src/providers/voicebox.js') + '\n' +
    'return { testVoicebox, listVoiceboxVoices, listVoiceboxModels, synthesizeVoicebox, handoffVoiceboxSpeak };'
  )();

  const vbProv = { baseUrl: 'http://127.0.0.1:17493', language: 'en', defaultModel: 'qwen3-tts' };
  const health = await vb.testVoicebox(vbProv);
  assert(health.ok && health.message.includes('mps'), 'Voicebox /health check succeeds (got: ' + JSON.stringify(health) + ')');
  const profiles = await vb.listVoiceboxVoices(vbProv);
  assertEq(profiles[0]?.id, 'p1', 'Voicebox /profiles parses voice IDs');
  const vbModels = await vb.listVoiceboxModels(vbProv);
  assertEq(vbModels.join(','), 'qwen_voice_design,tts-1', 'Voicebox /v1/models excludes whisper models');
  const gen = await vb.synthesizeVoicebox(vbProv, { voice: 'p1', speed: 1.0 }, 'Hello');
  assertEq(gen.mimeType, 'audio/wav', 'Voicebox two-step /generate -> /audio/{id} returns audio/wav');
  assertEq(atob(gen.audioBase64), 'RIFFWAVE', 'Voicebox audio payload decodes cleanly');
  const handoff = await vb.handoffVoiceboxSpeak(vbProv, { voice: 'p1' }, 'Read on desktop');
  assert(handoff.ok, 'Voicebox /speak desktop hand-off succeeds');

  const savedFetch = globalThis.fetch;
  const savedTimer = globalThis.setTimeout;
  try {
    let posts = 0, gets = 0, status = 404;
    globalThis.setTimeout = fn => Promise.resolve().then(fn);
    globalThis.fetch = async url => {
      if (url.endsWith('/generate')) {
        posts++;
        return makeResp(200, { id: 'queued', status: 'generating' });
      }
      return ++gets === 1 ? makeResp(status, '') : makeResp(200, 'READY', 'audio/wav');
    };
    const synth = signal => vb.synthesizeVoicebox(vbProv, { voice: 'p1' }, 'Hello', signal);
    assertEq(atob((await synth()).audioBase64), 'READY', 'Queued Voicebox audio retries temporary 404');
    assert(posts === 1 && gets === 2, 'Audio polling never repeats generation');
    gets = 0;
    status = 401;
    assert(await synth().then(() => false, e => e.message.includes('401')) && gets === 1, 'No retry on authorization error');
    gets = 0;
    status = 404;
    assert(await synth({ aborted: true }).then(() => false, () => true) && gets === 1, 'Cancellation stops queued audio retrieval');
  } finally {
    globalThis.fetch = savedFetch;
    globalThis.setTimeout = savedTimer;
  }

  {
    const fields = {};
    const doc = { getElementById: id => fields[id] || (fields[id] = { disabled: true }) };
    function Option(text, value) { Object.assign(this, { text, value, dataset: {} }); }
    const select = id => ({
      id, addEventListener() {}, replaceChildren() { this.options = []; },
      add(option) { this.options.push(option); },
      get selectedOptions() { return this.options.filter(o => o.selected); },
      set value(v) { this.options.forEach(o => o.selected = false); this.options.find(o => o.value === v).selected = true; },
      get value() { return this.selectedOptions[0].value; }
    });
    const voice = select('pf-voice'), model = select('pf-model');
    const presets = [{ providerId: 'local', model: 'mine' }];
    const pc = new Function(
      stripEsm('src/options/preset-choices.js') + '\n' +
      'return { fillChoices, fillModels, choiceValue, syncCustom, voiceLabel };'
    )();
    pc.fillModels({ id: 'cloud', type: 'openai_compat', baseUrl: 'https://api.openai.com/v1' }, '', [], true, { select: model, presets, doc, OptionCtor: Option });
    assert(model.options.some(o => o.value === 'tts-1'), 'US-20 OpenAI offers tts-1 without fetching models');
    pc.fillModels({ id: 'local', type: 'voicebox', useOpenAICompat: true }, '', [], true, { select: model, presets, doc, OptionCtor: Option });
    assert(model.options.some(o => o.value === 'tts-1') && model.options.some(o => o.value === 'mine'), 'US-20 compatible and saved model IDs');
    assertEq(pc.choiceValue(model, doc), '', 'US-20 provider default preserved');
    model.options.forEach(o => o.selected = !!o.dataset.manual);
    pc.syncCustom(model, doc);
    fields['pf-model-custom'].value = ' custom-id ';
    assertEq(pc.choiceValue(model, doc), 'custom-id', 'US-20 manual model entry');
    pc.fillModels({ id: 'other' }, 'legacy', [], true, { select: model, presets, doc, OptionCtor: Option });
    assert(model.value === 'legacy' && !model.options.some(o => o.value === 'mine'), 'US-20 preserve unknown ID and isolate providers');
    const names = [{ id: 'a', name: 'First' }, { id: 'b', name: 'Second' }];
    pc.fillChoices(voice, names, 'b', 'Provider default', true, { isVoice: true, doc, OptionCtor: Option });
    assert(voice.selectedOptions[0].text === 'Second' && pc.choiceValue(voice, doc) === 'b', 'US-21 show name and save ID');
    voice.value = 'a';
    pc.fillChoices(voice, names.slice(1), pc.choiceValue(voice, doc), 'Provider default', false, { isVoice: true, doc, OptionCtor: Option });
    assert(voice.value === 'a' && voice.selectedOptions[0].text.includes('Unlisted'), 'US-21 refresh preserves missing selection');
  }

  const oa = new Function(
    stripEsm('src/shared/browser-api.js') + '\n' +
    stripEsm('src/shared/constants.js') + '\n' +
    stripEsm('src/providers/openai-compat.js') + '\n' +
    'return { synthesizeOpenAICompat, listOpenAICompatModels };'
  )();
  const openAiModels = await oa.listOpenAICompatModels({ baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' });
  assertEq(openAiModels.join(','), 'gpt-4o-mini-tts,tts-1', 'OpenAI /models {data} filters to tts models');
  const localArrayModels = await oa.listOpenAICompatModels({ baseUrl: 'http://127.0.0.1:8880' });
  assertEq(localArrayModels.join(','), 'kokoro', 'Local /models top-level array excludes whisper and deduplicates');
  const oaRes = await oa.synthesizeOpenAICompat(
    { baseUrl: 'http://127.0.0.1:8880', apiKey: 'sk-test', responseFormat: 'mp3' },
    { voice: 'af_heart', model: 'kokoro', speed: 1.25 },
    'Testing OpenAI compat'
  );
  assertEq(oaRes.mimeType, 'audio/mpeg', 'OpenAI-compat returns audio/mpeg');
  const lastOaReq = requests.find((r) => r.url === 'http://127.0.0.1:8880/v1/audio/speech');
  assert(Boolean(lastOaReq) && lastOaReq.headers.Authorization === 'Bearer sk-test', 'OpenAI-compat appends /v1/audio/speech and Bearer token');

  const ch = new Function(
    stripEsm('src/shared/browser-api.js') + '\n' +
    stripEsm('src/providers/custom-http.js') + '\n' +
    'return { synthesizeCustomHttp };'
  )();
  const chRes = await ch.synthesizeCustomHttp(
    {
      baseUrl: 'http://127.0.0.1:9000/custom-tts',
      method: 'POST',
      responseMode: 'json_base64',
      responsePath: 'data.b64',
      responseMime: 'audio/wav',
      bodyTemplate: '{"msg": "{{text}}", "v": "{{voice}}", "s": {{speed}}}',
    },
    { voice: 'bella', speed: 1.1 },
    'Line "quoted"'
  );
  assertEq(chRes.audioBase64, 'QUJD', 'Custom HTTP strips data-URI prefix from json_base64 response');
  const chReq = requests.find((r) => r.url.includes('/custom-tts'));
  assertEq(JSON.parse(chReq.body).msg, 'Line "quoted"', 'Custom HTTP properly JSON-escapes quotes in {{text}}');

  print('  PASS: Voicebox, OpenAI-compatible, and Custom HTTP adapters verified');
}

// ============================================================================
// Suite 8: US-14 Android Firefox Support, MediaSession Controls & Touch UX
// ============================================================================
async function testAndroidMobileSuite() {
  print('\n=== Suite 8: US-14 Android Firefox, MediaSession & Touch UX ===');
  const prevBrowser = globalThis.browser;
  const prevChrome = globalThis.chrome;
  const prevUrl = globalThis.URL;
  const prevMediaMetadata = globalThis.MediaMetadata;
  const prevNavigator = globalThis.navigator;
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;

  try {
    // 8a: background/index.js safely handles missing ext.contextMenus (Firefox for Android)
    globalThis.browser = {
      runtime: {
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
        onMessage: { addListener: () => {} },
        openOptionsPage: () => {},
      },
      storage: {
        local: {
          get: async () => ({}),
          set: async () => {},
        },
        onChanged: { addListener: () => {} },
      },
      tabs: {
        query: async () => [],
        sendMessage: async () => ({}),
      },
    };
    let bgErr = null;
    try {
      const bgMod = new Function(
        stripEsm('src/shared/browser-api.js') + '\n' +
        stripEsm('src/shared/constants.js') + '\n' +
        'const console = { error: () => {}, warn: () => {}, log: () => {} };\n' +
        'const loadConfig = async () => createDefaultConfig();\n' +
        'const saveConfig = async (c) => c;\n' +
        'const resolvePresetAndProvider = () => ({ preset: null, provider: null });\n' +
        'const testProviderConnection = async () => ({ ok: true });\n' +
        'const listProviderVoices = async () => [];\n' +
        'const listProviderModels = async () => [];\n' +
        'const synthesizeWithProvider = async () => ({ ok: true });\n' +
        'const cancelProviderSynthesis = () => {};\n' +
        'const triggerVoiceboxHandoff = async () => ({ ok: true });\n' +
        stripEsm('src/background/index.js') + '\n' +
        'return { createMenuItem, removeAllMenus, rebuildContextMenus };'
      )();
      await bgMod.createMenuItem({ id: 'x', title: 'X' });
      await bgMod.removeAllMenus();
      await bgMod.rebuildContextMenus();
    } catch (err) {
      bgErr = err;
    }
    assertEq(bgErr, null, 'US-14: background/index.js loads & runs safely when ext.contextMenus is missing');

    // 8b: Tailscale/LAN requestHostPermission strips port & calls Promise-only browser.permissions.request with 1 arg
    if (typeof globalThis.URL !== 'function') {
      globalThis.URL = class MockURL {
        constructor(raw) {
          const m = String(raw).match(/^(https?:)\/\/(\[[^\]]+\]|[^/:?#]+)(?::\d+)?(?:[/?#]|$)/i);
          if (!m) throw new Error('Invalid URL: ' + raw);
          this.protocol = m[1].toLowerCase();
          this.hostname = m[2].toLowerCase();
        }
      };
    }
    const permCalls = [];
    let containsAnswer = true;
    globalThis.browser = {
      permissions: {
        request(opts) {
          if (arguments.length > 1) {
            throw new Error('Firefox Promise-only permissions.request called with callback arg');
          }
          permCalls.push(opts);
          return Promise.resolve(true);
        },
        contains: () => Promise.resolve(containsAnswer),
      },
    };
    const apiWithPerm = new Function(
      stripEsm('src/shared/browser-api.js') + '\n' +
      'return { requestHostPermission, hasHostPermission };'
    )();
    const tailscaleOk = await apiWithPerm.requestHostPermission('http://100.64.1.2:8880/v1');
    assertEq(tailscaleOk, true, 'US-14: Tailscale URL requestHostPermission resolves true');
    assertEq(permCalls.length, 1, 'US-14: Tailscale URL triggers permissions.request once');
    assertEq(permCalls[0]?.origins?.[0], 'http://100.64.1.2/*', 'US-14: match pattern strips port number (:8880)');

    const localOk = await apiWithPerm.requestHostPermission('http://127.0.0.1:8880/v1');
    assertEq(localOk, true, 'US-14: localhost URL requestHostPermission resolves true');
    assertEq(permCalls.length, 1, 'US-14: localhost skips optional permissions.request');

    assertEq(await apiWithPerm.hasHostPermission('http://127.0.0.1:19999'), true, 'hasHostPermission allows custom-port localhost without prompting');
    containsAnswer = true;
    assertEq(await apiWithPerm.hasHostPermission('http://100.64.1.2:17493'), true, 'hasHostPermission returns true for granted Tailscale host');
    containsAnswer = false;
    assertEq(await apiWithPerm.hasHostPermission('http://10.0.0.5:17493'), false, 'hasHostPermission returns false for ungranted LAN host');
    assertEq(permCalls.length, 1, 'hasHostPermission never triggers permissions.request');

    globalThis.browser = {};
    const apiNoPerm = new Function(
      stripEsm('src/shared/browser-api.js') + '\n' +
      'return { requestHostPermission };'
    )();
    const noPermOk = await apiNoPerm.requestHostPermission('http://100.64.1.2:8880/v1');
    assertEq(noPermOk, true, 'US-14: missing permissions.request resolves true gracefully');

    // 8c: AudioQueue navigator.mediaSession lifecycle & lock-screen handlers
    delete globalThis.browser;
    const msHandlers = {};
    const msState = { playbackState: 'none', metadata: null };
    globalThis.MediaMetadata = class MockMediaMetadata {
      constructor(init) {
        Object.assign(this, init);
      }
    };
    globalThis.document = { title: 'Mobile Test Article' };
    globalThis.navigator = {
      userAgent: 'Firefox/130 Android',
      mediaSession: {
        get playbackState() { return msState.playbackState; },
        set playbackState(v) { msState.playbackState = v; },
        get metadata() { return msState.metadata; },
        set metadata(v) { msState.metadata = v; },
        setActionHandler(action, fn) {
          msHandlers[action] = fn;
        },
      },
    };

    let resolveFirstSynth = null;
    let synthCount = 0;
    globalThis.chrome = {
      runtime: {
        sendMessage: (msg, cb) => {
          if (msg.type === 'VOXBRIDGE_KOKORO_CANCEL') {
            cb && cb({ ok: true });
            return;
          }
          synthCount++;
          if (synthCount === 1) {
            new Promise((r) => { resolveFirstSynth = r; }).then((res) => cb && cb(res));
            return;
          }
          Promise.resolve({ ok: true, audioBase64: btoa('ok'), mimeType: 'audio/wav', generatedSpeed: 1.0 })
            .then((res) => cb && cb(res));
        },
      },
    };

    const aqMod = new Function(
      stripEsm('src/shared/browser-api.js') + '\n' +
      stripEsm('src/shared/constants.js') + '\n' +
      stripEsm('src/shared/text-processing.js') + '\n' +
      stripEsm('src/content/playback-config.js') + '\n' +
      stripEsm('src/content/route-watcher.js') + '\n' +
      stripEsm('src/content/media-session.js') + '\n' +
      stripEsm('src/content/audio-output.js') + '\n' +
      stripEsm('src/content/audio-queue.js') + '\n' +
      'return { AudioQueue, createDefaultConfig };'
    )();
    const q = new aqMod.AudioQueue({});
    let holdResolve = null;
    let markFirstPlaying = null;
    const firstPlaying = new Promise((r) => { markFirstPlaying = r; });
    q.playAudioPayload = () => {
      if (markFirstPlaying) {
        markFirstPlaying();
        markFirstPlaying = null;
      }
      return new Promise((r) => { holdResolve = r; });
    };
    const cfg = aqMod.createDefaultConfig();
    cfg.presets.find((p) => p.id === 'preset-kokoro-browser').prefetchCount = 0;

    q.start('First mobile sentence. Second mobile sentence.', {
      config: cfg,
      presetId: 'preset-kokoro-browser',
    });
    await Promise.resolve();
    assertEq(q.status, 'loading', 'US-14: Queue enters loading before MediaSession resolves');
    assertEq(msState.playbackState, 'paused', 'US-14: MediaSession playbackState is paused while loading');
    assertEq(typeof msHandlers.play, 'function', 'US-14: MediaSession play handler registered');
    assertEq(typeof msHandlers.pause, 'function', 'US-14: MediaSession pause handler registered');
    assertEq(typeof msHandlers.previoustrack, 'function', 'US-14: MediaSession previoustrack handler registered');
    assertEq(typeof msHandlers.nexttrack, 'function', 'US-14: MediaSession nexttrack handler registered');
    assertEq(typeof msHandlers.stop, 'function', 'US-14: MediaSession stop handler registered');
    assertEq(msState.metadata?.title, 'Mobile Test Article', 'US-14: MediaMetadata title uses page title');
    assertEq(msState.metadata?.album, 'Chunk 1 / 2', 'US-14: MediaMetadata album tracks Chunk 1 / 2');

    resolveFirstSynth({ ok: true, audioBase64: btoa('chunk0'), mimeType: 'audio/wav', generatedSpeed: 1.0 });
    await firstPlaying;
    assertEq(q.status, 'playing', 'US-14: Queue transitions to playing');
    assertEq(msState.playbackState, 'playing', 'US-14: MediaSession playbackState syncs to playing');
    assert(Boolean(msState.metadata?.artist), 'US-14: MediaMetadata artist populated with preset name');

    msHandlers.pause();
    assertEq(q.status, 'paused', 'US-14: MediaSession pause handler pauses queue');
    assertEq(msState.playbackState, 'paused', 'US-14: MediaSession playbackState updates to paused');

    msHandlers.play();
    await Promise.resolve();
    await Promise.resolve();
    assertEq(q.status, 'playing', 'US-14: MediaSession play handler resumes queue');
    assertEq(msState.playbackState, 'playing', 'US-14: MediaSession playbackState returns to playing');

    msHandlers.nexttrack();
    globalThis.__flushTimers();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assertEq(q.currentIndex, 1, 'US-14: MediaSession nexttrack advances to chunk 1');
    assertEq(msState.metadata?.album, 'Chunk 2 / 2', 'US-14: MediaMetadata album updates to Chunk 2 / 2');

    msHandlers.previoustrack();
    globalThis.__flushTimers();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assertEq(q.currentIndex, 0, 'US-14: MediaSession previoustrack returns to chunk 0');

    msHandlers.stop();
    assertEq(q.status, 'idle', 'US-14: MediaSession stop resets queue to idle');
    assertEq(msState.playbackState, 'none', 'US-14: stop() resets MediaSession playbackState to none');
    assertEq(msState.metadata, null, 'US-14: stop() clears MediaSession metadata');
    assertEq(msHandlers.play, null, 'US-14: stop() clears play handler');
    assertEq(msHandlers.pause, null, 'US-14: stop() clears pause handler');
    assertEq(msHandlers.previoustrack, null, 'US-14: stop() clears previoustrack handler');
    assertEq(msHandlers.nexttrack, null, 'US-14: stop() clears nexttrack handler');
    assertEq(msHandlers.stop, null, 'US-14: stop() clears stop handler');

    q.start('Fresh sentence after stop.', { config: cfg, presetId: 'preset-kokoro-browser' });
    await Promise.resolve();
    assertEq(typeof msHandlers.stop, 'function', 'US-14: handlers re-register on new session');
    q.invalidateForRouteChange();
    assertEq(q.status, 'stale', 'US-14: invalidateForRouteChange marks queue stale');
    assertEq(msState.playbackState, 'none', 'US-14: invalidateForRouteChange resets playbackState to none');
    assertEq(msState.metadata, null, 'US-14: invalidateForRouteChange clears metadata');
    assertEq(msHandlers.play, null, 'US-14: invalidateForRouteChange clears play handler');
    assertEq(msHandlers.stop, null, 'US-14: invalidateForRouteChange clears stop handler');
    if (holdResolve) holdResolve();

    // 8d: Touch CSS, drag clamping & touch-safe Section Switcher chips
    const playerUiSrc = read(ROOT + '/src/content/player-assets.js');
    const popupCssSrc = read(ROOT + '/src/popup/popup.css');
    assert(/\.vb-header\s*\{[^}]*touch-action:\s*none;/s.test(playerUiSrc), 'US-14: .vb-header sets touch-action: none');
    assert(playerUiSrc.includes('@media (max-width: 480px)'), 'US-14: player-assets.js (PLAYER_CSS) includes mobile responsive breakpoint');
    assert(popupCssSrc.includes('max-width: 100vw'), 'US-14: popup.css includes max-width: 100vw');
    assert(popupCssSrc.includes('box-sizing: border-box'), 'US-14: popup.css includes box-sizing: border-box');

    globalThis.window = { innerWidth: 360, innerHeight: 740 };
    const makeEl = () => {
      const listeners = {};
      return {
        style: {},
        className: '',
        dataset: {},
        children: [],
        textContent: '',
        title: '',
        classList: {
          add() {},
          remove() {},
          toggle() {},
        },
        addEventListener(ev, fn) {
          (listeners[ev] = listeners[ev] || []).push(fn);
        },
        dispatch(ev, arg = {}) {
          for (const fn of (listeners[ev] || [])) fn(arg);
        },
        appendChild(c) { this.children.push(c); },
        set innerHTML(_v) { this.children = []; },
        setPointerCapture() {},
        releasePointerCapture() {},
        getBoundingClientRect() { return { left: 8, top: 500, width: 344, height: 180 }; },
      };
    };
    globalThis.document = { createElement: () => makeEl() };
    const uiMod = new Function(stripEsm('src/content/player-assets.js') + '\n' + stripEsm('src/content/player-ui.js') + '\nreturn { FloatingPlayerUI };')();
    const hoverCalls = [];
    let leaveCalls = 0;
    let selectedSec = null;
    const ui = new uiMod.FloatingPlayerUI({
      onHoverSection: (id) => hoverCalls.push(id),
      onLeaveSection: () => { leaveCalls++; },
      onSelectSection: (id) => { selectedSec = id; },
    });
    ui.host = makeEl();
    ui.els = {
      header: makeEl(),
      sectionBar: makeEl(),
      sectionLabel: makeEl(),
      sectionChips: makeEl(),
    };
    ui.applyCornerPosition(ui.host, 'bottom-right');
    assertEq(ui.host.style.left, '8px', 'US-14: narrow viewport positions player 8px from left');
    assertEq(ui.host.style.bottom, '8px', 'US-14: narrow viewport positions player 8px from bottom');

    ui.enableDragging();
    ui.els.header.dispatch('pointerdown', { pointerId: 1, clientX: 50, clientY: 510, target: { closest: () => null } });
    ui.els.header.dispatch('pointermove', { pointerId: 1, clientX: 350, clientY: 510 });
    ui.els.header.dispatch('pointerup', { pointerId: 1 });
    assertEq(ui.host.style.left, '8px', 'US-14: drag clamps horizontally using actual player width on 360px screen');

    ui.setSections([{ id: 'sec-comments', label: 'Comments' }], 'sec-main', 'Main');
    const chip = ui.els.sectionChips.children[0];
    let blurred = false;
    chip.blur = () => { blurred = true; };
    chip.dispatch('pointerdown', { pointerType: 'touch' });
    chip.dispatch('pointerenter', { pointerType: 'touch' });
    chip.dispatch('focus');
    chip.dispatch('click');
    assertEq(hoverCalls.length, 0, 'US-14: touch tap on section chip does not trigger stuck hover overlay');
    assert(leaveCalls >= 2, 'US-14: touch tap clears any section overlay');
    assertEq(selectedSec, 'sec-comments', 'US-14: touch tap still selects the section');
    assertEq(blurred, true, 'US-14: touch tap blurs section chip');

    assert(/\.vb-notice\s*\{[^}]*user-select:\s*text;/s.test(playerUiSrc), 'DR-014: .vb-notice allows text selection');
    assert(playerUiSrc.includes('max-height: calc(100dvh - 24px)'), 'DR-014: .vb-shell clamps height to viewport');
    assert(/\.vb-body\s*\{[^}]*overflow-y:\s*auto;/s.test(playerUiSrc), 'DR-014: .vb-body scrolls when viewport is short');

    chip.dispatch('pointerenter', { pointerType: 'mouse' });
    assertEq(hoverCalls[0], 'sec-comments', 'US-14: mouse hover still triggers section overlay');

    // DR-014: container-scoped transcript scroll & manual scroll respect + viewport resize clamp
    let scrollIntoViewCalls = 0;
    const txItems = [0, 1, 2, 3, 4].map((i) => {
      const item = {
        offsetTop: i * 40,
        offsetHeight: 40,
        dataset: { index: String(i) },
        className: 'vb-transcript-item',
        _current: false,
        listeners: {},
        addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
        scrollIntoView() { scrollIntoViewCalls++; },
      };
      item.classList = {
        toggle(cls, force) {
          if (cls === 'current') item._current = Boolean(force);
        },
      };
      return item;
    });
    const txContainer = {
      scrollTop: 0,
      clientHeight: 80,
      children: [],
      listeners: {},
      addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
      dispatch(ev) { for (const fn of (this.listeners[ev] || [])) fn(); },
      appendChild(el) { this.children.push(el); },
      querySelectorAll() { return txItems; },
      querySelector(sel) {
        if (sel.includes('.current')) return txItems.find((it) => it._current) || null;
        return null;
      },
    };
    ui.els = {
      ...ui.els,
      title: makeEl(),
      sub: makeEl(),
      wave: makeEl(),
      btnPlay: makeEl(),
      btnStop: makeEl(),
      btnPrev: makeEl(),
      btnNext: makeEl(),
      btnRefresh: makeEl(),
      btnSettings: makeEl(),
      btnClose: makeEl(),
      btnList: makeEl(),
      statusLabel: makeEl(),
      counter: makeEl(),
      progress: makeEl(),
      sentence: makeEl(),
      speedSelect: makeEl(),
      presetSelect: { options: [], appendChild() {}, addEventListener() {}, value: '' },
      chunkModeSelect: makeEl(),
      transcript: txContainer,
    };
    ui.bindEvents();
    ui.transcriptOpen = true;
    ui.lastSentenceCount = '5:S0';
    ui.update({ status: 'playing', currentIndex: 4, total: 5, sentences: ['S0', 'S1', 'S2', 'S3', 'S4'] });
    assertEq(scrollIntoViewCalls, 0, 'DR-014: transcript auto-scroll never calls scrollIntoView()');
    assertEq(txContainer.scrollTop, 120, 'DR-014: transcript auto-scroll scrolls container to keep active item visible');

    // User manually scrolls back to Row 1 while playback advances
    txContainer.scrollTop = 0;
    txContainer.dispatch('scroll');
    assertEq(ui.userScrolledTranscript, true, 'DR-014: scrolling active item out of view marks userScrolledTranscript');
    ui.update({ status: 'playing', currentIndex: 3, total: 5, sentences: ['S0', 'S1', 'S2', 'S3', 'S4'] });
    assertEq(txContainer.scrollTop, 0, 'DR-014: advancing playback does not yank transcript away from Row 1');

    // Clicking a transcript row clears userScrolledTranscript
    txContainer.innerHTML = '';
    ui.lastSentenceCount = '';
    ui.update({ status: 'playing', currentIndex: 0, total: 1, sentences: ['S0'] });
    txContainer.children[0].dispatch('click');
    assertEq(ui.userScrolledTranscript, false, 'DR-014: clicking transcript item re-enables auto-scroll');

    // Resize clamp keeps dragged host visible when viewport shrinks (e.g. docked DevTools)
    ui.host.style.left = '100px';
    ui.host.style.top = '500px';
    globalThis.window.innerHeight = 320;
    globalThis.window.innerWidth = 360;
    ui.clampToViewport();
    assertEq(ui.host.style.top, '252px', 'DR-014: clampToViewport pulls dragged player into shorter viewport');
    assertEq(ui.host.style.left, '8px', 'DR-014: clampToViewport clamps horizontal position on narrow resize');

    print('  PASS: US-14 contextMenus guards, LAN permissions, MediaSession & touch UX verified');
  } finally {
    if (prevBrowser === undefined) delete globalThis.browser; else globalThis.browser = prevBrowser;
    if (prevChrome === undefined) delete globalThis.chrome; else globalThis.chrome = prevChrome;
    if (prevUrl === undefined) delete globalThis.URL; else globalThis.URL = prevUrl;
    if (prevMediaMetadata === undefined) delete globalThis.MediaMetadata; else globalThis.MediaMetadata = prevMediaMetadata;
    if (prevNavigator === undefined) delete globalThis.navigator; else globalThis.navigator = prevNavigator;
    if (prevDocument === undefined) delete globalThis.document; else globalThis.document = prevDocument;
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
  }
}

async function testPhase0SecuritySuite() {
  print('\n=== Suite 9: Phase 0 Security, HTTP Abort/Timeout & Targeted Progress ===');
  const prevBrowser = globalThis.browser;
  const prevChrome = globalThis.chrome;
  const prevFetch = globalThis.fetch;

  try {
    // 9a: H1 — storage redaction & URL sanitization + background sender policy
    let storedData = {};
    const tabMessages = [];
    let onMessageListener = null;

    globalThis.chrome = {
      runtime: {
        id: 'voxbridge-ext-id',
        getURL: (p = '') => 'chrome-extension://voxbridge-ext-id/' + p,
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
        onMessage: { addListener: (fn) => { onMessageListener = fn; } },
        openOptionsPage: () => {},
      },
      storage: {
        local: {
          get: (_k, cb) => cb && cb(storedData),
          set: (obj, cb) => { Object.assign(storedData, obj); cb && cb(); },
        },
        onChanged: { addListener: () => {} },
      },
      tabs: {
        query: (_q, cb) => cb && cb([{ id: 99 }]),
        sendMessage: (tabId, msg, cb) => {
          tabMessages.push({ tabId, msg });
          cb && cb({ ok: true });
        },
      },
    };
    delete globalThis.browser;

    const counters = { testProv: 0, listVoices: 0, listModels: 0 };
    const bgSec = new Function(
      '__counters',
      stripEsm('src/shared/browser-api.js') + '\n' +
      stripEsm('src/shared/constants.js') + '\n' +
      stripEsm('src/shared/storage.js') + '\n' +
      'const console = { error: () => {}, warn: () => {}, log: () => {} };\n' +
      'const testProviderConnection = async () => { __counters.testProv++; return { ok: true, message: "tested" }; };\n' +
      'const listProviderVoices = async () => { __counters.listVoices++; return [{ id: "v1", name: "V1" }]; };\n' +
      'const listProviderModels = async () => { __counters.listModels++; return ["tts-1"]; };\n' +
      'const synthesizeWithProvider = async () => ({ audioBase64: "QUJD", mimeType: "audio/wav" });\n' +
      'const cancelProviderSynthesis = () => {};\n' +
      'const triggerVoiceboxHandoff = async () => ({ ok: true });\n' +
      stripEsm('src/background/index.js') + '\n' +
      'return { saveConfig, loadConfig, redactConfigForContentScript };'
    )(counters);

    const seeded = createDefaultConfigForSec();
    function createDefaultConfigForSec() {
      return {
        defaultPresetId: 'preset-openai',
        settings: {},
        providers: [
          {
            id: 'prov-openai-cloud',
            name: 'OpenAI Cloud',
            type: 'openai_compat',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'sk-SUPER-SECRET-KEY',
            headersJson: '{"X-Secret":"top-secret"}',
          },
          {
            id: 'prov-bad-scheme',
            name: 'Bad Scheme',
            type: 'custom_http',
            baseUrl: 'file:///etc/passwd',
          },
        ],
        presets: [
          { id: 'preset-openai', name: 'OpenAI', providerId: 'prov-openai-cloud', voice: 'alloy', speed: 1.0 },
        ],
      };
    }
    await bgSec.saveConfig(seeded);
    const savedCfg = await bgSec.loadConfig();
    assertEq(savedCfg.providers[1].baseUrl, '', 'H1: storage sanitizes non-http(s) file:// provider URLs');

    const callBroker = (message, sender) =>
      new Promise((resolve) => {
        const asyncHandled = onMessageListener(message, sender, (resp) => resolve(resp));
        if (!asyncHandled) {
          // Synchronous responses already resolved; if ignored completely, resolve undefined
          Promise.resolve().then(() => resolve(undefined));
        }
      });

    const contentSender = {
      id: 'voxbridge-ext-id',
      tab: { id: 42 },
      url: 'https://evil.example.com/article',
    };
    const optionsTabSender = {
      id: 'voxbridge-ext-id',
      tab: { id: 7 },
      url: 'chrome-extension://voxbridge-ext-id/options/options.html',
    };
    const popupSender = {
      id: 'voxbridge-ext-id',
      url: 'chrome-extension://voxbridge-ext-id/popup/popup.html',
    };
    const foreignExtSender = {
      id: 'some-other-extension',
      url: 'chrome-extension://some-other-extension/bg.html',
    };

    const foreignRes = await callBroker({ type: 'VOXBRIDGE_GET_CONFIG' }, foreignExtSender);
    assertEq(foreignRes, undefined, 'H1: messages from foreign extension IDs are ignored');

    const csCfgRes = await callBroker({ type: 'VOXBRIDGE_GET_CONFIG' }, contentSender);
    assertEq(csCfgRes?.ok, true, 'H1: content script GET_CONFIG still succeeds');
    assertEq(csCfgRes?.config?.providers?.[0]?.apiKey, undefined, 'H1: content script GET_CONFIG redacts plaintext apiKey');
    assertEq(csCfgRes?.config?.providers?.[0]?.headersJson, undefined, 'H1: content script GET_CONFIG redacts custom headersJson');
    assertEq(csCfgRes?.config?.providers?.[0]?.baseUrl, undefined, 'H1: content script GET_CONFIG omits internal baseUrl');

    const optCfgRes = await callBroker({ type: 'VOXBRIDGE_GET_CONFIG' }, optionsTabSender);
    assertEq(optCfgRes?.config?.providers?.[0]?.apiKey, 'sk-SUPER-SECRET-KEY', 'H1: options page in tab still receives full apiKey');

    const csSave = await callBroker({ type: 'VOXBRIDGE_SAVE_CONFIG', config: seeded }, contentSender);
    assertEq(csSave?.ok, false, 'H1: content script SAVE_CONFIG is rejected');

    const csTest = await callBroker(
      { type: 'VOXBRIDGE_TEST_PROVIDER', provider: { type: 'custom_http', baseUrl: 'http://127.0.0.1:9999' } },
      contentSender
    );
    assertEq(csTest?.ok, false, 'H1: content script TEST_PROVIDER SSRF attempt is rejected');
    assertEq(counters.testProv, 0, 'H1: rejected TEST_PROVIDER never invokes provider fetch');

    const csVoices = await callBroker({ type: 'VOXBRIDGE_LIST_VOICES', provider: { type: 'openai_compat' } }, contentSender);
    assertEq(csVoices?.ok, false, 'H1: content script LIST_VOICES is rejected');
    assertEq(counters.listVoices, 0, 'H1: rejected LIST_VOICES never invokes provider fetch');

    const csModels = await callBroker({ type: 'VOXBRIDGE_LIST_MODELS', provider: { type: 'openai_compat' } }, contentSender);
    assertEq(csModels?.ok, false, 'H1: content script LIST_MODELS is rejected');
    assertEq(counters.listModels, 0, 'H1: rejected LIST_MODELS never invokes provider fetch');

    const csExtractPreview = await callBroker(
      { type: 'VOXBRIDGE_EXTRACT_PREVIEW', targetTabId: 42, payload: { mode: 'page' } },
      contentSender
    );
    assertEq(csExtractPreview?.ok, false, 'H1: content script EXTRACT_PREVIEW with targetTabId is rejected');

    const popModels = await callBroker({ type: 'VOXBRIDGE_LIST_MODELS', provider: { type: 'openai_compat' } }, popupSender);
    assertEq(popModels?.ok, true, 'H1: popup extension page LIST_MODELS succeeds');
    assertEq(popModels?.models?.join(','), 'tts-1', 'H1: popup LIST_MODELS returns discovered models');
    assertEq(counters.listModels, 1, 'H1: popup LIST_MODELS invokes listProviderModels');

    const popTest = await callBroker({ type: 'VOXBRIDGE_TEST_PROVIDER', provider: { type: 'web_speech' } }, popupSender);
    assertEq(popTest?.ok, true, 'H1: popup extension page TEST_PROVIDER succeeds');
    assertEq(counters.testProv, 1, 'H1: popup TEST_PROVIDER invokes testProviderConnection');

    // Targeted KOKORO_PROGRESS routes to requesting tab (42) rather than active tab (99)
    tabMessages.length = 0;
    await callBroker(
      { type: 'VOXBRIDGE_KOKORO_PROGRESS', targetTabId: 42, payload: { progress: 55, tabId: 42 } },
      popupSender
    );
    assertEq(tabMessages.length, 1, 'Progress routing sends exactly 1 tab message');
    assertEq(tabMessages[0].tabId, 42, 'KOKORO_PROGRESS routes to requesting tabId 42 instead of active tab 99');

    // 9b: HTTP synthesis AbortController cancellation & timeout + custom-http scheme guard
    let activeFetchSignal = null;
    globalThis.fetch = (_url, opts = {}) => {
      activeFetchSignal = opts.signal || null;
      return new Promise((_resolve, reject) => {
        if (opts.signal?.aborted) {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
          return;
        }
        opts.signal?.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      });
    };

    const dispMod = new Function(
      stripEsm('src/shared/browser-api.js') + '\n' +
      stripEsm('src/shared/constants.js') + '\n' +
      'const testVoicebox = async () => ({ ok: true });\n' +
      'const listVoiceboxVoices = async () => [];\n' +
      'const listVoiceboxModels = async () => [];\n' +
      'const synthesizeVoicebox = async () => ({});\n' +
      'const handoffVoiceboxSpeak = async () => ({ ok: true });\n' +
      'const testElevenLabs = async () => ({ ok: true });\n' +
      'const listElevenLabsVoices = async () => [];\n' +
      'const synthesizeElevenLabs = async () => ({});\n' +
      'const testKokoroBrowser = async () => ({ ok: true });\n' +
      'const listKokoroBrowserVoices = () => [];\n' +
      'const synthesizeKokoroBrowser = async () => ({});\n' +
      'const cancelKokoroRequests = () => 1;\n' +
      stripEsm('src/providers/openai-compat.js') + '\n' +
      stripEsm('src/providers/custom-http.js') + '\n' +
      stripEsm('src/providers/index.js') + '\n' +
      'return { synthesizeWithProvider, cancelProviderSynthesis, testCustomHttp };'
    )();

    const inflight = dispMod.synthesizeWithProvider(
      { type: 'openai_compat', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' },
      { voice: 'alloy', model: 'gpt-4o-mini-tts', speed: 1.0 },
      'Cancel me in flight',
      { clientId: 'tab-http-1', token: 1 }
    );
    await Promise.resolve();
    assert(Boolean(activeFetchSignal) && activeFetchSignal.aborted === false, 'HTTP synthesis passes live AbortSignal to fetch');
    dispMod.cancelProviderSynthesis('tab-http-1', 2);
    assertEq(activeFetchSignal.aborted, true, 'cancelProviderSynthesis aborts in-flight HTTP fetch immediately');
    const cancelledHttpRes = await inflight;
    assertEq(cancelledHttpRes?.cancelled, true, 'Aborted HTTP synthesis resolves cleanly to { cancelled: true }');

    // Timeout aborts hung HTTP server cleanly with descriptive error
    let timedOutErr = '';
    const hungP = dispMod.synthesizeWithProvider(
      { type: 'openai_compat', baseUrl: 'http://127.0.0.1:8880/v1' },
      { voice: 'af_heart', speed: 1.0 },
      'Hung local server',
      { clientId: 'tab-http-timeout', token: 1, timeoutMs: 20 }
    ).catch((e) => { timedOutErr = e.message; });
    await Promise.resolve();
    globalThis.__flushTimers();
    await hungP;
    assert(timedOutErr.includes('timed out'), 'Hung HTTP synthesis times out cleanly with descriptive error');

    const badSchemeRes = await dispMod.testCustomHttp({ baseUrl: 'file:///etc/hosts' });
    assertEq(badSchemeRes.ok, false, 'Custom HTTP rejects non-http(s) URL schemes');

    // 9c: US-19 hygiene — ensure docs/user-stories.json contains no personal local paths
    const storiesRaw = read(ROOT + '/docs/user-stories.json');
    assert(!/[A-Za-z]:\\\\Users\\\\|\/Users\//.test(storiesRaw), 'US-19 hygiene: docs/user-stories.json contains zero personal local paths');

    print('  PASS: H1 sender validation, key redaction, HTTP AbortController cancel/timeout & targeted progress verified');
  } finally {
    if (prevBrowser === undefined) delete globalThis.browser; else globalThis.browser = prevBrowser;
    if (prevChrome === undefined) delete globalThis.chrome; else globalThis.chrome = prevChrome;
    if (prevFetch === undefined) delete globalThis.fetch; else globalThis.fetch = prevFetch;
  }
}

// ============================================================================
// Suite 10: Shipped content.bundle.js End-to-End Execution
// ============================================================================
async function testShippedContentBundleSuite() {
  print('\n=== Suite 10: Shipped content.bundle.js Execution ===');
  const prevBrowser = globalThis.browser;
  const prevChrome = globalThis.chrome;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevCss = globalThis.CSS;
  const prevHighlight = globalThis.Highlight;
  const prevUtter = globalThis.SpeechSynthesisUtterance;
  const prevSetInterval = globalThis.setInterval;
  const prevClearInterval = globalThis.clearInterval;
  const prevNavigator = globalThis.navigator;

  try {
    const onMessageListeners = [];
    const spokenUtterances = [];
    const activeIntervals = new Map();
    let nextIntervalId = 1;
    let cancelCount = 0;
    let mountedHost = null;

    function makeClassList() {
      const set = new Set();
      return {
        add: (...cls) => cls.forEach((c) => c && set.add(c)),
        remove: (...cls) => cls.forEach((c) => set.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !set.has(c) : Boolean(force);
          if (on) set.add(c); else set.delete(c);
          return on;
        },
        contains: (c) => set.has(c),
      };
    }

    function makeStubEl(tag = 'DIV', id = '') {
      const children = [];
      const el = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        id,
        className: '',
        classList: makeClassList(),
        style: { cssText: '' },
        dataset: {},
        children,
        childNodes: children,
        options: [],
        value: '',
        textContent: '',
        innerHTML: '',
        scrollTop: 0,
        clientHeight: 200,
        offsetTop: 0,
        offsetHeight: 20,
        disabled: false,
        title: '',
        parentElement: null,
        parentNode: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        setAttribute: () => {},
        getAttribute: () => null,
        appendChild(child) {
          if (child) {
            child.parentNode = el;
            child.parentElement = el;
            children.push(child);
            if (el.tagName === 'SELECT') el.options.push(child);
          }
          return child;
        },
        remove() {
          if (el === mountedHost) mountedHost = null;
          if (el.parentNode && Array.isArray(el.parentNode.childNodes)) {
            const i = el.parentNode.childNodes.indexOf(el);
            if (i >= 0) el.parentNode.childNodes.splice(i, 1);
          }
        },
        replaceChildren() {
          children.length = 0;
          el.options.length = 0;
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ left: 20, top: 20, width: 348, height: 220, right: 368, bottom: 240 }),
        contains: (other) => other === el,
        matches: () => false,
        attachShadow() {
          const byId = new Map();
          const bySel = new Map();
          const sr = {
            innerHTML: '',
            getElementById(key) {
              if (!byId.has(key)) byId.set(key, makeStubEl('DIV', key));
              return byId.get(key);
            },
            querySelector(sel) {
              if (!bySel.has(sel)) bySel.set(sel, makeStubEl('DIV', sel));
              return bySel.get(sel);
            },
            querySelectorAll: () => [],
          };
          el.shadowRoot = sr;
          return sr;
        },
      };
      return el;
    }

    function makeDomNode(tag, attrs = {}, children = []) {
      const el = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        id: attrs.id || '',
        className: attrs.class || '',
        childNodes: [],
        children: [],
        parentElement: null,
        parentNode: null,
        hidden: false,
        getAttribute(name) {
          return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
        },
        get textContent() {
          return el.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
        },
        get innerText() {
          return el.textContent;
        },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 200, right: 800, bottom: 200 }),
        contains(target) {
          let cur = target;
          while (cur) {
            if (cur === el) return true;
            cur = cur.parentNode || null;
          }
          return false;
        },
        matches(selector) {
          return String(selector).split(',').some((raw) => {
            const sel = raw.trim();
            if (!sel) return false;
            if (sel.startsWith('#')) return el.id === sel.slice(1);
            if (sel.startsWith('.')) return el.className.split(/\s+/).includes(sel.slice(1));
            const attrMatch = sel.match(/^\[([a-zA-Z0-9_-]+)=["']([^"']+)["']\]$/);
            if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2];
            return el.tagName.toLowerCase() === sel.toLowerCase();
          });
        },
        querySelectorAll(selector) {
          const out = [];
          const visit = (node) => {
            for (const c of node.childNodes || []) {
              if (c.nodeType === 1) {
                if (c.matches(selector)) out.push(c);
                visit(c);
              }
            }
          };
          visit(el);
          return out;
        },
        querySelector(selector) {
          return el.querySelectorAll(selector)[0] || null;
        },
        appendChild(child) {
          child.parentNode = el;
          child.parentElement = el;
          el.childNodes.push(child);
          if (child.nodeType === 1) el.children.push(child);
          if (child.id === 'voxbridge-player-host') mountedHost = child;
          return child;
        },
      };
      for (const child of children) {
        const node = typeof child === 'string'
          ? { nodeType: 3, nodeValue: child, parentNode: el, parentElement: el }
          : child;
        el.appendChild(node);
      }
      return el;
    }

    const h1 = makeDomNode('h1', {}, ['Bundle Test Heading']);
    const p1 = makeDomNode('p', {}, [
      'First sentence in the shipped content bundle. Second sentence verifies chunking and runtime execution.',
    ]);
    const article = makeDomNode('article', {}, [h1, p1]);
    const body = makeDomNode('body', {}, [article]);
    const head = makeDomNode('head', {}, []);
    const docEl = makeDomNode('html', {}, [head, body]);

    const mockConfig = {
      version: 1,
      defaultPresetId: 'preset-webspeech',
      settings: {
        chunkingMode: 'sentence',
        chunkMaxChars: 320,
        prefetchCount: 0,
        highlightSpoken: true,
        autoFallbackToWebSpeech: true,
        theme: 'dark',
        playerCorner: 'bottom-right',
        readingProfile: 'clean',
      },
      providers: [
        { id: 'prov-webspeech', name: 'Browser Voices', type: 'web_speech' },
      ],
      presets: [
        {
          id: 'preset-webspeech',
          name: 'Browser Voice (Instant)',
          providerId: 'prov-webspeech',
          voice: '',
          model: '',
          speed: 1.0,
          playbackMode: 'browser',
          chunkingMode: 'sentence',
          chunkMaxChars: 320,
          prefetchCount: 0,
          extraParams: {},
        },
      ],
    };

    delete globalThis.browser;
    delete globalThis.CSS;
    delete globalThis.Highlight;
    globalThis.chrome = {
      runtime: {
        id: 'voxbridge-old-runtime',
        lastError: null,
        onMessage: {
          addListener: (fn) => onMessageListeners.push(fn),
          removeListener: (fn) => {
            const idx = onMessageListeners.indexOf(fn);
            if (idx >= 0) onMessageListeners.splice(idx, 1);
          },
        },
        sendMessage(msg, cb) {
          const reply = msg?.type === 'VOXBRIDGE_GET_CONFIG'
            ? { ok: true, config: mockConfig }
            : { ok: true };
          if (typeof cb === 'function') {
            Promise.resolve().then(() => cb(reply));
            return undefined;
          }
          return Promise.resolve(reply);
        },
      },
    };
    globalThis.SpeechSynthesisUtterance = class MockUtterance {
      constructor(text) {
        this.text = text;
        this.rate = 1;
        this.voice = null;
        this.onend = null;
        this.onerror = null;
      }
    };
    globalThis.navigator = {};
    globalThis.setInterval = (fn) => {
      const id = nextIntervalId++;
      activeIntervals.set(id, fn);
      return id;
    };
    globalThis.clearInterval = (id) => {
      activeIntervals.delete(id);
    };
    globalThis.window = {
      innerWidth: 1280,
      innerHeight: 800,
      location: { href: 'https://example.com/article', hostname: 'example.com', pathname: '/article' },
      addEventListener: () => {},
      removeEventListener: () => {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', fontFamily: '' }),
      matchMedia: () => ({ matches: false }),
      getSelection: () => ({ toString: () => '', rangeCount: 0 }),
      speechSynthesis: {
        speaking: false,
        pending: false,
        getVoices: () => [{ name: 'Daniel', lang: 'en-GB', default: true }],
        speak(utter) {
          spokenUtterances.push(utter);
          this.speaking = true;
        },
        cancel() {
          cancelCount++;
          this.speaking = false;
        },
        pause() {},
        resume() {},
      },
    };
    globalThis.document = {
      title: 'Bundle Test Page',
      documentElement: docEl,
      head,
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById(id) {
        if (id === 'voxbridge-player-host') return mountedHost;
        return body.querySelector('#' + id);
      },
      querySelector: (sel) => body.querySelector(sel),
      querySelectorAll: (sel) => body.querySelectorAll(sel),
      contains: (node) => node === mountedHost || docEl.contains(node),
      createElement: (tag) => makeStubEl(tag),
    };

    const bundleCode = read(ROOT + '/dist/chrome/content/content.bundle.js');
    const buildInfo = JSON.parse(read(ROOT + '/dist/chrome/build-info.json'));
    new Function(bundleCode)();
    assertEq(globalThis.window.__VOXBRIDGE_INITIALIZED__, true, 'Shipped bundle sets __VOXBRIDGE_INITIALIZED__');
    assertEq(onMessageListeners.length, 1, 'Shipped bundle registers exactly one runtime.onMessage listener');

    // Re-injection must be idempotent
    new Function(bundleCode)();
    assertEq(onMessageListeners.length, 1, 'Shipped bundle re-execution is idempotent');

    const sendToContent = (message) =>
      new Promise((resolve) => {
        let settled = false;
        const respond = (res) => {
          if (!settled) {
            settled = true;
            resolve(res);
          }
        };
        const isAsync = onMessageListeners[0](message, {}, respond);
        if (!isAsync) {
          Promise.resolve().then(() => respond(undefined));
        }
      });

    const idleState = await sendToContent({ type: 'VOXBRIDGE_GET_TAB_STATE' });
    assertEq(idleState?.ok, true, 'Shipped bundle GET_TAB_STATE returns ok');
    assertEq(idleState?.status, 'idle', 'Shipped bundle initial status is idle');
    assertEq(idleState?.total, 0, 'Shipped bundle initial total is 0');
    assertEq(idleState?.presetId, null, 'Shipped bundle initial presetId is null');

    const previewRes = await sendToContent({
      type: 'VOXBRIDGE_EXTRACT_PREVIEW',
      payload: { mode: 'page', chunkingMode: 'sentence' },
    });
    assertEq(previewRes?.ok, true, 'Shipped bundle EXTRACT_PREVIEW returns ok');
    const previewJoined = (previewRes?.chunks || []).join(' ');
    assert(previewJoined.includes('Bundle Test Heading'), 'EXTRACT_PREVIEW includes page heading');
    assert(previewJoined.includes('First sentence in the shipped content bundle.'), 'EXTRACT_PREVIEW includes first sentence');
    assert(previewJoined.includes('Second sentence verifies chunking and runtime execution.'), 'EXTRACT_PREVIEW includes second sentence');
    assertEq(spokenUtterances.length, 0, 'EXTRACT_PREVIEW performs zero speechSynthesis.speak calls');
    assertEq(mountedHost, null, 'EXTRACT_PREVIEW does not mount floating player host');

    const startRes = await sendToContent({
      type: 'VOXBRIDGE_START_READING',
      payload: {
        mode: 'selection',
        selectionText: 'Shipped bundle sentence one. Shipped bundle sentence two.',
        presetId: 'preset-webspeech',
      },
    });
    assertEq(startRes?.ok, true, 'Shipped bundle START_READING resolves ok');
    assert(Boolean(mountedHost), 'Shipped bundle START_READING mounts #voxbridge-player-host');
    assertEq(
      mountedHost?.shadowRoot?.getElementById('vb-build')?.textContent,
      buildInfo.commit,
      'Shipped bundle HUD displays stamped commit hash in #vb-build'
    );
    assertEq(spokenUtterances.length, 1, 'Shipped bundle START_READING speaks sentence 1');
    assertEq(spokenUtterances[0].text, 'Shipped bundle sentence one.', 'Shipped bundle speaks exact first chunk');
    assert(activeIntervals.size > 0, 'Shipped bundle starts SpaRouteWatcher interval');

    const playingState = await sendToContent({ type: 'VOXBRIDGE_GET_TAB_STATE' });
    assertEq(playingState?.status, 'playing', 'Shipped bundle status transitions to playing');
    assertEq(playingState?.currentIndex, 0, 'Shipped bundle currentIndex is 0');
    assertEq(playingState?.total, 2, 'Shipped bundle splits selection into 2 chunks');
    assertEq(playingState?.presetId, 'preset-webspeech', 'Shipped bundle records active presetId');

    const stopRes = await sendToContent({ type: 'VOXBRIDGE_STOP_READING' });
    assertEq(stopRes?.ok, true, 'Shipped bundle STOP_READING resolves ok');
    assertEq(mountedHost, null, 'Shipped bundle STOP_READING unmounts #voxbridge-player-host');
    assertEq(activeIntervals.size, 0, 'Shipped bundle STOP_READING clears SpaRouteWatcher interval');
    assert(cancelCount >= 1, 'Shipped bundle STOP_READING cancels active speechSynthesis');
    const stoppedState = await sendToContent({ type: 'VOXBRIDGE_GET_TAB_STATE' });
    assertEq(stoppedState?.status, 'idle', 'Shipped bundle status returns to idle after stop');

    // Extension reload recovery: start reading so HUD + SpaRouteWatcher are active,
    // then swap globalThis.chrome with a fresh runtime object and re-execute the bundle.
    await sendToContent({
      type: 'VOXBRIDGE_START_READING',
      payload: {
        mode: 'selection',
        selectionText: 'Stale runtime sentence.',
        presetId: 'preset-webspeech',
      },
    });
    assert(Boolean(mountedHost) && activeIntervals.size > 0, 'Reload test setup mounted HUD and watcher');
    const reloadedListeners = [];
    globalThis.chrome = {
      runtime: {
        id: 'voxbridge-reloaded-runtime',
        lastError: null,
        onMessage: {
          addListener: (fn) => reloadedListeners.push(fn),
          removeListener: () => {},
        },
        sendMessage: (_msg, cb) => {
          const reply = { ok: true, config: mockConfig };
          if (typeof cb === 'function') {
            Promise.resolve().then(() => cb(reply));
            return undefined;
          }
          return Promise.resolve(reply);
        },
      },
    };
    new Function(bundleCode)();
    assertEq(mountedHost, null, 'Reloaded bundle tears down stale HUD without page refresh');
    assertEq(activeIntervals.size, 0, 'Reloaded bundle clears stale SpaRouteWatcher interval');
    assertEq(onMessageListeners.length, 0, 'Reloaded bundle unregisters old runtime.onMessage listener');
    assertEq(reloadedListeners.length, 1, 'Reloaded bundle registers fresh runtime.onMessage listener');
    const reloadedState = await new Promise((resolve) => {
      reloadedListeners[0]({ type: 'VOXBRIDGE_GET_TAB_STATE' }, {}, (res) => resolve(res));
    });
    assertEq(reloadedState?.ok, true, 'Reloaded bundle responds ok to GET_TAB_STATE');
    assertEq(reloadedState?.status, 'idle', 'Reloaded bundle starts cleanly in idle state');

    print('  PASS: Shipped content.bundle.js init, idempotency, build stamp, EXTRACT_PREVIEW, START/STOP & reload recovery verified');
  } finally {
    if (prevBrowser === undefined) delete globalThis.browser; else globalThis.browser = prevBrowser;
    if (prevChrome === undefined) delete globalThis.chrome; else globalThis.chrome = prevChrome;
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document; else globalThis.document = prevDocument;
    if (prevCss === undefined) delete globalThis.CSS; else globalThis.CSS = prevCss;
    if (prevHighlight === undefined) delete globalThis.Highlight; else globalThis.Highlight = prevHighlight;
    if (prevUtter === undefined) delete globalThis.SpeechSynthesisUtterance; else globalThis.SpeechSynthesisUtterance = prevUtter;
    globalThis.setInterval = prevSetInterval;
    globalThis.clearInterval = prevClearInterval;
    if (prevNavigator === undefined) delete globalThis.navigator; else globalThis.navigator = prevNavigator;
  }
}

(async () => {
  await testKokoroSuite();
  await testAudioQueueSuite();
  await testProvidersSuite();
  await testAndroidMobileSuite();
  await testPhase0SecuritySuite();
  await testShippedContentBundleSuite();

  print('\n========================================');
  print('JS Suites Summary: ' + passed + ' passed, ' + failed + ' failed');
  print('========================================');
  if (failed > 0) {
    if (typeof quit === 'function') quit(1);
    throw new Error(failed + ' JS assertion(s) failed');
  }
})().catch((err) => {
  print('FATAL: ' + (err?.message || err) + '\n' + (err?.stack || ''));
  if (typeof quit === 'function') quit(1);
  throw err;
});
"""


NODE_SHIM_PREAMBLE = r"""// Node.js compatibility shim for VoxBridge automated test harness
const __fs = require('fs');
globalThis.print = (...args) => console.log(...args);
globalThis.read = (p) => __fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
globalThis.quit = (code = 0) => process.exit(code);
Object.defineProperty(globalThis, 'navigator', {
  value: {},
  writable: true,
  configurable: true,
});
"""


def run_js_suites(runtime_kind: str, runtime_bin: str):
    script = JS_TEST_HARNESS.replace("__ROOT__", json.dumps(ROOT.as_posix()))
    if runtime_kind == "node":
        script = NODE_SHIM_PREAMBLE + "\n" + script
    with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
        tf.write(script)
        tmp_path = Path(tf.name)
    try:
        res = subprocess.run([runtime_bin, str(tmp_path)], capture_output=True, text=True, encoding="utf-8", errors="replace")
        if res.stdout:
            print(res.stdout.rstrip())
        if res.stderr:
            print(res.stderr.rstrip(), file=sys.stderr)
        if res.returncode != 0:
            sys.exit(res.returncode)
        m = re.search(r"JS Suites Summary:\s+(\d+)\s+passed,\s+(\d+)\s+failed", res.stdout)
        if not m or int(m.group(2)) > 0 or "FATAL:" in res.stdout:
            print("FAIL: JS test harness did not finish cleanly!", file=sys.stderr)
            sys.exit(1)
    finally:
        tmp_path.unlink(missing_ok=True)


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

    parser = argparse.ArgumentParser(description="Run VoxBridge TTS automated regression suite.")
    parser.add_argument(
        "--runtime",
        choices=("auto", "jsc", "node"),
        default="auto",
        help="JavaScript runtime to use (default: auto; prefers jsc, falls back to node).",
    )
    args = parser.parse_args()

    runtime_kind, runtime_bin = find_js_runtime(args.runtime)
    print(f"Using JS runtime: {runtime_kind} ({runtime_bin})")
    check_manifests_and_vendor()
    check_bundler_guards()
    check_js_syntax(runtime_kind, runtime_bin)
    run_js_suites(runtime_kind, runtime_bin)
    print("\nALL AUTOMATED TESTS PASSED!")


if __name__ == "__main__":
    main()
