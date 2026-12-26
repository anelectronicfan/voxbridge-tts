#!/usr/bin/env python3
"""
Zero-dependency automated test suite for VoxBridge TTS.
Runs in ~2 seconds using Python 3 + macOS JavaScriptCore (jsc).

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
"""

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


def find_jsc() -> str:
    for path in JSC_CANDIDATES:
        if Path(path).is_file():
            return path
    found = shutil.which("jsc")
    if found:
        return found
    raise RuntimeError("JavaScriptCore (jsc) binary not found on this machine.")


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

        if target == "chrome":
            assert (d / m["background"]["service_worker"]).is_file(), "chrome: missing service_worker"
            assert "offscreen" in m.get("permissions", []), "chrome: missing offscreen permission"
            assert (d / "offscreen/offscreen.html").is_file(), "chrome: missing offscreen.html"
            assert (d / "offscreen/offscreen.js").is_file(), "chrome: missing offscreen.js"
        else:
            for script in m["background"].get("scripts", []):
                assert (d / script).is_file(), f"firefox: missing background script {script}"
            assert "offscreen" not in m.get("permissions", []), "firefox: should not request offscreen"
            assert "gecko" in m.get("browser_specific_settings", {}), "firefox: missing gecko settings"
        checks += 1

    # Verify packaged archives are valid zip files
    for archive_name in ("voxbridge-chrome.zip", "voxbridge-firefox.xpi"):
        archive = DIST / archive_name
        assert archive.is_file(), f"Missing packaged archive {archive_name}"
        with zipfile.ZipFile(archive, "r") as zf:
            names = set(zf.namelist())
            assert "manifest.json" in names, f"{archive_name}: missing manifest.json"
            assert "content/content.bundle.js" in names, f"{archive_name}: missing content.bundle.js"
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


def check_js_syntax(jsc: str):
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
            if js_file.name == "content.bundle.js":
                code = f"checkSyntax({str(js_file)!r});"
            else:
                code = f"checkModuleSyntax(read({str(js_file)!r}));"
            res = subprocess.run([jsc, "-e", code], capture_output=True, text=True)
            if res.returncode != 0:
                errors.append((str(js_file.relative_to(ROOT)), (res.stderr or res.stdout).strip()))

    if errors:
        for rel, err in errors:
            print(f"  FAIL: Syntax error in {rel}:\n{err}")
        sys.exit(1)

    print(f"  PASS: All {checked} dist JS files passed strict syntax validation")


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
    constructor() { this.signal = { aborted: false }; }
    abort() { this.signal.aborted = true; }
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
    'return { CHUNKING_MODES, splitIntoChunks, normalizeTextForSpeech };'
  )();

  assertEq(
    mod.normalizeTextForSpeech('Hello\u200B  world\r\n\r\n\r\nNext'),
    'Hello world\n\nNext',
    'normalizeTextForSpeech strips zero-width chars and collapses newlines'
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
    stripEsm('src/providers/kokoro-browser.js') + '\n' +
    'return { resolveKokoroDeviceAndDtype, encodeFloat32ToWavBlob, enqueueKokoroInference };'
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
  print('  PASS: Kokoro precision rules, 16-bit PCM WAV, and ONNX serialization verified');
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
    stripEsm('src/content/audio-queue.js') + '\n' +
    'return { AudioQueue, createDefaultConfig, CHUNKING_MODES };'
  )();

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

  print('  PASS: AudioQueue fallback, voice picker, deferred prefetch, retry, and re-chunking verified');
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
    function matchSelectorAll(root, sel) {
      const out = [];
      const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 1) { if (matchesSingleOrList(c, sel)) out.push(c); walk(c); } } };
      walk(root);
      return out;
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
    stripEsm('src/content/readability.js') + '\n' +
    stripEsm('src/content/highlighter.js') + '\n' +
    'return { extractReadablePageText, PageHighlighter };'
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

  print('  PASS: DOM extraction & highlighting tests verified');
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
    'return { testVoicebox, listVoiceboxVoices, synthesizeVoicebox, handoffVoiceboxSpeak };'
  )();

  const vbProv = { baseUrl: 'http://127.0.0.1:17493', language: 'en', defaultModel: 'qwen3-tts' };
  const health = await vb.testVoicebox(vbProv);
  assert(health.ok && health.message.includes('mps'), 'Voicebox /health check succeeds (got: ' + JSON.stringify(health) + ')');
  const profiles = await vb.listVoiceboxVoices(vbProv);
  assertEq(profiles[0]?.id, 'p1', 'Voicebox /profiles parses voice IDs');
  const gen = await vb.synthesizeVoicebox(vbProv, { voice: 'p1', speed: 1.0 }, 'Hello');
  assertEq(gen.mimeType, 'audio/wav', 'Voicebox two-step /generate -> /audio/{id} returns audio/wav');
  assertEq(atob(gen.audioBase64), 'RIFFWAVE', 'Voicebox audio payload decodes cleanly');
  const handoff = await vb.handoffVoiceboxSpeak(vbProv, { voice: 'p1' }, 'Read on desktop');
  assert(handoff.ok, 'Voicebox /speak desktop hand-off succeeds');

  const oa = new Function(
    stripEsm('src/shared/browser-api.js') + '\n' +
    stripEsm('src/shared/constants.js') + '\n' +
    stripEsm('src/providers/openai-compat.js') + '\n' +
    'return { synthesizeOpenAICompat };'
  )();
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

(async () => {
  await testKokoroSuite();
  await testAudioQueueSuite();
  await testProvidersSuite();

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


def run_js_suites(jsc: str):
    script = JS_TEST_HARNESS.replace("__ROOT__", json.dumps(str(ROOT)))
    with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
        tf.write(script)
        tmp_path = Path(tf.name)
    try:
        res = subprocess.run([jsc, str(tmp_path)], capture_output=True, text=True)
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
    jsc = find_jsc()
    check_manifests_and_vendor()
    check_js_syntax(jsc)
    run_js_suites(jsc)
    print("\nALL AUTOMATED TESTS PASSED!")


if __name__ == "__main__":
    main()
