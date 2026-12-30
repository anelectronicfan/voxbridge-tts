# VoxBridge — Local & AI Text-to-Speech Extension

Cross-browser **Manifest V3** extension for **Chromium** (Chrome, Edge, Brave, Arc, Vivaldi) and **Firefox** that lets you right-click any highlighted text or webpage and listen to real-time AI narration directly inside the browser—powered by your local hardware, in-browser WebGPU AI, cloud TTS APIs, or built-in browser voices.

## Features

- **Translate-style Right-Click Menu**
  - `VoxBridge Text-to-Speech ▸ Read Selection` (default preset)
  - `Read Selection with Preset ▸` (dynamic submenu of all your saved presets)
  - `Read Whole Page` & `Read Whole Page with Preset ▸` (Readability-style article extraction that strips navbars, footers, and ads)
- **Draggable Floating In-Page Player (Shadow DOM)**
  - Isolated from website CSS, auto dark/light theme, play/pause, previous/next chunk, speed selector, live **Preset switcher**, live **Narration Flow switcher**, clickable expandable transcript, and non-destructive spoken-text highlighting on the page.
  - Background-script request proxy automatically bypasses HTTPS → `http://localhost` Mixed Content and CORS restrictions, with Web Audio API fallback for strict-CSP sites like GitHub.
- **Tunable Narration Flow (Latency vs. Cohesion)**
  - Configure globally, attach per preset, or switch live in the floating player:
    - **Sentence** — fastest start, ideal for lists and quick reading
    - **Balanced (Multi-sentence)** — groups 2–4 sentences for smoother prosody
    - **Paragraph** — keeps whole paragraphs intact so stories and articles flow naturally without voice/acoustic resets
    - **Whole text** — single cohesive generation pass
  - Adjustable **Max Chunk Size (chars)** and **Prefetch Queue Depth (0–4)**.
- **Pluggable TTS Providers**
  1. **Voicebox (Local Studio)** (`http://127.0.0.1:17493`): Auto-discovers `/profiles`, supports **in-browser playback** (`/generate` + `/audio/{id}`) OR per-preset **desktop hand-off** (`/speak`), plus optional `/v1/audio/speech` mode.
  2. **OpenAI-Compatible Local & Cloud Servers** (`/v1/audio/speech`): Works out of the box with **Kokoro-FastAPI** (`:8880`), **MLX-Audio**, **Chatterbox**, **OpenedAI-Speech**, **Speaches**, and **OpenAI TTS**.
  3. **Kokoro-82M In-Browser (WebGPU / WASM)**: Runs local AI TTS directly inside the browser with no external server.
  4. **ElevenLabs (Cloud)** & **Custom HTTP Endpoint** (templated JSON/GET/binary/base64/URL).
  5. **Browser Web Speech API**: Instant zero-setup preset & optional automatic fallback when your local server is offline.

## Install & Load

### 1. Build (Zero dependencies — uses Python 3)
```bash
python3 scripts/build.py
```
This builds:
- `dist/chrome/` (and `dist/voxbridge-chrome.zip`)
- `dist/firefox/` (and `dist/voxbridge-firefox.xpi`)

### 2. Load in Chromium (Chrome, Edge, Brave, Arc)
1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `voxbridge-tts/dist/chrome`.

### 3. Load in Firefox
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `voxbridge-tts/dist/firefox/manifest.json`.

## Windows Development Workflow & One-Click Reload (`US-18`)

- **Chromium (Edge / Chrome / Brave):** An unpacked install pointing at `dist/chrome` persists across browser restarts and PC reboots. `scripts/build.py` updates `dist/chrome` and `dist/firefox` **in-place** so Windows keeps the directory handle intact.
- **One-command rebuild & reload:**
  1. Double-click `scripts\dev-rebuild.cmd` (or run `powershell -ExecutionPolicy Bypass -File scripts\dev-rebuild.ps1 -Test`).
  2. Click the **`↻`** icon in the VoxBridge toolbar popup (or **`↻ Reload Extension`** in Options). Saved presets/providers in `storage.local` stay intact, and open tabs automatically tear down the invalidated content script and re-initialize without pressing F5.
  3. Confirm the commit badge shown in the Popup footer, Options header, and floating HUD matches `git rev-parse --short=7 HEAD`.
- **Firefox persistence:** Standard Firefox Release clears temporary add-ons loaded via `about:debugging` when the browser closes (a Mozilla policy for unsigned extensions). For persistent Windows Firefox dev testing, either:
  - Install `dist/voxbridge-firefox.xpi` in **Firefox Developer Edition / Nightly** with `xpinstall.signatures.required = false` in `about:config`, **or**
  - Launch an isolated dev profile via `scripts\dev-rebuild.ps1 -RunFirefox` (uses `npx web-ext run` with gitignored `.web-ext-profile/` without touching your personal profile).

