---
id: DR-007
date: 2026-12-26 21:58
source_recording: "Screen Recording 2026-12-26 at 9.58.03 pm.mov"
browser: "Firefox"
page_tested: "https://www.google.com/search?q=history+of+roblox"
commit: "234bdc9"
status: "verified"
stories: ["US-02", "US-03", "US-04", "US-05", "US-07", "US-08"]
summary: "Post-234bdc9 Firefox full run read all 22 Google AI Overview chunks cleanly with zero fallback or ONNX crashes, but surfaced severe 2x onset clipping, an unpausable buffering button, embedded YouTube & citation-card Markdown noise, and strong listener feedback."
---

# Debug Report: Full Google AI Overview Run on 234bdc9 (Stability Verified + 2x Clipping, Pause & Citation Polish)

## Test Setup
- **Mode:** Read Whole Page (triggered from right-click menu `VoxBridge: Text-to-Speech → Read Whole Page`; played `25` chunks from start through the first citation-card chunk)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` from `00:37`–`02:35` → `2x` from `02:35`–`04:12`)
- **Recording:** 526.9s (8m 47s), 3248×2122, AAC stereo audio (includes live tester + 2 Discord friends commentary; screen stays paused at Chunk 25 throughout `04:13`–`08:47`)

## Timeline of What Happened
- `00:00` – `00:21` — Started on the previous *Denver Airport* search tab in Firefox; Friend 1 suggested `history of roblox`, and Tester submitted the search (`00:18`–`00:21`).
- `00:22` – `00:36` — Google Search loaded with an AI Overview (plus an embedded YouTube card and right-hand citation sidebar). Tester right-clicked the AI Overview and selected `Read Whole Page (In-Browser AI - Kokoro Heart)`.
- `00:37` – `01:06` — Chunk 1 (`"AI Overview"`) spoke at `1x`, followed by a ~12s synthesis gap before Chunk 2 (`"Roblox began as a physics-inspired..."`, `00:50`–`01:06`). Highlighting on Chunk 2 stopped short of the final line (`"platform and public company."`).
- `01:07` – `02:27` — Spoke Chunks 3–8 in crisp Kokoro Heart at `1x` covering *Origins and Early Years (2003–2009)*, *Roots & Rebrand*, *Launch & Early Scenes*, *Economy & Subscriptions*, and *Expansion & Creator Economy (2010–2019)* with **zero Browser Voice fallback and zero ONNX crashes**. Notable early inter-chunk gaps occurred after Chunk 3 (~10s), Chunk 6 (~5s), and Chunk 8 (~8s); Chunk 4 highlighting cut off before `"before adopting Roblox."`.
- `02:28` – `02:40` — Chunk 9 (`Mobile & Console Push`) started at `1x`; around `02:35`–`02:39`, Tester switched speed up to **`2x`** mid-chunk.
- `02:45` – `03:44` — Auto-scrolled and spoke Chunks 10–18 (*DevEx & Loss of a Co-Founder*, *Growing Pains*, *Public Listing, Scale & Recent Shifts (2020–2026)*, *Pandemic Surge & IPO*, *Outages & Social Features*, *Safety, Regulation & Milestones*, closing recap prompt) at `2x` with much shorter gaps (~1–3s) and zero fallback. However, **leading-onset audio clipping** appeared immediately at `2x` (nearly every chunk dropped its first 1–2 syllables/word, and the voice sounded noticeably more synthetic).
- `03:45` – `04:03` — Extracted and spoke the **embedded YouTube video card** inside the AI Overview as Chunks 19–21 (`"[The] Entire History of Roblox in 12 Minutes"`, `"[76].9k views 4 months ago"`, `"YouTube Neklo"`), followed by a ~6s gap and Chunk 22 (`"If you'd like to dig deeper..."`).
- `04:04` – `04:12` — Playback spilled past the AI Overview into the **right-hand Wikipedia citation card**: Chunk 23 (`"Wikipedia"`), Chunk 24 (`"Roblox - Wikipedia"`), and Chunk 25 (highlighting and speaking the raw Markdown table snippet `#### Roblox | | Roblox | | --- | --- | ...`). While trying to stop playback at `2x`, the Pause button flipped into a non-interactive buffering/synthesizing state before Tester could click it.
- `04:13` – `04:30` — Tester successfully paused on Chunk 25 (`▶` visible), opened the speed menu briefly, and scrolled back to the top of the page. No notice or error banners appeared.
- `04:30` – `08:47` — Screen remained cleanly paused on Chunk 25 (Wikipedia citation highlight intact, occasional light scrolling) while Tester and two Discord friends discussed playback smoothness, comprehension retention, everyday use cases, and offline browser PDF reading.

