---
id: DR-002
date: 2026-12-26 18:12
source_recording: "Screen Recording 2026-12-26 at 6.12.25 pm.mov"
browser: "Firefox"
page_tested: "https://en.wikipedia.org/wiki/Causal_loop_diagram"
commit: "pre-5b836e0"
status: "fixed"
stories: ["US-01", "US-02"]
summary: "Reproduced the ~30s Firefox background disconnect and Browser Voice fallback on a single selected sentence; confirmed abbreviation chunking kept i.e. intact."
---

# Debug Report: Repro of Firefox ~30s Kokoro-82M Disconnect on Single-Sentence Selection

## Test Setup
- **Mode:** Read Selection (1 sentence containing `i.e.`; chunk `1/1`)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` speed)
- **Recording:** 62.1s, 3248×2122, no system audio captured (two downscaled copies `-1.mov` and `-2.mov` match this exact recording)

## Timeline of What Happened
- `00:00` – `00:06` — Highlighted the first sentence of the second paragraph on Wikipedia (*Causal loop diagram*) and right-clicked `VoxBridge Text-to-Speech > Read Selection (In-Browser AI — Kokoro Heart)`.
- `00:09` — Floating player appeared showing `Synthesizing...` (`1/1`), properly keeping the sentence intact despite the `i.e.` abbreviation.
- `00:10` – `00:37` — Player remained stalled on `Synthesizing...` for ~28–30 seconds.
- `00:39` — Amber notice banner appeared (`Could not establish connection. Receiving end does not exist. — using Browser Voice fallback.`) and status changed to `Speaking` (`1/1`).
- `00:40` – `01:00` — Browser Voice spoke the single sentence and reached `Finished reading.` (`1/1`) by `01:02`.

## Expected vs. Observed
- **Expected:** Kokoro-82M synthesizes and speaks the single selected sentence directly in Firefox without falling back to Browser Voice.
- **Observed:** Consistent ~30-second stall on `Synthesizing...` followed by a dropped background connection (`Receiving end does not exist`) and fallback to Browser Voice. On the positive side, right-click menu triggering (`US-01`) and `i.e.` abbreviation chunking (`text-processing.js`) worked cleanly.

## Transcript / Notice Text Captured
> **Notice banner:** `Could not establish connection. Receiving end does not exist. — using Browser Voice fallback.`
>
> **Chunk 1/1:** `The words with arrows coming in and out represent variables, or quantities whose value changes over time and the links represent a causal relationship between the two variables (i.e., they do not represent a material flow).`

## Signals & Likely Area
- **Suspected area:** `src/content/audio-queue.js` and `src/background/index.js` / `src/providers/kokoro-browser.js` (Firefox MV3 event page ~30s timeout during Kokoro synthesis).
- **Follow-up action:** Resolved in the Dec 26 18:25 stability pass (Firefox keep-alive + MV3 retry) and verified fixed in `DR-003` and `DR-006`.
