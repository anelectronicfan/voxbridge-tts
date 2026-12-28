---
id: DR-008
date: 2026-12-27 00:19
source_recording: "Screen Recording 2026-12-27 at 12.19.25 am.mov"
browser: "Firefox"
page_tested: "https://en.wikipedia.org/wiki/Causal_loop_diagram + https://www.google.com/search?q=history+of+roblox"
commit: "edb9338"
status: "fixed"
stories: ["US-02", "US-03", "US-07", "US-08", "US-09"]
summary: "Post-edb9338 Firefox live check verified Wikipedia caption skipping and Google citation-rail removal, but uncovered a critical regression stripping inline entity links ('David Baszucki', 'Erik Cassel') in Google AI Overview plus lingering inline YouTube card & Wikipedia External Links noise."
---

# Debug Report: Live US-07/US-09 Check on Wikipedia & Google AI Overview (Entity-Link Strip Regression + YouTube/External Links Leaks)

## Test Setup
- **Mode:** Read Whole Page (triggered via right-click menu `VoxBridge Text-to-Speech → Read Whole Page (In-Browser AI — Kokoro Heart)`)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` speed throughout)
- **Pages Tested:**
  1. `en.wikipedia.org/wiki/Causal_loop_diagram` (`58` chunks extracted; played `1/58`–`12/58`, paused & audited chunk drawer through `58/58`, briefly resumed `21/58`)
  2. `google.com` search for `history of roblox` with expanded AI Overview (`24` chunks extracted; played `1/24`–`6/24`, paused & audited chunks `15`, `17`, `18`–`24`)
- **Recording:** 456.4s (7m 36s), 3024×1898, AAC stereo audio (TTS + silence only)

## Timeline of What Happened
- `00:08` – `00:19` — Triggered `Read Whole Page` on Wikipedia *Causal loop diagram*. Chunk `1/58` spoke `"Causal loop diagram."` first (left `Contents`, right `Appearance`, and top chrome cleanly skipped), followed by a ~4s synthesis gap.
- `00:19` – `00:56` — Spoke Chunks `2/58`–`5/58` cleanly in Kokoro Heart at `1x`. Right-hand animated diagram and its multi-bullet caption box (`Example of a positive reinforcing loop...`) were **cleanly skipped** (`US-07` verified). However, **partial highlight cutoffs** appeared on Chunks `2` (skipped leading `<b>` phrase `A causal loop diagram (CLD)`) and `4` (skipped first half of sentence).
- `00:57` – `02:30` — Spoke Chunks `6/58`–`12/58` stably with zero fallback (even during brief app-switch black frames at `01:33` and `02:07`). Chunk `7` spoke `+` as `"plus"`, whereas Chunk `8` silently dropped the Unicode minus sign `−` (`"A link marked indicates a negative relation..."`). Chunk `9` showed another leading partial highlight cutoff (`A positive causal link` unhighlighted). Tester paused cleanly mid-sentence on Chunk `12` at `02:30`.
- `02:30` – `04:30` — While paused, tester scrolled the chunk drawer down to `58/58`, revealing post-article **External links** content (`58. The story of what impacts cod population in the UK...` — roughly half of the 58 chunks came from end-of-article sections after Chunk `29`). Jumping while paused to Chunks `29` (`~03:31`, briefly showed `Synthesizing...` while staying paused) and `21` (`~03:48`) updated highlights without leaking audio; briefly resumed `21/58` (`04:25`–`04:30`).
- `04:39` – `05:33` — Switched to Google Search for `history of roblox`, expanded AI Overview (`Show more`), and triggered `Read Whole Page` (`24` chunks). Right-hand citation sidebar (`Wikipedia`, `YouTube`, `Show all`), inline citation pills, and organic results were **cleanly skipped** (`US-07` verified). Chunk `1/24` spoke `"AI Overview."` (`05:22`), followed by a ~9s synthesis gap before Chunk `2/24` (`05:33`).
- `05:33` – `05:53` — Spoke Chunks `2/24` and `3/24` cleanly while tester scrolled the chunk drawer, revealing **inline embedded YouTube card metadata** still extracted as Chunks `18`–`20` (`The ENTIRE History of Roblox in 12 Minutes`, `6.8K views · 4 months ago`, `YouTube · ...`) plus follow-up suggestions (`21`–`24`).
- `05:58` – `06:09` — **Critical regression on Chunk `4/24`:** Spoke `"Physics roots: Co-founders and previously worked on educational physics software..."` — completely dropping the inline entity names **`David Baszucki`** and **`Erik Cassel`**, and **failing to highlight Chunk 4** on the page.
- `06:09` – `07:36` — Chunk `5/24` preserved plain-text `"Baszucki and Cassel"` cleanly; tester paused during Chunk `6/24` (`06:29`) and audited Chunks `15/24` (highlighted cleanly), `19/24` (explicitly pointed cursor at `6.8K views · 4 months ago`), and `17/24` (highlighted cleanly right above the YouTube card) before moving to close the player (`07:28`).

## Expected vs. Observed
- **Expected:** `edb9338` skips Wikipedia sidebars/captions/end-of-article boilerplate and Google right-hand citation rails/inline YouTube embeds while preserving all body prose and entity links intact, with accurate full-sentence highlighting.
- **Observed:**
  - **Verified (`US-07`, `US-03`, `US-02`):** Wikipedia `Contents`/`Appearance`/right-side diagram captions and Google Search's right-hand citation sidebar + organic results were **cleanly skipped** with zero fallback or errors.
  - **Issue 1 — CRITICAL Regression (`US-03` / `US-07`, Inline entity links stripped in Google AI Overview):** Chunk `4/24` dropped `"David Baszucki"` and `"Erik Cassel"` (`"Co-founders and previously worked..."`), likely due to an over-broad Google link/chip exclusion selector in `edb9338`. Because extracted text diverged from DOM text, Chunk 4 also failed to highlight (`US-08`).
  - **Issue 2 — High (`US-03` / `US-07`, Inline YouTube card still leaks inside AI Overview):** Chunks `18`–`20` extracted the embedded YouTube card (`title`, `6.8K views · 4 months ago`, `YouTube · ...`); tester explicitly pointed at Chunk `19` (`06:54`).
  - **Issue 3 — High (`US-07`, Wikipedia post-article sections still extracted):** Roughly half of the 58 Wikipedia chunks (`30`–`58`) came from end-of-article sections (`See also` / `References` / `External links`), ending on an External Links entry (`Chunk 58`).
  - **Issue 4 — Medium (`US-08`, Partial leading highlight cutoffs on Wikipedia):** Chunks `2`, `4`, and `9` left the opening phrase/line unhighlighted (e.g., leading `<b>` markup on Chunk `2`).
  - **Issue 5 — Low (`US-08` & normalization):** Clicking Chunk `29` while paused briefly displayed `Synthesizing...` even though playback stayed paused; Unicode minus `−` was silently dropped in Chunk `8` (`"A link marked indicates..."`); ~9s synthesis gap after Google `"AI Overview."`.

## Transcript / Notice Text Captured
> **Notice banner:** None (zero fallback or error notices across both sites).
>
> **Wikipedia Chunk 8 (`01:28`, dropped minus `−`):** `A link marked indicates a negative relation...` *(DOM text: `A link marked − indicates a negative relation...`)*
>
> **Wikipedia Chunk 58 (`~03:14`, External Links leak):** `The story of what impacts cod population in the UK via National Centre for Research Methods — Thorough example of how CLD can be used to improve understanding of complex systems.`
>
> **Google AI Overview Chunk 4 (`05:58`, CRITICAL stripped entity names):** `Physics roots: Co-founders and previously worked on educational physics software at Knowledge Revolution founded 1989, including Interactive Physics and Working Model.` *(DOM text: `Co-founders David Baszucki and Erik Cassel previously worked...`)*
>
> **Google AI Overview Chunks 18–20 (`~05:46` & `06:54`, inline YouTube embed):** `18. The ENTIRE History of Roblox in 12 Minutes` / `19. 6.8K views · 4 months ago` / `20. YouTube · ...`

## Spoken Commentary & Feedback
None (no voice commentary captured).

## Signals & Likely Area
- **Suspected area:**
  - `src/content/readability.js`: tighten Google AI Overview link/citation exclusion selectors so inline clickable entity links inside body prose (`David Baszucki`, `Erik Cassel`) are NEVER stripped; add selector/filter for inline embedded YouTube video cards inside the AI Overview body; strip Wikipedia post-article sections (`See also`, `External links`, etc.) cleanly.
  - `src/content/highlighter.js`: fix leading partial highlight truncation on sentences starting with inline markup (`<b>`, links) on Wikipedia (`Chunks 2, 4, 9`).
  - `src/shared/text-processing.js`: map Unicode minus `−` (`U+2212`) to `"minus"` so math/diagram prose reads accurately.
  - `src/content/audio-queue.js` / `src/content/player-ui.js`: avoid showing `Synthesizing...` when jumping chunks while paused.
- **Follow-up action:** Fix the critical Google AI Overview inline-entity stripping regression immediately (and add a regression fixture to `scripts/test.py` covering inline entity `<a>` tags, inline YouTube embeds, and Wikipedia External Links).