## Expected vs. Observed
- **Expected:** Whole-page reading captures the entire Google AI Overview in order, stays reliably on Kokoro-82M without overlap crashes or fallback, skips embedded video/citation-card junk, preserves clean audio starts at `2x`, highlights full sentences, and lets the user pause at any instant (including during synthesis).
- **Observed:**
  - **Verified (`US-02` & `US-03`):** All 22 Google AI Overview chunks read end-to-end on `234bdc9` in Firefox with **zero Browser Voice fallback and zero ONNX overlap crashes**, plus noticeably smoother pacing than prior builds.
  - **Issue 1 (`US-02` / `US-05`, Severe `2x` leading-onset audio clipping & voice artifacts — High):** Virtually every chunk played at `2x` (`02:45`–`04:12`) lost its first 1–2 syllables/word (`"DevEx"` → `"Vex"`, `"Growing"` → `"ing"`, `"Public"`/`"For"`/`"If"`/`"The"` dropped, `"Roblox"` → `"oblocks"`), alongside trailing year garbling (`"2013"` → `"203rd"`, `"2026"` → `"2020x"`) and robotic voice artifacts.
  - **Issue 2 (`US-08`, Pause blocked during synthesis/buffering — High):** At `2x` speed, rapid chunk transitions flipped the Play/Pause button into a non-interactive buffering/synthesizing state before Tester could click Pause (`04:04`–`04:19`).
  - **Issue 3 (`US-07`, Right-hand citation-card Markdown noise — High):** Whole-page extraction walked out of the AI Overview into the right-hand Wikipedia citation card (`Chunks 23–25`), speaking raw Markdown table syntax (`#### Roblox | | Roblox | | --- | --- | ...`) as gibberish (`"slash Roblox Roblox Roblox lo..."`).
  - **Issue 4 (`US-07`, Embedded YouTube card metadata extracted — Medium):** Embedded YouTube card inside the AI Overview (`Chunks 19–21`: title, view count, channel) was read aloud; Tester explicitly flagged removing it.
  - **Issue 5 (`US-08`, Partial highlight cutoff — Medium):** Chunk 2 stopped highlighting before `"platform and public company."`, and Chunk 4 stopped before `"before adopting Roblox."`.
  - **Issue 6 (`US-02`, Early inter-chunk latency gaps at `1x` — Medium):** Noticeable synthesis pauses after Chunk 1 (~12s), Chunk 3 (~10s), Chunk 6 (~5s), Chunk 8 (~8s), and the YouTube card (~6s), alongside minor `1x` pronunciation quirks (`"September 1"` → `"September one"`, `"Robux"` → `"Raw-bucks"`).

## Transcript / Notice Text Captured
> **Notice banner:** None (no fallback or error banners appeared across the entire 8m 47s run).
>
> **Chunk 2 (first prose chunk, `00:50`–`01:06`):** `Roblox began as a physics-inspired block-building project by David Baszucki and Erik Cassel in the mid-2000s, officially launching on September 1, 2006, and has since grown into a massive user-generated game platform and public company.`
>
> **Chunks 19–21 (embedded YouTube card, `03:45`–`03:50`):** `"[The] Entire History of Roblox in 12 Minutes"` → `"[76].9k views 4 months ago"` → `"YouTube Neklo"`
>
> **Chunk 25 (right-hand Wikipedia citation card raw Markdown, `04:11`–`04:12`):** `#### Roblox | | Roblox | | --- | --- | | Logo used since 2022 | | Logo used since 2022 | | Developer | Roblox Corporation | |` (spoken aloud as `"slash Roblox Roblox Roblox lo..."` before pause)
>
> **Sample `2x` onset clipping (`02:45`–`04:06`):** `"DevEx & Loss of a Co-Founder"` → `"Vex and loss of co-founder"`; `"Public Listing, Scale & Recent Shifts"` → `"Listing, Scale & Recent Shifts"`; `"Pandemic Surge & IPO"` → `"demic surge and IPO"`; `"Roblox - Wikipedia"` → `"oblocks Wikipedia"`.

## Spoken Commentary & Feedback
Voice recording includes **Tester (developer)** and two Discord friends (**Friend 1**, female podcast listener multitasking in a game; **Friend 2**, male, referred to as "Stosh"):

