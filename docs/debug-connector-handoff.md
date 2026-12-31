# Shared debugging and testing suite — artifact connector handoff

**Cross-project requirement:** LP-ART-01 (user direction, 30 Dec 2026).  
**Status:** planned development story; not implemented. The current project is a **consumer** of a separate general-purpose debugging/testing suite, not its owner. The artifact connector is the first capability of that suite; reproducible test runs, diagnostic correlation and regression verification are potential later capabilities, not prerequisites.

## Observed problem and reusable implementation

The existing VoxBridge processor is a thin wrapper (`scripts/process-debug-artefacts.py`) over `.agents/skills/debug-artefact-analyst/scripts/extract_debug_media.py`. It already uses FFmpeg/ffprobe, budgeted mono audio chunks, contact sheets, packet JSON and optional local faster-whisper (CUDA with CPU fallback). The current `scan_artefacts()` iterates immediate children only, and determines pending status against names referenced in repo-specific DR reports. Application-specific subdirectories are therefore missed unless supplied explicitly. The current audio chunk command uses no explicit stream map; `transcribe_optional()` passes the whole media container to Whisper, rather than enumerating each track. Those are concrete extraction/triage limitations rather than a failure of the recorder.

A cross-project capture contained two AAC streams: one primarily outgoing microphone explanation, the other incoming remote speech; reviewing only one media track missed relevant context. A project discussion can occur while the recorder is attached to an unrelated executable, and the path is not reliable evidence of which repo the report belongs to. Treat these as reproducible acceptance cases; use synthetic or consented local fixtures, not raw media in Git.

## Desired decomposition

- **Capture inbox:** one project-neutral ingestion root, recursively discover allowed media types including capture-generated subdirectories. Preserve original paths and content; do not process while a file is still being written. Support explicit completion/batch signal and configurable quiet interval, without forcing continuous polling or recording.
- **Generic preprocessing:** stable artifact identity (e.g. content hash + metadata), reusable versioned evidence packet. Enumerate streams and explicit audio mapping (e.g. FFmpeg `-map 0:a:N`), timestamps relative to original capture and model/device/quality provenance for each ASR result; never invent speaker/application identity. Metadata, contact sheets, representative frames, screenshots/OCR as useful. Keep raw/derived sensitive evidence local and out of Git by default. Avoid duplicated transcription on rerun; retain errors and incomplete states.
- **Routing:** independently evaluate evidence and authorized project context, not path or executable alone. Zero, one or many potential destinations; uncertainty/private/out-of-scope remains unassigned. Record reason, allow manual override, and separate candidate classification from actual repo-write authority.
- **Connector/client contract:** standalone CLI/library or other suitable local interface first, optionally MCP adapter later. Each client repo can specify its allowed capture types, project context, analysis parameters, QA checklist, report schema, destination, retention and allowed write effects. No generic service should depend on project's source code or its governance. Respect local-only processing/model and machine capability; avoid arbitrary shell access or automatic publication.
- **Project-specific analysis:** consume a packet, use the project profile, request extra bounded evidence when needed, produce a repo-native source-linked diagnostic report; no duplicate generic media processing. Generic packet provenance should support later test and regression correlation.

## Acceptance / transition

1. Recursively discover files in nested application folders and ignore file-in-progress, false starts and already processed artifacts. Verify repeated scan, rename and replay don't duplicate work.
2. Use a two-audio-stream test clip with distinct speech; both transcripts and stream-specific timestamps are discoverable; avoid conflating different speakers or the source app. Retain acoustic listening for TTS QA, because ASR alone cannot judge onset clipping, robotic distortion or voice-engine fallback.
3. Run the same connector with two distinct repo-specific profiles; same evidence packet reused, correct independent reports, no private data or unauthorized changes cross project boundaries. Also test unrelated/unassigned file.
4. Verify pre-existing project debug workflow remains functional during migration; avoid changing active replay settings, moving/deleting originals, or forcing dependency duplication. Measure processing time/compute cost, coverage, failure handling and quality; make the smallest compatible extraction first.

No architecture, transport, standalone repository name, enrollment mechanism, or implementation is finalized. Do not implement duplicate independent extractors in consumer repositories. Reconcile the equivalent client stories and select a single shared code ownership path. Prototype safely in an isolated workspace and retain project-specific behavior; no production settings or data changes.

## VoxBridge consumer-specific adapter

Preserve the current `debug-artefact-analyst` skill's QA checklist, DR numbering, story status synchronization, media budget and Git snapshot behavior as project-local configuration/analysis rather than generic connector behavior. `scripts/process-debug-artefacts.py` can remain a compatibility entry point during the transition. Existing project path/env override support (`--dir`, `VOXBRIDGE_ARTEFACTS_DIR`) is useful for migration but is not a global inbox design. No `src/` changes are needed for this extraction.

## Phase A validation status (2026-12-31)

- Branch `chore/das-connector-validation` adds `.agents/debug-profile.json` (`write_policy: "handoff_only"`, `require_acoustic_listening: true`) for enrollment into the standalone `debug-artefact-suite` (`anelectronicfan/debug-artefact-suite`).
- Existing `scripts/process-debug-artefacts.py` and `.agents/skills/debug-artefact-analyst/scripts/extract_debug_media.py` remain **unchanged** and active until side-by-side validation is signed off.

## Phase B shim status (2026-12-31)

- Branch `chore/das-phase-b-shim` converts `scripts/process-debug-artefacts.py` into a thin compatibility shim over `debug-artefact-suite` (`das`), adding `--queue` and `--ack` while preserving `--scan`, `--all-pending`, `--dir`, and `VOXBRIDGE_ARTEFACTS_DIR`.
- `.agents/debug-profile.json` is live on `main` (`b5b2237`) and enrolled in `C:\repos\debug-artefact-store\config.json`.
- `.agents/skills/debug-artefact-analyst/scripts/extract_debug_media.py` remains **untouched** as an automatic fallback (`--legacy` or when `das` is unavailable) until Phase C sign-off.

## Phase C completed (2026-12-31)

- Retired duplicated `.agents/skills/debug-artefact-analyst/scripts/extract_debug_media.py` and removed `--legacy` fallback after live triage verification against `debug-artefact-suite@v0.3.1` (`DR-013` acknowledged via `--ack`).
- `scripts/process-debug-artefacts.py` now fails fast with clear setup guidance when `das` is absent.
- `scripts/setup-windows-gpu.ps1` no longer creates a duplicate `faster-whisper` `.venv-gpu` (points to `debug-artefact-suite` instead). Existing local `.venv-gpu` folder was left untouched for manual cleanup.
- `US-22` marked `done` referencing `debug-artefact-suite@v0.3.1`.
