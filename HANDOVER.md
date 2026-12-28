# VoxBridge TTS — Mac → Windows (RTX 5080) & Cloud VM Handover Report

**Date:** 2026-12-28
**Source Repo Commit (`main`):** `aff27e2` (`v1.0.0` → `DR-001`–`DR-010`, `US-01`–`US-13`, `snapshot-001`–`snapshot-019`)
**Export Branch:** `handover/mac-assets` (contains `HANDOVER.md` + `docs/voxbridge-architecture.html`; text/HTML only — zero `.mov` videos, zero secrets)

---

## 1. Exact Screen-Recording Analysis Flow (`DR-001`–`DR-010`)

### Evolution of the Pipeline Across Mac Sessions
1. **Gen 0 (Brain `86b475be`, pre-Homebrew `ffmpeg`):**
   - Used a throwaway macOS Swift script (`scratch/extract_frames.swift`, `AVFoundation` + `AppKit`) extracting 6 evenly spaced JPEG keyframes (`max 1400×1400`, `compressionFactor: 0.75`) with **no audio extraction**. Only used for early inspection of `8.07.26 pm.mov` (`DR-005`). **Retire completely on Windows/Linux.**
2. **Gen 1 (Brain `6c4223de`, `DR-001`–`DR-006`):**
   - Ran Python `concurrent.futures` calling `/opt/homebrew/bin/ffprobe` and `/opt/homebrew/bin/ffmpeg` to dump individual JPEG frames (`fps=1/{step},scale=1600:-2`, `-q:v 4`, step `4–10s`) + full MP3 audio, then read frames directly in the main conversation.
   - **Failure mode:** Hit the **24 MiB inline media context ceiling** once longer recordings (`DR-007`, 8m 47s) arrived.
3. **Gen 2 (Brain `a1ab7dd0`, `DR-007`–`DR-010` — Current Proven Standard):**
   - Budgeted media extraction + **read-only `research` subagent isolation** keeping every subagent strictly under **~3.3 MB total media** and keeping the main conversation at **0 MB inline media** indefinitely.

### Exact CLI Commands (Gen 2 Standard)
1. **Metadata Probe:**
   ```bash
   ffprobe -v quiet -print_format json -show_format -show_streams "<recording>"
   ```
2. **Fast Silent False-Start Triage (for suspiciously short/low-bitrate clips):**
   ```bash
   ffmpeg -i "<recording>" -af volumedetect -f null - 2>&1
   # Caught 1.52.42 pm.mov (12.8s, mean_volume: -91.0 dB, max_volume: -91.0 dB) immediately.
   ```
3. **Compact Mono MP3 Audio Extraction (split into `<= 4–5 min` chunks, ~0.9–1.0 MB per chunk):**
   ```bash
   # Chunk 1 (00:00–04:00)
   ffmpeg -loglevel warning -y -ss 0 -t 240 -i "<recording>" -vn -ac 1 -ar 16000 -b:a 32k audio_p1_0000_0400.mp3
   # Chunk 2 (04:00–08:00)
   ffmpeg -loglevel warning -y -ss 240 -t 240 -i "<recording>" -vn -ac 1 -ar 16000 -b:a 32k audio_p2_0400_0800.mp3
   ```
   *(At `32 kbps` mono 16 kHz, 1 minute ≈ 240 KB; 4 minutes ≈ 938 KB.)*
4. **Compact 3×3 JPEG Contact Sheets (~130–180 KB each, max total width ~1398px):**
   ```bash
   # 9 tiles spanning duration D seconds => fps=1/(D/9)
   ffmpeg -loglevel warning -y -ss <start_s> -t <window_s> -i "<recording>" \
     -vf "fps=1/<step_s>,scale=466:-2,tile=3x3" -frames:v 1 -update 1 -q:v 6 sheet_N.jpg
   ```
   - **Short video (`<= 5 min`, e.g., `DR-009` 4m 20s):** 1 MP3 + 2 contact sheets (~1.3 MB total) → 1 subagent.
   - **Medium video (`5–10 min`, e.g., `DR-007` 8m 47s, `DR-008` 7m 36s):** 2 MP3s + 3 contact sheets (~2.2–2.5 MB total) → 1 subagent.
   - **Long video (`10–25 min`, e.g., `DR-010` 23m 13s):** Split into **2 parallel subagents** (`00:00`–`12:00` and `12:00`–`23:13`), each reading 3 MP3s (4 min each) + 3 contact sheets (**~3.0–3.3 MB per subagent**).
