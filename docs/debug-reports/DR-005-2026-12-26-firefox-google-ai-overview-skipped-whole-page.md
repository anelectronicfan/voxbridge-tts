---
id: DR-005
date: 2026-12-26 20:07
source_recording: "Screen Recording 2026-12-26 at 8.07.26 pm.mov"
browser: "Firefox"
page_tested: "https://www.google.com/search?q=mcu+female+characters"
commit: "pre-5b836e0"
status: "fixed"
stories: ["US-03", "US-05"]
summary: "Read Whole Page on Google Search skipped all AI Overview prose and headings, starting on bottom bullet prompts and right-hand citation cards instead."
---

# Debug Report: Google Search AI Overview Prose Skipped During Read Whole Page

## Test Setup
- **Mode:** Read Whole Page (`21` chunks extracted)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` speed, toggled to `2x` and back to `1x` mid-run)
- **Recording:** 139.1s, 3248×2122, AAC stereo audio

## Timeline of What Happened
- `00:00` – `00:04` — On Google Search for `mcu female characters` (showing an expanded AI Overview with intro paragraph and *Core Avengers & Guardians* character list), right-clicked `VoxBridge Text-to-Speech > Read Whole Page (In-Browser AI — Kokoro Heart)`.
- `00:13` – `00:28` — Playback began in Kokoro Heart with zero fallback, **but completely skipped the AI Overview intro paragraph and character entries**, starting at `1/21` with the follow-up `<li>` bullet list at the bottom of the AI Overview (`"Preferred angle..."`, `"Specific characters..."`, `"Format focus..."`).
- `00:29` – `01:12` — Chunks `4/21`–`9/21` jumped into the right-hand source citation cards (`Reddit · r/Marvel`, `8 Mar 2026 — Agents of S.H.I.E.L.D.`, `Variety The 25 Best Female Marvel Characters`, `Marvel Cinematic Universe Wiki Category:Females...`), highlighting those sidebar cards while ignoring the main AI Overview body.
- `01:02` – `01:12` — User opened the speed selector (`2x` → `1x` on `7/21`); audio briefly slowed dramatically on `"and a fellow member of the Black Widows"` before normalizing.
- `01:23` – `01:35` — User skipped forward through chunks: `10/21` extracted a garbled fragment (`"T..."`, spoken as `"T"`), `11/21` spoke `"Web results"`, and `16/21` jumped to organic search results (`"All MCU Actresses So Far"` on IMDb).
- `01:36` – `02:19` — User clicked Previous repeatedly back to `1/21` (`Preferred angle...`) to confirm the entire top AI Overview block was missing; while `1/21` was `Synthesizing...`, an earlier highlight remained visible on the Reddit citation card.

## Expected vs. Observed
- **Expected:** `Read Whole Page` captures the Google Search AI Overview prose (`"The Marvel Cinematic Universe (MCU) features hundreds of female characters..."`), headings (`"Core Avengers & Guardians"`), and character summaries in top-to-bottom reading order before citations or organic results.
- **Observed:** Because Google Search renders AI Overview paragraphs inside nested `<div>`/`<span>` containers rather than semantic `<p>` tags, the pre-fix `readability.js` missed the main AI Overview body entirely and only extracted `<li>` bullets, sidebar citation cards, a truncated `"T..."` fragment, and organic result titles.

## Transcript / Notice Text Captured
> **Notice banner:** None (Kokoro-82M audio stayed active with no fallback).
>
> **Chunk 1/21 (skipped entire top AI Overview):** `Preferred angle (power rankings, comic-to-MCU differences, watch order, or upcoming appearances)`
>
> **Chunk 5/21 (sidebar citation card):** `8 Mar 2026 — Agents of S.H.I.E.L.D.`
>
> **Chunk 10/21 (fragment):** `T...`
>
> **Chunk 16/21 (organic result):** `All MCU Actresses So Far`

## Signals & Likely Area
- **Suspected area:** `src/content/readability.js` (missing `div`/`span` prose & Google AI Overview container extraction), plus secondary UI polish in `src/content/audio-queue.js` / `src/content/player-ui.js` (playback rate change dip when switching speed mid-chunk) and `src/content/highlighter.js` (clearing stale highlight immediately when skipping to a synthesizing chunk).
- **Follow-up action:** Core `US-03` Google AI Overview extraction bug was fixed at 20:31 (`5b836e0`) and verified live in `DR-006`. Keep an eye on speed-toggle audio smoothness and stale highlights during rapid Previous/Next skipping as minor `US-05` polish items.
