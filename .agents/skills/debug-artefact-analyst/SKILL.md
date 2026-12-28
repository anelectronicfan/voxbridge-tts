---
name: debug-artefact-analyst
description: >-
  Use this skill when processing, triaging, or analyzing VoxBridge TTS screen
  recordings (.mp4, .mkv, .mov, .webm) or screenshots from
  `../voxbridge user debug artefacts/` (or user-uploaded media) into compact
  Git-tracked debug reports (`docs/debug-reports/DR-NNN-*.md`).
---

# VoxBridge Debug Artefact Analyst (Gen 2 Standard)

Distills large screen recordings and screenshots into concise, Git-tracked
Markdown reports (`docs/debug-reports/DR-NNN-*.md`) using budgeted `ffmpeg`
packets and isolated read-only subagents so the main conversation stays at
**0 MB inline media**.

## Workflow

1. **Discover pending artefacts & next `DR-NNN` ID**
   - Windows (PowerShell):
     `.\.venv-gpu\Scripts\python.exe scripts\process-debug-artefacts.py --scan`
   - macOS / Linux / Cloud VM:
     `python3 scripts/process-debug-artefacts.py --scan`
   - Optional overrides: `--dir <folder>` or `VOXBRIDGE_ARTEFACTS_DIR`.
   - Matching normalizes Unicode spaces (including macOS QuickTime `U+202F`).

2. **Extract compact debug packets** (`.debug-packets/<slug>/`, gitignored)
   - Run `./scripts/extract_debug_media.py --all-pending` (or via
     `scripts/process-debug-artefacts.py --all-pending`, or pass specific files).
   - Generates:
     - `packet.json` & `SUMMARY.md` (metadata, volume levels, silence gaps
       `>= 2.5s`, subagent windows, tile timestamps, budget totals).
     - Mono `16 kHz 32 kbps` MP3 chunks (`<= 4 min` each).
     - `3×3` JPEG contact sheets (`scale=466:-2`, `-q:v 6`, width `<= 1398px`).
     - Optional `transcript.txt` / `transcript.json` via `faster-whisper` on
       Windows RTX 5080 (`cuda`/`float16`) when `.venv-gpu` is installed.
   - Add `--scene-frames` if you need crisp single frames for UI banners.

3. **Pre-triage before writing reports (avoid junk DRs)**
   - **Silent false-starts:** If `packet.json` sets
     `likely_silent_false_start: true` (`< 25s` and `max_volume_db <= -60 dB`),
     skip creating a `DR-NNN` file and report it briefly in chat.
   - **Non-runtime screenshots:** Inspect `screenshot_compact.jpg` in a read-only
     subagent; skip OS/IDE/GitHub setup captures that do not show VoxBridge.

4. **Analyze inside isolated read-only subagents (`<= 3.5 MB` media each)**
   - **Never load MP3s or contact sheets directly into the main conversation.**
   - Delegate each window in `packet.json["windows"]` to a read-only `research`
     subagent (run multiple subagents in parallel for `> 10 min` videos).
   - Instruct each subagent to:
     - Read all `audio_chunks` and `contact_sheets` for its assigned window (and
       `transcript.txt` only as a searchable index, if present).
     - **Mandatory multimodal audio listening:** Do NOT rely on Whisper text
       alone — ASR hides 2x onset syllable clipping, robotic artifacts, Kokoro
       vs. Browser Voice fallback shifts, and subtle pause gaps.
     - **Add the window start offset** (from `offset_note` in `packet.json`) to
       every intra-chunk time so all timestamps are **absolute `MM:SS`**.
     - Check every item in [voxbridge-qa-checklist.md](./references/voxbridge-qa-checklist.md).
     - Separate VoxBridge TTS narration from tester/friend mic or Discord
       commentary (label speakers, quote key observations with `MM:SS`, note
       off-topic chatter ranges briefly).

5. **Write the debug report & update tracking metadata**
   - Use [TEMPLATE.md](../../../docs/debug-reports/TEMPLATE.md) and save as
     `docs/debug-reports/DR-NNN-YYYY-MM-DD-<browser>-<slug>.md`.
   - Always include `## Spoken Commentary & Feedback` (write
     `None (no voice commentary captured)` if only TTS/silence is present).
   - Update `docs/user-stories.json` statuses/acceptance notes when new bugs,
     verifications, or feature requests emerge.
   - **Do NOT edit `src/` or delete raw recordings during triage.**

6. **Commit & verify snapshot hook**
   - Stage only the new/updated Markdown/JSON docs and commit.
   - `.githooks/post-commit` automatically runs `scripts/record-snapshot.py --from-git`
     and updates `.snapshots/voxbridge-architecture.html` (gitignored).
   - Only pass `--update-tracked-dashboard` when intentionally refreshing
     `docs/voxbridge-architecture.html` in Git.
