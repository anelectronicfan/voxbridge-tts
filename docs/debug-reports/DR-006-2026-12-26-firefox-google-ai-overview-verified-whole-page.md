---
id: DR-006
date: 2026-12-26 20:56
source_recording: "Screen Recording 2026-12-26 at 8.56.20 pm.mov"
browser: "Firefox"
page_tested: "https://www.google.com/search?q=the+denver+airport+conspiracy+theories"
commit: "5b836e0"
status: "verified"
stories: ["US-03", "US-02", "US-05"]
summary: "Live Firefox verification of US-03: Read Whole Page captured and read the full Google Search AI Overview in exact order (even when triggered collapsed) with zero fallback."
---

# Debug Report: Live Verification of Google Search AI Overview Extraction in Firefox

## Test Setup
- **Mode:** Read Whole Page (`75` chunks extracted; tested `1/75` through `10/75`)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` speed)
- **Recording:** 224.2s, 3248×2122, AAC stereo audio

## Timeline of What Happened
- `00:00` – `00:20` — Loaded Google Search for `the denver airport conspiracy theories` in Firefox with the AI Overview **initially collapsed** (`Show more` button visible) and triggered `Read Whole Page` (`75` chunks queued).
- `00:21` – `00:27` — Floating player appeared showing `Synthesizing...` on chunk `1/75` (`"AI Overview"`), immediately highlighting the `"AI Overview"` heading on the page.
- `00:28` – `00:29` — Spoke `1/75` (`"AI Overview"`) in clean Kokoro Heart audio, followed by a ~12.5s synthesis pause (`00:29`–`00:41`).
- `00:41` – `01:12` — Spoke `2/75` (`"Denver International Airport (DEN) is famous..."`), `3/75` (`"There is no evidence..."`), and `4/75` (`"The Biggest Claims vs. Reality"`) in exact top-to-bottom order. Around `00:55` (during `2/75`), the user clicked `Show more` to expand the AI Overview; playback and highlighting continued uninterrupted.
- `01:19` – `02:23` — After a ~7.5s synthesis gap (`01:12`–`01:19`), read seamlessly through chunks `5/75`–`10/75` (`Underground bunkers & NORAD tunnels`, `The "New World Airport Commission" & Freemasons`, `Swastika-shaped runways`, `Apocalyptic murals & codes`) with crisp Kokoro-82M audio and accurate inline-formatted highlighting (`<strong>`, `<em>`).
- `02:23` – `03:44` — User paused at `10/75` (`02:23`), scrolled briefly to inspect the page, and left the recording idle until stop.

## Expected vs. Observed
- **Expected:** `Read Whole Page` captures Google Search AI Overview headings, intro paragraphs, and bullet points in reading order before organic results, highlights spoken sentences accurately, and stays on Kokoro-82M without fallback.
- **Observed:**
  - **Verified (`US-03` & `US-02`):** Full Google AI Overview prose, headings, and collapsed-behind-`Show more` bullet points were extracted in exact order (`75` chunks) and read aloud in Kokoro Heart with **zero Browser Voice fallback**.
  - **Minor polish 1 (Highlight truncation):** On `3/75` (contains Google's native blue highlight span), the purple highlight stopped slightly early at `exhibits and mar` (missing `keting campaigns.`). On `10/75`, highlighting stopped at the em-dash after `(removed in 2018)—` rather than covering the remainder of the sentence.
  - **Minor polish 2 (Startup/gap latency):** ~28s initial synthesis before `1/75` plus ~12.5s pause between `1/75` and `2/75` (likely prefetch not yet complete while `1/75` was a 2-word heading).
  - **Minor polish 3 (TTS symbol reading):** Kokoro spoke `vs.` as `"V S"` and `~7,000-foot` as `"tilde 7,000-foot"`.

## Transcript / Notice Text Captured
> **Notice banner:** None (no fallback triggered).
>
> **Chunk 1/75:** `AI Overview`
>
> **Chunk 2/75:** `Denver International Airport (DEN) is famous for spawning decades of New World Order, bunker, and supernatural rumors—mostly fueled by its massive 1995 opening delays (16 months late and nearly $2 billion over budget), sprawling footprint, and unsettling art.`
>
> **Chunk 8/75:** `It was actually a temporary opening-festivities committee named after Antonín Dvořák's New World Symphony.`

## Signals & Likely Area
- **Suspected area:** `src/content/readability.js` (confirmed working for Google Search AI Overview, including collapsed sections); minor polish opportunities in `src/content/highlighter.js` (highlight length calculation across styled `<mark>`/em-dash spans) and `src/shared/text-processing.js` (optional pronunciation cleanup for `~` and `vs.`).
- **Follow-up action:** `US-03` Google AI Overview extraction is now live-verified on Firefox. Still worth running a quick live check on Google **AI Mode** and on **Chrome** before marking `US-03` completely closed.
