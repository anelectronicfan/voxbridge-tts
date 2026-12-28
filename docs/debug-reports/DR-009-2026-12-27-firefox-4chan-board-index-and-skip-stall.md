---
id: DR-009
date: 2026-12-27 00:27
source_recording: "Screen Recording 2026-12-27 at 12.27.57 am.mov"
browser: "Firefox"
page_tested: "https://boards.4chan.org/a/"
commit: "edb9338"
status: "fixed"
stories: ["US-01", "US-02", "US-07", "US-08", "US-09", "US-10"]
summary: "Post-edb9338 Firefox live test on 4chan /a/ board index stripped Thread 1 metadata cleanly but stopped after the first thread (10/10 chunks), read omitted-reply chrome, and hit a 32-48s Synthesizing stall after rapid Next skips on Read Selection."
---

# Debug Report: 4chan Board Index Stops After Thread 1 + Rapid-Skip Kokoro Synthesis Stall

## Test Setup
- **Mode:**
  1. **Run 1 (`00:07`–`00:50`):** `Read Whole Page` (`10` chunks extracted; played `1/10`–`10/10` to `Finished reading.`)
  2. **Run 2 (`01:05`–`01:15`):** `Read Whole Page` while scrolled to Thread 2 (restarted Thread 1 `1/10`–`2/10`; aborted)
  3. **Run 3 (`01:34`–`04:12`):** `Read Selection` on Thread 2 + 5 replies (`~28` chunks; played + manually skipped via `Next >|` through `28/28`)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`)
- **Chunking Flow:** Sentence (`1x` speed throughout)
- **Recording:** 259.7s (4m 20s), 3024×1898, AAC stereo audio (TTS + silence only)

## Timeline of What Happened
- `00:07` – `00:22` — On `boards.4chan.org/a/` (multi-thread board index) in Firefox, tester triggered `Read Whole Page`. Chunks `1/10`–`3/10` read Thread 1 ("One Piece") cleanly (`"One Piece"`, `"How the fuck is Usopp..."`, `"Usopp literally hasn't done anything since 2014"`) with accurate blue page highlights; post headers (`Anonymous... No.293059425 [Reply]`), file info, `>>` side arrows, and `>>293059975` quote links were all **cleanly stripped** (`US-07` / `US-09`).
- `00:23` – `00:49` — Playback read board-index `.summary` UI chrome aloud (`"100 replies and 43 images omitted."`, `"Click here to view."`), then finished reading Thread 1's remaining replies cleanly (`00:32`–`00:49`).
- `00:50` – `01:15` — Tester scrolled down to Thread 2 ("Mobile Suit Gundam RG XARX-ZERO PV2"), but the player already showed **`Finished reading.`** (`10/10`) — completely skipping Thread 2+. Re-triggering `Read Whole Page` while scrolled to Thread 2 (`01:05`) restarted Thread 1 from the top (`"One Piece"`), so tester paused/aborted at `01:15`.
- `01:34` – `02:31` — Tester highlighted Thread 2 + 5 replies and triggered **`Read Selection`** (`~28` chunks). Because `Read Selection` reads raw selected text without 4chan noise filtering, it spoke the raw header verbatim (`"...no point 293059749 reply play button"`), spent 15s spelling out an X URL and 19-digit tweet ID as `"2 quintillion 136 quadrillion..."` (`02:00`–`02:15`), split a YouTube URL mid-chunk at `?` (`https://www.youtube.com/watch?` | `v=cGgP9dgxQ_s Embed`), and read `"+ 10 replies and 10 images omitted. Click here to view."`.
- `02:32` – `02:43` — Chunk `7/28` contained only punctuation **`>>`** (4chan `.sideArrows`), causing an 8s `Synthesizing...` pause and a clipped audio blip (`02:31`). At `02:40`, playback started reading `"Anonymous 12/27/26..."` and tester began rapidly clicking `Next` (`>|`) to skip metadata and 3 replies with Japanese filenames (`File: PV第2弾「機動戦士ガンダムRG XARX-ZERO」.jpg`, `691 KB`).
- `02:44` – `03:31` — **Severe `Synthesizing...` queue stall (48s total silence; >30s stuck on target chunk):** After rapidly skipping ~13 chunks to Chunk `21/28` (`In 30 years of watching Gundam...`, highlighted on page by `~03:00`), the player sat stuck in **`Synthesizing...`** from `~03:00` through `03:31` with no audio, no timeout warning, and no fallback banner.
- `03:32` – `03:56` — Chunk `21/28` finally played cleanly (`03:32`–`03:40`), followed by a brief clipped blip (`03:41`) and a **second 15s `Synthesizing...` stall** (`03:42`–`03:56`) while skipping past Chunk `24/28` (`Anonymous 12/27/26... No.293060079 ▶`).
- `03:57` – `04:12` — Final 3 sentences (`26/28`–`28/28`, ending on `"Not that I was going to watch a CGI Gundam in any case"`) played and highlighted cleanly to 100%.