## Enabling In-Browser Kokoro-82M (Optional)

Because Manifest V3 blocks loading external scripts/WASM from CDNs at runtime, run this one-time helper to bundle the `kokoro-js` ESM and `onnxruntime-web` WASM runtime locally, then rebuild:

```bash
python3 scripts/fetch-kokoro-runtime.py
python3 scripts/build.py
```

Reload the extension in your browser, pick the **In-Browser AI — Kokoro Heart** preset, and Kokoro-82M (`q8`, ~92 MB) will download once and cache locally in browser storage.

## Connecting Local Servers

- **Voicebox:** Start Voicebox (listens on `http://127.0.0.1:17493`), open VoxBridge **Options → Providers → Voicebox → Test**, then open **Presets → Fetch Voices** to pick any of your cloned Voicebox profiles.
- **Kokoro-FastAPI:** Run your container on `http://127.0.0.1:8880` and use the pre-configured **Kokoro Local — Heart** preset (or click **Fetch Voices** to browse all voices).
- **MLX-Audio / Chatterbox / OpenedAI-Speech:** Add a new **OpenAI-Compatible** provider pointing to its `http://127.0.0.1:<port>/v1` URL.

## Automated Tests (Cross-Platform: `jsc`, Node.js & Playwright E2E)

Run the zero-dependency regression suite (manifests, build provenance, bundler guards, strict JS syntax checks, and 370+ JS assertions including shipped `content.bundle.js` execution):

```bash
python3 scripts/test.py                  # Auto-selects jsc, falls back to Node.js
python3 scripts/test.py --runtime node   # Native on Windows / Linux / macOS
```

Run the Playwright real-browser MV3 smoke suite & `US-15` no-TTS dry-run harness (Chromium):

```bash
python3 scripts/test-e2e.py
python3 scripts/test-e2e.py --dump-transcripts
```

See [docs/live-verification-checklist.md](docs/live-verification-checklist.md) for the 4-session manual QA checklist and [docs/reading-order-rubric.md](docs/reading-order-rubric.md) for the `US-15` reading-order rubric.

## Debug Recording Pipeline (Windows RTX 5080 + Cloud / Mac)

The repository includes the portable `debug-artefact-analyst` skill (`.agents/skills/debug-artefact-analyst/`) and cross-platform media preprocessor (`scripts/process-debug-artefacts.py`) that turn `.mp4`/`.mkv`/`.mov`/`.webm` recordings and screenshots from `../voxbridge user debug artefacts/` into compact `<= 3.5 MB` subagent packets (`<= 4 min` mono 16kHz MP3 chunks + `3×3` JPEG contact sheets + silence/volume triage) for distilling `docs/debug-reports/DR-NNN-*.md`.

### Windows 11 + RTX 5080 Setup (one-time)
```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-windows-gpu.ps1 -CreateArtefactsDir
```
This checks your NVIDIA driver (`>= 570` / CUDA `12.8+` for Blackwell `sm_120`), installs FFmpeg via `winget` if missing, creates an isolated `.venv-gpu` with `faster-whisper` + `ctranslate2` + `nvidia-cublas-cu12` + `nvidia-cudnn-cu12` (`float16`, no PyTorch required), enables tracked Git hooks, fetches the Kokoro runtime, builds `dist/`, and runs `scripts/test.py`.

### Daily Usage
```powershell
# Scan pending vs. processed recordings (override path with --dir or VOXBRIDGE_ARTEFACTS_DIR)
.\.venv-gpu\Scripts\python.exe scripts\process-debug-artefacts.py --scan

# Extract compact packets + optional RTX 5080 Whisper transcript index
.\.venv-gpu\Scripts\python.exe scripts\process-debug-artefacts.py --all-pending
```
On macOS / Linux / Cloud VMs (where `ffmpeg` is installed), run `python3 scripts/process-debug-artefacts.py --all-pending` instead.

## Git Snapshot Hook & Architecture Dashboard

Enable the tracked cross-platform `post-commit` hook once per clone:
```bash
python3 scripts/install-hooks.py
```
On every commit, `.githooks/post-commit` runs `scripts/record-snapshot.py --from-git`, seeding historical snapshots from `docs/voxbridge-architecture.html` and updating the gitignored live dashboard at `.snapshots/voxbridge-architecture.html`. Pass `--update-tracked-dashboard` when intentionally updating the committed baseline dashboard in `docs/`.

