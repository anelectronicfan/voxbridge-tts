---
name: debug-artefact-analyst
description: >-
  Use this skill when processing, triaging, or analyzing VoxBridge TTS screen
  recordings (.mp4, .mkv, .mov, .webm), standalone voice memos, or screenshots
  routed via `debug-artefact-suite` (`C:\repos\debug-inbox` /
  `C:\repos\debug-artefact-store`) into compact Git-tracked debug reports
  (`docs/debug-reports/DR-NNN-*.md`).
---

# VoxBridge Debug Artefact Analyst (Shared Suite Consumer — `debug-artefact-suite v0.3.1`)

Distills screen recordings, voice memos, and screenshots into concise,
Git-tracked Markdown reports (`docs/debug-reports/DR-NNN-*.md`) by consuming
reusable evidence packets from the standalone **`debug-artefact-suite`**
(`das`) and analyzing bounded media windows inside isolated read-only
subagents so the main conversation stays at **0 MB inline media**.

> **Prerequisite:** Requires `debug-artefact-suite` (`das`) installed locally
> (`DAS_EXE`, `PATH`, or `C:\repos\AntiGravity\debug-artefact-suite\.venv-gpu\Scripts\das.exe`).
> `scripts/process-debug-artefacts.py` fails fast with setup instructions if
> `das` is unavailable.

## Workflow

1. **Discover pending artefacts, VoxBridge queue & next `DR-NNN` ID**
   - `python scripts\process-debug-artefacts.py --scan`
   - Prints VoxBridge's next `DR-NNN` ID, scans `C:\repos\debug-inbox` (override
     with `--dir <folder>` or `VOXBRIDGE_ARTEFACTS_DIR`), and lists VoxBridge's
     `pending_review` handoffs from `C:\repos\debug-artefact-store`.
   - Queue only: `python scripts\process-debug-artefacts.py --queue`

2. **Ingest, route & dispatch via `debug-artefact-suite`**
   - Run `python scripts\process-debug-artefacts.py --all-pending` (or pass
     specific file paths). `--scene-frames` is enabled by default for OCR; pass
     `--no-scene-frames` to skip.
   - Generates content-addressed packets in
     `C:\repos\debug-artefact-store\packets\<artifact_id>\`:
     - `packet.json` & `SUMMARY.md` (multi-stream metadata, volume, silence gaps
       `>= 2.5s`, stream-aware window plan `<= 3.5 MB` each, `correlated_artifacts`).
     - Per-stream mono `16 kHz 32 kbps` MP3 chunks (`audio_s0_*`, `audio_s1_*`, ...).
     - `3×3` JPEG contact sheets + scene/periodic fallback frames + `ocr.json`.
     - Independent per-stream local ASR (`transcript_s0.{json,txt}`,
       `transcript_s1.{json,txt}`, and non-conflating `transcript_merged.txt`).
     - Optional `correlated_telemetry` (NVIDIA CSVs or `das telemetry-ring`
       sidecars aligned to video-relative `MM:SS`).
   - Do **not** re-run media extraction if a packet already exists.

3. **Pre-triage before writing reports (avoid junk DRs)**
   - **Silent false-starts:** If `packet.json` sets
     `likely_silent_false_start: true` (all audio streams silent & `< 25s`),
     skip creating a `DR-NNN` file and acknowledge with `--status dismissed`.
   - **Non-runtime screenshots / false-positive OCR routes:** Inspect
     `screenshot_compact.jpg` or `scene_frames/` in a read-only subagent; if
     unrelated to VoxBridge (e.g., sidebar text match), dismiss via `--ack` or
     override via `das override`.

4. **Analyze inside isolated read-only subagents (`<= 3.5 MB` media each)**
   - **Never load MP3s or contact sheets directly into the main conversation.**
   - Delegate each window in `packet.json["windows"]` to a read-only `research`
     subagent (run multiple subagents in parallel for multi-window videos).
   - Instruct each subagent to:
     - Read all `audio_chunks` and `contact_sheets` for its assigned window (and
       `transcript_merged.txt` / `transcript_sN.txt` only as searchable indexes).
     - **Mandatory multimodal audio listening:** Do NOT rely on Whisper text
       alone — ASR hides 2x onset syllable clipping, robotic artifacts, Kokoro
       vs. Browser Voice fallback shifts, and subtle pause gaps.
     - Keep streams separated (`[s0]`, `[s1]`, ...) and **add the window start
       offset** so all timestamps are **absolute `MM:SS`**.
     - Check every item in [voxbridge-qa-checklist.md](./references/voxbridge-qa-checklist.md).
     - Separate VoxBridge TTS narration from tester/friend mic or Discord
       commentary (label speakers, quote key observations with `MM:SS`,
       summarize off-topic chatter briefly).
     - Review `correlated_telemetry` anomalies (if present) for CPU/GPU/VRAM
       context alongside audio stalls.

5. **Write the debug report, update stories & close the queue item**
   - Use [TEMPLATE.md](../../../docs/debug-reports/TEMPLATE.md) and save as
     `docs/debug-reports/DR-NNN-YYYY-MM-DD-<browser>-<slug>.md`.
   - Always include `## Spoken Commentary & Feedback` (write
     `None (no voice commentary captured)` if only TTS/silence is present).
   - Update `docs/user-stories.json` statuses/acceptance notes when new bugs,
     verifications, or feature requests emerge.
   - Acknowledge the handoff in the shared store:
     `python scripts\process-debug-artefacts.py --ack <artifact_id> --status reported --report-ref docs/debug-reports/DR-NNN-...md`
     (or `--status dismissed --reason "..."`).
   - **Do NOT edit `src/` or delete raw recordings during triage.**

6. **Commit & verify snapshot hook**
   - Stage only the new/updated Markdown/JSON docs and commit.
   - `.githooks/post-commit` automatically runs `scripts/record-snapshot.py --from-git`
     and updates `.snapshots/voxbridge-architecture.html` (gitignored).
   - Only pass `--update-tracked-dashboard` when intentionally refreshing
     `docs/voxbridge-architecture.html` in Git.
