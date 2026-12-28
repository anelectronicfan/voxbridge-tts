---
id: DR-003
date: 2026-12-26 18:31
source_recording: "Screen Recording 2026-12-26 at 6.31.53 pm.mov"
browser: "Firefox"
page_tested: "https://en.wikipedia.org/wiki/Causal_loop_diagram"
commit: "pre-5b836e0"
status: "fixed"
stories: ["US-02", "US-05", "US-07"]
summary: "Firefox Whole-Page playback stayed on clean Kokoro-82M AI audio with zero fallback, but started on the sidebar figure caption before the article lead and read citation markers aloud."
---

# Debug Report: Firefox Whole-Page Kokoro Stability Verified, but Wikipedia Reads Figure Caption First

## Test Setup
- **Mode:** Read Whole Page (`77` chunks extracted; tested `1/77` through `9/77`)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` speed)
- **Recording:** 138.6s, 3248×2122, AAC stereo audio (downscaled copy `-1.mov` matches this exact recording)

## Timeline of What Happened
- `00:00` – `00:04` — Right-clicked Wikipedia's *Causal loop diagram* article and selected `VoxBridge Text-to-Speech > Read Whole Page (In-Browser AI — Kokoro Heart)`.
- `00:05` – `00:27` — Floating player appeared showing `Synthesizing...` (`1/77`) for ~23s during Kokoro-82M cold warmup.
- `00:28` – `01:04` — **Clean Kokoro-82M AI speech began with no Browser Voice fallback.** However, chunks `1/77`–`4/77` read the right-floated diagram's `<figcaption>` bullets first instead of the article intro, speaking `[notes 1]` verbatim and splitting `[1]` into a trailing `R.[` (`3/77`) followed by a lone `"1."` chunk (`4/77`).
- `01:04` – `01:11` — ~6.7s synthesis pause while preparing chunk `5/77`.
- `01:11` – `01:23` — Chunk `5/77` finally jumped to the article's lead paragraph (`"A causal loop diagram (CLD)..."`) and `6/77` (`"The diagram consists..."`). No page highlight appeared on `5/77` (which contains bold/link inline tags).
- `01:27` – `02:01` — Spoke chunks `7/77`–`9/77` smoothly in Kokoro Heart. While speaking `8/77`, the previous sentence (`7/77`) remained highlighted on screen; `9/77` (plain text without inline links) highlighted accurately.
- `02:02` – `02:18` — User paused playback at `9/77`.

## Expected vs. Observed
- **Expected:** Whole-page reading starts at the article's lead paragraph, skips superscript footnote brackets (`[notes 1]`, `[1]`), and highlights every spoken sentence accurately.
- **Observed:**
  - **Pass (`US-02`):** Zero fallback to Browser Voice across 9 consecutive chunks; Kokoro-82M audio quality was clean and natural throughout.
  - **Issue 1 (Reading order):** Because Wikipedia places its right-floated `<figure>` before the first `<p>` in DOM order, `Read Whole Page` read the diagram caption (`1/77`–`4/77`) before the article introduction (`5/77`).
  - **Issue 2 (Citation noise):** Wikipedia footnote markers (`[notes 1]`, `[1]`) were kept in extracted text and split awkwardly across sentence boundaries (`R.[` / `1.`).
  - **Issue 3 (Highlight misses):** Sentences containing inline `<b>`/`<a>` tags (`5/77`, `8/77`) failed to update the page highlight (note: `highlighter.js` received a split-span improvement later at 20:31).

## Transcript / Notice Text Captured
> **Notice banner:** None (no fallback triggered).
>
> **Chunk 1/77 (figure caption):** `Example of a positive reinforcing loop between two values: The amount of the Bank balance will affect the amount of the Earned interest...`
>
> **Chunk 3/77 (split citation):** `The causal effect between these variables forms a positive reinforcing loop, represented by the green arrow R.[`
>
> **Chunk 5/77 (actual lead paragraph):** `A causal loop diagram (CLD) is a causal diagram that visualizes how different variables in a system are causally interrelated.`

## Signals & Likely Area
- **Suspected area:** `src/content/readability.js` (DOM extraction includes `<figcaption>` / `.thumbcaption` ahead of body `<p>` and does not strip `sup.reference` / `[1]` / `[notes 1]` citation nodes), `src/content/highlighter.js` (inline span matching on `5/77` and `8/77`).
- **Follow-up action:** Consider filtering or deprioritizing `<figure>`/`<figcaption>` and stripping `sup.reference` footnote brackets in `src/content/readability.js`, and re-test Wikipedia highlighting on `5b836e0`+ to verify the 20:31 `highlighter.js` span fix.