5. **Screenshot Downscaling (if inspecting raw high-DPI `.png` screenshots):**
   ```bash
   ffmpeg -loglevel warning -y -i "<screenshot.png>" -vf "scale='min(1400,iw)':-2" -q:v 6 shot_compact.jpg
   ```

### Transcription & Audio Analysis Approach
- **No external ASR tool was installed or used** (`whisper`, `faster-whisper`, `mlx-whisper` were all absent on the Mac).
- All audio & visual inspection used **Antigravity's native multimodal `read_file`** inside read-only `research` subagents on the compact MP3s + JPEG contact sheets.
- **Why native multimodal audio is superior for VoxBridge TTS QA:** ASR alone silently "auto-corrects" or loses the exact acoustic bugs we care about — specifically **2x leading-onset syllable clipping** (`"DevEx"` → `"Vex"`, `"Public"` dropped), **robotic/synthetic artifacts**, **Kokoro vs. Browser Voice fallback shifts**, and **inter-chunk silence gaps**.
- **How TTS vs. Mic/Discord Commentary was separated:**
  - Subagents were instructed to add chunk start offsets (e.g., `+04:30`, `+12:00`) to every offset inside later MP3 chunks so all reported timestamps are **absolute `MM:SS`**.
  - Subagents identified speakers (e.g., Tester/Developer vs. Discord Friend 1 / Friend 2), separated VoxBridge TTS narration into `## Timeline` / `## Transcript / Notice Text Captured`, logged all on-topic spoken observations/bugs/UX ideas with verbatim short quotes into `## Spoken Commentary & Feedback`, and noted off-topic casual chatter ranges briefly so nothing relevant was skipped.
  - *(Optional RTX 5080 enhancement: `faster-whisper` on GPU can act as an optional pre-pass for >30-minute sessions to index speech timestamps, while keeping native multimodal MP3 listening for TTS quality checks.)*

### Processed vs. Pending Tracking
- Checked `source_recording:` frontmatter across `voxbridge-tts/docs/debug-reports/DR-*.md` against files in `../voxbridge user debug artefacts/`.
- **Gotcha:** macOS QuickTime screen recording filenames contain Unicode **narrow no-break space `U+202F`** before `am`/`pm` (e.g., `Screen Recording 2026-12-26 at 9.58.03\u202fpm.mov`), whereas DR frontmatter normalizes it to a regular ASCII space. Matching logic should normalize `\u202f` / `\u00a0` → `" "`.

---

## 2. Git Hooks & Out-of-Repo Scripts / Skills / Rules

### Active Custom Git Hooks (`voxbridge-tts/.git/hooks/`)
Only **one** custom hook exists (`post-commit`); all other files in `.git/hooks/` are default Git `.sample` templates.

**`voxbridge-tts/.git/hooks/post-commit` (exact contents):**
```sh
#!/bin/sh
# Automatically record an immutable empirical snapshot on every git commit.
# Non-blocking: never fails a commit even if Python is unavailable.
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
if [ -f "$REPO_ROOT/scripts/record-snapshot.py" ]; then
  python3 "$REPO_ROOT/scripts/record-snapshot.py" --from-git || true
fi
```