## Expected vs. Observed
- **Expected:** `Read Whole Page` on a 4chan board index extracts all visible threads cleanly (without omitted-reply chrome), `Read Selection` filters empty punctuation-only chunks (`>>`) and handles URLs gracefully, and clicking `Next` rapidly cancels/supersedes queued Kokoro inference jobs without stalling playback.
- **Observed:**
  - **Verified (`US-07`, `US-09`, `US-08`):** Within Thread 1, `Read Whole Page` stripped 4chan `Anonymous` headers, post IDs, `[Reply] ▶`, `>>` side arrows, quote links, and `File:` metadata cleanly, with accurate in-page highlighting and zero fallback/crashes.
  - **Issue 1 — High (`US-10`, `US-09`, `US-07`, 4chan board index stops after Thread 1):** `Read Whole Page` extracted only the first `.thread` (`10/10` chunks) and reported `Finished reading.`, ignoring Thread 2+ on `boards.4chan.org/a/`.
  - **Issue 2 — High (`US-02`, `US-08`, 32–48s `Synthesizing...` stall after rapid `Next` skips):** Skipping rapidly across ~13 chunks (including Japanese-filename image metadata) queued uncancelled Kokoro ONNX/WASM synthesis jobs behind the serialized inference lock, stalling the target chunk for >30s (`02:44`–`03:31`) and again for 15s (`03:42`–`03:56`).
  - **Issue 3 — Medium (`US-07`, `US-09`, `Read Selection` URL/punctuation/header noise):** Punctuation-only `>>` chunk was sent to TTS (~8s silence + clipped blip); URLs were split at `?` and read digit-by-digit (`2 quintillion...`, 15s for one X link); `No.` / `▶` spoken as `"no point"` / `"play button"`.
  - **Issue 4 — Low (`US-07`, `US-09`, Omitted-reply UI chrome read in `Read Whole Page`):** `.summary` text (`"100 replies and 43 images omitted. Click here to view."`) was extracted and spoken during Run 1 (`00:23`–`00:29`).

## Transcript / Notice Text Captured
> **Notice banner:** None (no fallback or timeout warning appeared even during the 48s silence / >30s `Synthesizing...` stall).
>
> **Run 1 (`Read Whole Page`, `00:11`–`00:29`):** `"One Piece"` → `"How the fuck is Usopp supposed to beat a teleporting sniper?"` → `"100 replies and 43 images omitted."` → `"Click here to view."`
>
> **Run 3 (`Read Selection`, `01:45`–`02:25`):**
> - Header: `Mobile Suit Gundam RG XARX-ZERO PV2 Anonymous 12/26/26(Sat)23:54:42 No.293059749 [Reply] ▶` *(spoken as `"...no point 293059749 reply play button"`)*
> - X URL: `https://x.com/gundam_info/status/2136790604504011216` *(spoken as `"2 quintillion 136 quadrillion..."` over 15s)*
> - Split YouTube URL: `https://www.youtube.com/watch?` | `v=cGgP9dgxQ_s Embed`
> - Punctuation-only chunk (`02:32`): `>>`

## Spoken Commentary & Feedback
None (no voice commentary captured).

## Signals & Likely Area
- **Suspected area:**
  - `src/content/readability.js`: on 4chan board index pages (`boards.4chan.org/<board>/`), collect all `.thread` blocks rather than stopping at the first `.thread`, and exclude `.summary` (`N replies and M images omitted. Click here to view.`).
  - `src/content/audio-queue.js` & `src/providers/kokoro-browser.js`: cancel/drop stale queued synthesis requests (or debounce rapid `Next`/`Prev` clicks) so superseded/skipped chunks don't clog the serialized Kokoro ONNX queue for 30–48s (`US-02`, `US-08`).
  - `src/shared/text-processing.js`: drop punctuation-only chunks (like `>>`) before synthesis, avoid splitting URLs on `?` during sentence chunking, and optionally shorten/normalize bare URLs for spoken readability.
- **Follow-up action:** Add a multi-thread 4chan board-index fixture (with `.summary`) to `scripts/test.py`, add queue superseding/debouncing on rapid skip in `audio-queue.js` / `kokoro-browser.js`, and filter punctuation-only chunks in `text-processing.js`.
