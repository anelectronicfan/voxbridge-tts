# VoxBridge TTS — Agent Guidelines

- **Build & test before committing `src/` changes:** run `python3 scripts/build.py` (or `python scripts/build.py` on Windows) and `python3 scripts/test.py` (auto-selects `jsc`, falls back to Node.js).
- **Keep generated/raw files out of Git:** never commit `dist/`, `src/vendor/`, `.snapshots/`, `.debug-packets/`, `.venv-gpu/`, raw `.mov`/`.mp4`/`.mkv`/`.webm` recordings, or secrets.
- **Debug-artefact triage:** activate the `debug-artefact-analyst` skill for screen recordings or screenshots in `../voxbridge user debug artefacts/`. Keep `src/` untouched during triage, do not delete raw recordings, and never load raw audio/image packets directly into the main chat (isolate them in read-only subagents under `3.5 MB` each).
- **Stories & snapshots:** keep `docs/user-stories.json` and `docs/debug-reports/DR-*.md` `status` synced when filing or fixing bugs. Enable tracked Git hooks once per clone via `python3 scripts/install-hooks.py` (`.githooks/post-commit` updates gitignored `.snapshots/voxbridge-architecture.html`).
- **Windows RTX 5080 note:** use `.venv-gpu\Scripts\python.exe scripts\process-debug-artefacts.py` for optional CUDA `float16` `faster-whisper` commentary indexing, while always using multimodal MP3 listening for acoustic TTS QA.