### In-Repo Agent Environment Config (`voxbridge-tts/.agents/environment.json`)
Already committed on `main` (via PR #1 / `aff27e2`) for Linux cloud VMs:
```json
{
  "install": "if ! command -v jsc >/dev/null 2>&1 && [ ! -x /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc ] && command -v apt-get >/dev/null 2>&1; then sudo DEBIAN_FRONTEND=noninteractive apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y libjavascriptcoregtk-bin; fi && ([ -f src/vendor/kokoro/ready.json ] || python3 scripts/fetch-kokoro-runtime.py) && python3 scripts/build.py"
}
```

### Custom Skills / Rules / Scripts Outside Git (`~/.gemini/`)
- **Zero custom VoxBridge skills, rules, workflows, or helper scripts** exist under `~/.gemini/config/` or `~/.gemini/antigravity/`.
- Installed global plugins under `~/.gemini/config/plugins/` are only standard Marketplace plugins: `chrome-devtools-plugin`, `gdrive`, and `github`.
- Brain `86b475be-0ca8-4f2a-993c-ac6344642149/` held only legacy scratch prototypes (`extract_frames.swift`, `take_snapshot.py`, `test_readability.js`), a `daily-report-2026-12-26.md`, and the live `voxbridge-architecture.html` + `snapshots/` archive (all superseded by tracked `scripts/record-snapshot.py`, `scripts/test.py`, and the exported `docs/voxbridge-architecture.html`).

---

## 3. Architecture Dashboard, Snapshots & Artefact Audit

### Architecture Dashboard (`voxbridge-architecture.html`)
- **Source path on Mac:** `/Users/dekimasu/.gemini/antigravity/brain/86b475be-0ca8-4f2a-993c-ac6344642149/voxbridge-architecture.html` (`837 KB`, last synced `2026-12-28 04:08`).
- **Sync mechanism:** `scripts/record-snapshot.py` replaces the JSON block between `/* SNAPSHOTS_DATA_START */` and `/* SNAPSHOTS_DATA_END */` with the contents of `.snapshots/` (omitting `rawFiles`).
- **Cleanliness verified:** Zero `/Users/` paths, zero `file://` links, zero secrets. **Copied to `docs/voxbridge-architecture.html` on this `handover/mac-assets` branch.**

### Snapshots Index (`voxbridge-tts/.snapshots/index.json`)
- `.snapshots/` is `.gitignore`d (regenerated locally by `post-commit`).
- **19 snapshots recorded on Mac:** `snapshot-001-5b836e0` (`Dec 26 21:09`, 30 files / 7,191 lines) through **`snapshot-019-aff27e2`** (`Dec 28 04:08`, 44 files / 12,817 lines). All 19 snapshots are already embedded inside `docs/voxbridge-architecture.html`.

### Artefact Inventory (`../voxbridge user debug artefacts/`)
- **Unprocessed `.mov` recordings remaining:** **None (`0`)** — all prior `.mov` recordings have already been removed/archived off disk.
- **Remaining file in folder (1 PNG screenshot, not yet triaged):**
  - `Screenshot 2026-12-28 at 4.07.14 am.png` — `3,154,600` bytes (`3.01 MiB`), `2128×1354`, modified `2026-12-28 04:07:20` (no duration; static image).

### Processed Debug Reports Index (`DR-001`–`DR-010`)
| ID | Date | Source Recording | Commit | Status |
|---|---|---|---|---|
| `DR-001` | 2026-12-26 18:06 | `Screen Recording 2026-12-26 at 6.06.28 pm.mov` | `pre-5b836e0` | `fixed` |
| `DR-002` | 2026-12-26 18:12 | `Screen Recording 2026-12-26 at 6.12.25 pm.mov` | `pre-5b836e0` | `fixed` |
| `DR-003` | 2026-12-26 18:31 | `Screen Recording 2026-12-26 at 6.31.53 pm.mov` | `pre-5b836e0` | `open` |
| `DR-004` | 2026-12-26 19:56 | `Screen Recording 2026-12-26 at 7.56.25 pm.mov` | `pre-5b836e0` | `open` |
| `DR-005` | 2026-12-26 20:07 | `Screen Recording 2026-12-26 at 8.07.26 pm.mov` | `pre-5b836e0` | `fixed` |
| `DR-006` | 2026-12-26 20:56 | `Screen Recording 2026-12-26 at 8.56.20 pm.mov` | `5b836e0` | `verified` |
| `DR-007` | 2026-12-26 21:58 | `Screen Recording 2026-12-26 at 9.58.03 pm.mov` | `234bdc9` | `verified` |
| `DR-008` | 2026-12-27 00:19 | `Screen Recording 2026-12-27 at 12.19.25 am.mov` | `edb9338` | `open` |
| `DR-009` | 2026-12-27 00:27 | `Screen Recording 2026-12-27 at 12.27.57 am.mov` | `edb9338` | `open` |
| `DR-010` | 2026-12-27 13:53 | `Screen Recording 2026-12-27 at 1.53.05 pm.mov` | `f17d8de` | `open` |

*(Plus `1.52.42 pm.mov` triaged as a 12.8s `-91.0 dB` silent false-start, and three `2026-12-27` `.png` screenshots triaged as non-runtime OS/GitHub setup captures.)*

---

## 4. Skill / Plugin Packaging & Cross-Platform Migration Analysis

### High-Value Analysis Heuristics & Checks to Bake into the Skill
1. **Media Budget & Context Isolation:** Always convert via `ffmpeg` to mono `16kHz 32kbps` MP3 (`<= 4–5 min` chunks) + `3×3` JPEG contact sheets (`scale=466:-2`, `-q:v 6`, width `<= 1400px`), keeping each subagent `<= 3.5 MB` total; fan out >10-min videos into parallel read-only subagents (`00:00–12:00`, `12:00–24:00`, …) and enforce absolute `MM:SS` offset addition.
2. **Pre-Triage Filter (avoid junk DRs):** Run `volumedetect` on <20s clips to spot `-91 dB` silent false starts; inspect screenshots for non-runtime OS/IDE captures before creating a `DR-xxx` file.
3. **VoxBridge-Specific QA Checklist (what caught real bugs in `DR-001`–`DR-010`):**
   - **Audio fidelity:** Leading-onset syllable clipping & year garbling at `1.5x–2x`, robotic voice timbre, silent drops of symbols (`−`, `~`), verbatim URL/ID reading (`2 quintillion...`), emoji/hashtag verbalization (`🎣` → `"fishing pole"`).
   - **Latency & Concurrency:** Inter-chunk synthesis gaps (`> 3s`), rapid `Next`/`Prev` skip stalls (`Synthesizing...` > 10s), Browser Voice fallback notice banners, Pause button locked during `Synthesizing...`, `Synthesizing...` flash on paused jumps.
   - **DOM Extraction & SPA Hygiene:** Missing inline entity links (`<a>`/`role="button"`), leaked captions/sidebars/External Links/YouTube embeds/citation Markdown tables/4chan `.summary`, single-thread lock on multi-thread pages, stale HUD queue after SPA route navigation.
   - **Highlighting:** Leading/trailing highlight cutoff on inline markup (`<b>`, `<em>`, `<mark>`, links) or complete highlight failure when extracted text diverges from DOM text.
   - **Spoken Commentary & Post-Processing:** Separate tester/friend speakers with absolute `MM:SS` quotes, map to `docs/user-stories.json` IDs (`US-01`–`US-13`), commit `docs/debug-reports/DR-*.md`, and verify snapshot sync.

### Mac-Specific Dependencies & Hardcoded Paths to Abstract
| Component | Current Mac-Specific Assumption | Cross-Platform Replacement (Windows RTX 5080 + Linux Cloud VM) |
|---|---|---|
| `scripts/record-snapshot.py` (L26–31) | Hardcoded `/Users/dekimasu/.gemini/antigravity/brain/86b475be-.../voxbridge-architecture.html` & `.../snapshots` | Default to repo-relative `ROOT / "docs" / "voxbridge-architecture.html"` (with optional `VOXBRIDGE_DASHBOARD_HTML` env var override); skip external brain archive unless configured. |
| `scripts/test.py` (L32–45, 142–189) | Requires macOS `JavaScriptCore` (`/System/Library/Frameworks/.../jsc`) + `jsc`-specific globals (`checkSyntax()`, `checkModuleSyntax()`, `read()`, `print()`) | Add a **Node.js (`node`)** runtime adapter (using `vm.Script` / `fs.readFileSync` / `console.log`) alongside `jsc`, so `python scripts/test.py` works natively on Windows 11 without WSL or `libjavascriptcoregtk-bin`. |
| `.git/hooks/post-commit` | Untracked inside `.git/hooks/`, invokes `#!/bin/sh` + `python3` (on Windows Git Bash, `python3` may alias Microsoft Store stub instead of `py`/`python`) | Track hook in `.githooks/post-commit`, activate via `git config core.hooksPath .githooks`, and resolve `python3` → `python` → `py -3`. |
| Media extraction commands | Hardcoded `/opt/homebrew/bin/ffmpeg` & `/opt/homebrew/bin/ffprobe`; macOS `sips` for image dimensions | Resolve `ffmpeg`/`ffprobe` via `shutil.which()` (installed on Windows via `winget install Gyan.FFmpeg` / `scoop install ffmpeg`, Linux via `apt install ffmpeg`); use `ffprobe` or Pillow instead of `sips`. |
| Recording filenames & formats | QuickTime `.mov` + Unicode `U+202F` narrow no-break space before `am`/`pm` | Accept `.mp4`, `.mkv`, `.webm`, `.mov`, `.png`, `.jpg` (Windows OBS / Xbox Game Bar / Snipping Tool default to `.mp4`/`.mkv`); normalize Unicode spaces when matching `source_recording`. |
| `extract_frames.swift` | macOS `AVFoundation` + `AppKit` | Delete / do not port — completely replaced by cross-platform `ffmpeg`. |
| `scripts/build.py` & `fetch-kokoro-runtime.py` | Pure Python 3 stdlib (`pathlib`, `zipfile`, `urllib`) | **Already 100% cross-platform** (just ensure `python` / `python3` invocation). |

### Recommended Antigravity Packaging Architecture
Using Antigravity's customization hierarchy (`.agents/` in repo = shared automatically across Mac, Windows PC, and remote cloud VMs):

1. **Reusable Project Skill — `.agents/skills/debug-artefact-analyst/` (On-Demand Progressive Disclosure):**
   - `SKILL.md`: Triggered when processing screen recordings/screenshots into `docs/debug-reports/DR-*.md`. Documents the media-budget rules, parallel subagent fan-out threshold (>10m), pre-triage checks (`volumedetect`, non-runtime screenshot filter), VoxBridge QA checklist, `TEMPLATE.md` + `user-stories.json` linking, and post-commit snapshot verification.
   - `scripts/extract_debug_media.py`: Single cross-platform Python helper (replaces ad-hoc shell one-liners!) that probes duration, runs `volumedetect` on short clips, auto-computes <=4m MP3 chunks + 3×3 JPEG contact sheets under the ~3.3 MB/subagent budget, prints exact absolute timestamp ranges per tile/chunk, and compares against existing `docs/debug-reports/DR-*.md` to list only pending artefacts.
2. **Short Always-On Repo Rule — `AGENTS.md` (at `voxbridge-tts/` root):**
   - Keep ultra-lean (~15–25 lines so it doesn't bloat every turn):
     - Never commit raw `.mov`/`.mp4`/`.mkv` recordings, `dist/`, `src/vendor/`, or secrets.
     - During debug-artefact triage, do not modify `src/` or delete raw recordings.
     - After modifying `src/`, run `python scripts/build.py` and `python scripts/test.py` before committing.
     - Update `docs/user-stories.json` whenever a bug report or fix changes story status; let `.githooks/post-commit` update `docs/voxbridge-architecture.html`.
3. **Git Hook — `.githooks/post-commit` (Deterministic Automation):**
   - Deterministic, zero-token bookkeeping belongs in a Git hook, **not** an LLM rule: auto-runs `scripts/record-snapshot.py --from-git` on every commit and updates `docs/voxbridge-architecture.html`.
4. **Future Multi-Repo Plugin Split (What Is General vs. VoxBridge-Specific):**
   - **Generalizable into a reusable Antigravity Plugin** (e.g., `qa-recording-analyst` + `git-snapshot-dashboard`):
     - `extract_debug_media.py` (cross-platform `ffmpeg` contact-sheet + <=5m MP3 chunking + `volumedetect` + subagent fan-out plan).
     - Generic debug-report skill (`SKILL.md` + `TEMPLATE.md` with `## Spoken Commentary & Feedback`).
     - Generic Git commit snapshot recorder + self-contained HTML dashboard template.
   - **Keep inside `voxbridge-tts` (Repo-Specific):**
     - `docs/user-stories.json` schema/stories, `FILE_META` architecture mapping in `record-snapshot.py`, and VoxBridge-specific QA checks (Kokoro 2x onset clipping, Browser Voice fallback, Google AI Overview / 4chan / YouTube Shorts DOM heuristics).

---

## 5. Android + Windows + Cloud VM Architecture Blueprint (`/grill-me` Delta over `main` `906dad7`)

> **Already landed on `main` (`906dad7`):** `.agents/skills/debug-artefact-analyst/` (`SKILL.md`, `extract_debug_media.py`, `voxbridge-qa-checklist.md`), `.agents/environment.json` (installs `ffmpeg`, `ffprobe`, `jsc`, hooks, Kokoro, build), `AGENTS.md`, `.githooks/post-commit`, Node.js fallback in `scripts/test.py`, gitignored `.snapshots/voxbridge-architecture.html`, and `US-14` Firefox Android support.
>
> Everything below is the **exact incremental delta** agreed to extend that pipeline cleanly to an **Android phone + Google Drive unified inbox + GitHub Pages mobile dashboard**.

```text
┌────────────────────────────┐    ┌──────────────────────────────┐
│ Android Phone              │    │ Windows RTX 5080 PC          │
│ • Firefox Android tests    │    │ • OBS / Game Bar recordings  │
│ • Spoken UX voice memos    │    │ • Desktop screenshots        │
│ • Mobile screenshots       │    └──────────────┬───────────────┘
│ (Share→Drive for quick     │                   │
│  shots/memos + Wi-Fi       │                   │
│  DriveSync/FolderSync for  │                   │
│  large screen recordings)  │                   │
└─────────────┬──────────────┘                   │
              └────────────────┬─────────────────┘
                               ▼
         Google Drive: "VoxBridge Debug Artefacts/"
           ├── inbox/       (unprocessed drops)
           ├── processed/   (moved ONLY after PR branch push succeeds)
           └── ignored/     (silent false-starts & non-runtime captures)
                               │
         Manual chat trigger from phone/PC: "process Drive inbox"
                               ▼
         Antigravity Remote Conversation (Cloud VM or Windows PC)
           • gdrive plugin downloads inbox/ -> .debug-packets/_drive_inbox/
           • extract_debug_media.py handles video, audio-only memos & images
           • Read-only subagents (<= 3.5 MB each) + strict PII redaction
           • Commits DR-NNN-*.md (kind + platform) to PR branch (`dr/DR-NNN`)
           • Opens/updates GitHub PR -> moves Drive files out of inbox/
                               │
                    User merges PR into `main`
                               ▼
         GitHub Actions (on push to `main`)
           • Appends new snapshot into voxbridge-architecture.html
           • Deploys to GitHub Pages -> live mobile dashboard on Android
```

### Locked Design Decisions
1. **Google Drive Unified Inbox (`inbox/` → `processed/` / `ignored/`):**
   - Resolve `VoxBridge Debug Artefacts/inbox` dynamically by folder name via the `gdrive` plugin (with optional `VOXBRIDGE_DRIVE_INBOX_ID` env var override) so **zero personal Drive IDs are committed to Git**.
   - Files remain in `inbox/` until the PR branch is pushed cleanly; only then does the analyst move each file to `processed/` (or `ignored/` for `-91 dB` silent false-starts and non-runtime OS/IDE screenshots).
2. **Unified `DR-NNN` Stream (`kind` + `platform` Frontmatter):**
   - Keep one stream (`docs/debug-reports/DR-NNN-*.md`) with two new frontmatter fields:
     - `kind: recording | voice-note | screenshot`
     - `platform: desktop | android`
   - Pure spoken voice memos (`kind: voice-note`, `.m4a`/`.mp3`/`.ogg`/`.opus`/`.wav`) skip browser playback sections and focus on timestamped `## Spoken Commentary & Feedback` + `## Signals & Likely Area` + linked `US-xx` stories.
3. **Strict PII Redaction by Default (Open-Source Safe):**
   - Automatically mask personal names/Discord handles (`Friend 1`, `Friend 2`), Android notification banners, phone numbers, emails, private messages, and unrelated browser tabs before committing any `DR-NNN-*.md`.
   - Move accidental OS/OAuth/notification-heavy non-runtime captures to `ignored/`.
4. **Manual On-Demand Trigger + Dedicated PR Branch:**
   - Triggered explicitly from phone or PC chat (`"process Drive inbox"`).
   - Commits `docs/debug-reports/DR-NNN-*.md` (and optional `docs/user-stories.json` updates) onto a dedicated PR branch (e.g., `dr/DR-NNN` or `debug-reports`) and opens/updates a PR via `gh`. Never pushes directly to `main`; never touches `src/`.
5. **Conflict-Free GitHub Pages Mobile Dashboard:**
   - Never update tracked `docs/voxbridge-architecture.html` on feature or `dr/*` PR branches (prevents guaranteed 850 KB merge conflicts).
   - Deploy via **GitHub Actions on push to `main`** to GitHub Pages so the interactive dashboard renders directly in the Android browser.
   - **CI Snapshot Persistence Note:** Because `.snapshots/` is gitignored, `record-snapshot.py` in CI should seed historical snapshots from the existing `SNAPSHOTS` JSON inside `docs/voxbridge-architecture.html` (or compact tracked JSONs without `rawFiles`) before appending the new `main` commit snapshot and publishing to Pages.
6. **Android Capture & Ergonomics (One-Time Device Setup):**
   - Create `VoxBridge Debug Artefacts/{inbox,processed,ignored}` in Google Drive.
   - Use Android `Share → Google Drive → inbox/` for quick screenshots & voice memos, plus Wi-Fi-only auto-sync (DriveSync / FolderSync) watching `Recordings/VoxBridge/` for large screen recordings.
   - Record at `720p` (or lower native bitrate) with `Media and mic` enabled; run one 5-second sanity check if using Bluetooth earbuds or Discord voice chat (Android audio routing can mute internal TTS audio on some devices).

### Exact Implementation Checklist (Delta on Top of `main` `906dad7`)
1. **Extend `.agents/skills/debug-artefact-analyst/scripts/extract_debug_media.py`:**
   - Add audio-only voice memo extensions (`.m4a`, `.mp3`, `.ogg`, `.opus`, `.wav`): skip contact-sheet generation (`contact_sheets: []`), emit `<= 4 min` mono `16 kHz 32 kbps` MP3 chunks + `volumedetect` + optional `faster-whisper` index, and set `kind: "voice-note"` in `packet.json`.
2. **Update `.agents/skills/debug-artefact-analyst/SKILL.md` & `references/voxbridge-qa-checklist.md`:**
   - Add the Google Drive `inbox/` → `.debug-packets/_drive_inbox/` → PR branch (`dr/DR-NNN`) → `processed/` / `ignored/` workflow using the `gdrive` + `github` plugins.
   - Add the mandatory **PII redaction rule** (names/handles/notifications/emails/unrelated tabs).
   - Add **Android Firefox (`US-14`) QA checks** (mobile HUD viewport fit, touch targets, MediaSession lock-screen/notification controls, Android audio ducking/mic-vs-media capture, Kokoro-82M WASM memory stability).
3. **Update `docs/debug-reports/TEMPLATE.md` & `scripts/record-snapshot.py`:**
   - Add `kind` and `platform` frontmatter fields + PII reminder to `TEMPLATE.md`.
   - Parse `kind`/`platform` in `record-snapshot.py`, and add a CI-friendly mode that hydrates prior snapshots from `docs/voxbridge-architecture.html` when `.snapshots/` is empty on a fresh GitHub Actions runner.
4. **Add `.github/workflows/pages.yml`:**
   - Trigger on push to `main`: generate updated `voxbridge-architecture.html` (as `index.html` + `voxbridge-architecture.html` in Pages artifact) and deploy via `actions/upload-pages-artifact` + `actions/deploy-pages` (enable **Pages → Source: GitHub Actions** in repo Settings).