- `00:05` – `00:21` **(Test kickoff):** Tester asks for another Google search (`"All right, I am testing again. Give me another Google search."`); Friend 1 suggests `"the history of Roblox"`.
- `01:19` – `01:36` **(Lookahead / pre-buffering note):** Right after the ~10s silence between Chunks 3 and 4, Tester notes the player `"should probably like be able to..."` pre-load/look ahead to eliminate early pauses.
- `02:42` – `02:44` **(Voice naturalness at `2x`):** Immediately after switching to `2x`, Friend 2 laughs: `"Oh, now it sounds like the AI, I know."`
- `03:00` – `03:27` **(Pacing & cadence check):** Tester asks if buffering is keeping up at `2x`; Friend 1 confirms `"Yeah, it's not having big pauses"` and says remaining short gaps are `"not as noticeable."`
- `03:43` – `03:45` **(Extraction filter request):** As the embedded YouTube card starts reading, Tester remarks: `"Oh, I should probably get rid of the YouTube..."`
- `04:04` – `04:21` **(Pause-during-buffering bug & Markdown gibberish):** Tester tries to stop playback on the citation card (`"I'm gonna stop... Wait?"`), then explains: `"Oh, it was going so fast, I couldn't hit the pause button in time before it turned into a buffering button."` Friend 1 laughs and mimics the Markdown table output (`"Roblox slash slash Roblox"`).
- `04:22` – `04:55` **(Smoothness improvement & automated testing):** Asked for impressions, Friend 1 says `"That was good"` and Friend 2 adds `"I think it's better than last time, like it's more smooth."` Tester credits the new automated test suite (`234bdc9`): `"This time I set up some automated testing. And so it just did like a couple loops of like testing and then working around that..."`
- `04:58` – `06:28` **(Spontaneous retention check):** Tester quizzes both friends on Roblox history (`"Let's review. So, tell me about the history of Roblox, guys."`). Despite actively playing a game during playback, Friend 1 accurately recalls ~5 details (2000s origin, 2008 creator pivot, `"model trains"`, co-founder dying of cancer, `"100 million users"`), attributing it to being a frequent podcast listener.
- `06:28` – `07:36` **(Target everyday use cases vs. screen readers):** Friend 1 validates background listening during `"tedious, mindless tasks"` and specifically calls out **`"random Wikipedia pages that we look at"`** (`06:44`). Tester highlights read-along + glance-away continuity (`06:50`–`07:07`: looking at your phone for half a second without losing your place) and differentiates VoxBridge from OS accessibility screen readers (`07:22`–`07:36`: `"that text-to-speech is not like pleasant to listen to"`).
- `07:42` – `08:38` **(Engine roadmap & offline PDF goal — `US-04`):** Tester notes local hardware and cloud API backends (`OpenAI` etc.) are wired up but not yet live-tested, and emphasizes getting pure **in-browser offline execution** working well first—specifically mentioning **offline browser PDF reading** (`08:08`–`08:22`: `"this should work offline as well. So it would work for your PDFs and stuff if you use your browser for your PDFs"`), rather than relying on local hardware `"brute force"` (`08:24`–`08:38`).

## Signals & Likely Area
- **Suspected area:**
  - `src/content/audio-queue.js` & `src/providers/kokoro-browser.js`: investigate **leading-onset audio clipping at `2x` speed** (e.g., Web Audio / `HTMLAudioElement` playback start / `playbackRate` ramp or trimmed leading silence before audio buffers settle) and lookahead prefetch scheduling to reduce early `1x` gaps.
  - `src/content/player-ui.js` & `src/content/audio-queue.js`: keep the Play/Pause button immediately clickable to pause/abort even while `Synthesizing...` / buffering (`US-08`).
  - `src/content/readability.js` & `src/shared/text-processing.js`: exclude Google AI Overview right-hand citation cards and embedded YouTube video cards, and strip raw Markdown table syntax (`####`, `| --- |`) (`US-07`).
  - `src/content/highlighter.js`: fix early highlight truncation on inline-formatted sentences like Chunks 2 and 4 (`US-08`).
- **Follow-up action:**
  1. Investigate and fix `2x` leading-onset audio clipping (`US-02` / `US-05`).
  2. Implement always-clickable Pause during synthesis (`US-08`) and filter Google citation cards + embedded YouTube cards (`US-07`).
  3. Re-verify Chrome post-model-cache handoff (`DR-004` / `US-02`) on `234bdc9`, and track **offline browser PDF reading** as a candidate future user story (`US-04` / new story).
