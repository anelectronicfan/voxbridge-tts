---
id: DR-001
date: 2026-12-26 18:06
source_recording: "Screen Recording 2026-12-26 at 6.06.28 pm.mov"
browser: "Firefox"
page_tested: "https://en.wikipedia.org/wiki/Causal_loop_diagram"
commit: "pre-5b836e0"
status: "fixed"
stories: ["US-01", "US-02"]
summary: "Firefox Read Selection with In-Browser Kokoro Heart stalled on Synthesizing for ~30s, then dropped the background connection and fell back to Browser Voice."
---

# Debug Report: Firefox Selection Stalls ~30s on Kokoro-82M Then Falls Back to Browser Voice

## Test Setup
- **Mode:** Read Selection (4-sentence lead paragraph; chunks `1/4`–`4/4`)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` speed)
- **Recording:** 96.3s, 3024×1964, no system audio captured

## Timeline of What Happened
- `00:00` – `00:27` — Opened Wikipedia's *Causal loop diagram* article in Firefox (with `about:debugging` and VoxBridge Settings tabs open) and highlighted the 4-sentence opening paragraph.
- `00:33` — Triggered `Read Selection` with `In-Browser AI — Kokoro Heart`. Floating player appeared showing `Synthesizing...` on chunk `1/4`.
- `00:33` – `01:00` — Player remained stuck on `Synthesizing...` (`1/4`) for nearly 30 seconds with no playback progress.
- `01:02` — Amber warning banner appeared: `Could not establish connection. Receiving end does not exist. — using Browser Voice fallback.` Playback immediately switched to `Speaking` (`1/4`) via Browser Voice.
- `01:03` – `01:30` — Browser Voice fallback read through chunks `1/4` to `4/4` (chunk `3/4` visible at `01:15`), finishing at `01:33` (`Finished reading.`, `4/4`).

## Expected vs. Observed
- **Expected:** In-browser Kokoro-82M synthesizes the selected paragraph and plays AI audio without losing the background script connection.
- **Observed:** After ~28–30 seconds of `Synthesizing...`, Firefox's MV3 background/event page disconnected (`Receiving end does not exist`), triggering an unnecessary fallback to Browser Voice for the entire selection.

## Transcript / Notice Text Captured
> **Notice banner:** `Could not establish connection. Receiving end does not exist. — using Browser Voice fallback.`
>
> **Chunk 1/4:** `A causal loop diagram (CLD) is a causal diagram that visualizes how different variables in a system are causally interrelated.`
>
> **Chunk 3/4:** `Causal loop diagrams are accompanied by a narrative which describes the causally closed situation the CLD describes.`

## Signals & Likely Area
- **Suspected area:** `src/content/audio-queue.js` (missing MV3 message-channel sleep retry) and `src/providers/kokoro-browser.js` / `src/background/index.js` (Firefox MV3 background script terminating after ~30s idle while Kokoro-82M loads/synthesizes).
- **Follow-up action:** Resolved in the Dec 26 18:25 stability pass (MV3 worker sleep retry + Firefox background keep-alive timer) and verified on Firefox in `DR-003` and `DR-006`.
