---
id: DR-001
date: YYYY-MM-DD HH:MM
source_recording: "Screen Recording YYYY-MM-DD at H.MM.SS pm.mov"
browser: "Chrome / Firefox"
page_tested: "https://..."
commit: "5b836e0"
status: "open" # open | fixed | verified | info
stories: ["US-03"]
summary: "One-sentence plain-English summary of what happened in this test run."
---

# Debug Report: Short Descriptive Title

## Test Setup
- **Mode:** Read Whole Page / Read Selection
- **Preset / Provider:** e.g., In-Browser AI — Kokoro Heart / Voicebox
- **Chunking Flow:** Sentence / Balanced / Paragraph / Full

## Timeline of What Happened
- `00:00` — Triggered VoxBridge from right-click menu on ...
- `00:04` — Floating player appeared showing ...
- `00:12` — Issue observed: ...

## Expected vs. Observed
- **Expected:** ...
- **Observed:** ...

## Transcript / Notice Text Captured
> Paste any player notice banner, error message, or first/last transcript snippet seen in the recording.

## Spoken Commentary & Feedback
> If the recording includes microphone or voice-chat audio (e.g., user commentary or Discord feedback), summarize or quote key observations, reactions, and feature requests with timestamps (`MM:SS`). Write `None (no voice commentary captured)` if only TTS/silent audio is present.

## Signals & Likely Area
- **Suspected area:** e.g., `src/content/readability.js` (DOM extraction) / `src/content/audio-queue.js` (playback)
- **Follow-up action:** ...
