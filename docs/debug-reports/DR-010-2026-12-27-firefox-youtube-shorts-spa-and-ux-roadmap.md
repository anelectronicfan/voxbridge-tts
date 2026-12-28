---
id: DR-010
date: 2026-12-27 13:53
source_recording: "Screen Recording 2026-12-27 at 1.53.05 pm.mov"
browser: "Firefox"
page_tested: "https://www.youtube.com/shorts/ (multiple Shorts with Comments drawer open)"
commit: "f17d8de"
status: "fixed"
stories: ["US-01", "US-02", "US-04", "US-05", "US-07", "US-09", "US-11", "US-12", "US-13"]
summary: "Post-67c65fe Firefox exploration on YouTube Shorts surfaced SPA stale-queue persistence across Short switches, Shorts UI chrome/counter/emoji extraction noise, and rich spoken product/UX feedback (Read This Section, HUD Stop button, Section Switcher, Accessibility presets, open-source roadmap)."
---

# Debug Report: YouTube Shorts SPA Stale Queue, Chrome Extraction Noise & Spoken UX/Roadmap Debrief

## Test Setup
- **Mode:** `Read Whole Page` (triggered via right-click over the open YouTube Shorts Comments drawer; tested across 3 Shorts)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`, sideloaded via `about:debugging#/runtime/this-firefox` → `dist/firefox/manifest.json`)
- **Chunking Flow:** Sentence (`1x` speed throughout; no speed changes tested)
- **Pages Tested (Firefox 162.0.2, macOS dark theme):**
  1. `youtube.com/shorts/98Wsu2sO2pw` (`@FromZero98x`, `34` chunks extracted; spoke Chunk 1, paused on `2/34`)
  2. `youtube.com/shorts/f8yIbswXY7I...` (Tom Felton Short, DevTools Inspector open on `div#anchored-panel`)
  3. `youtube.com/shorts/ZIA99_OCF7M` (`@ClippyJr`, *How Dumbledore Tricked Gringotts...*, re-extracted & played Chunks `1`–`~13`)
- **Recording:** 1392.9s (23m 13s), 3240×2122, AAC stereo audio (includes solo developer commentary throughout). *(Note: `Screen Recording 2026-12-27 at 1.52.42 pm.mov` was a 12.8s silent false-start immediately preceding this recording; the three `2026-12-27` `.png` screenshots were non-runtime macOS Battery / GitHub OAuth / `git push` setup captures.)*

## Timeline of What Happened
- `00:00` – `03:03` — Opened YouTube Short #1 (`@FromZero98x`, 23k comments drawer open), noticed VoxBridge wasn't loaded, sideloaded `dist/firefox/manifest.json` via `about:debugging`, and reloaded the tab.
- `03:05` – `03:22` — **Run 1 (`Read Whole Page` on Short #1):** Right-clicked inside the Comments panel and triggered `Read Whole Page`. Kokoro Heart loaded cleanly at `1x` with zero fallback and spoke Chunk `1/34` (`"At from zero ninety-eight x"`, `03:19`), advancing to `2/34` (`"Lee was shocked at how casually the locals carried g*ns around | Frisco King #movie #friscoking"`). Extraction grabbed the Short's creator/caption rather than the Comments drawer under the cursor.
- `03:22` – `05:13` — Paused on `2/34` while reviewing the context menu (`Read Whole Page` / `Read Selection`) and discussing context-aware section reading and dynamic/lazy-loaded DOM extraction timing.
- `05:14` – `11:25` — **SPA Stale-Queue Bug & DevTools Inspection:** Scrolled to Short #2 (Tom Felton) and opened Firefox DevTools Inspector to locate the comments container (`div#anchored-panel.anchored-panel.style-scope.ytd-shorts`). Throughout `05:33`–`11:20`, the floating VoxBridge HUD stayed open displaying **stale chunks from Short #1** (`2/34`: `"Lee was shocked..."`). Walked through desired comment/sidebar reading order, Accessibility presets, and an in-player Section Switcher.
- `11:25` – `12:45` — Closed DevTools and advanced to Short #3 (`@ClippyJr`, Dumbledore/Gringotts Short, 414 comments). Even on Short #3 (`12:07`–`12:45`), the HUD queue still contained Short #1's stale items (`15. 5 hours ago`, `16. The culture shock is real`, `17. 1.3K`) — demonstrating dynamic SPA navigation leaving stale extraction state until manually restarted.
- `13:01` – `13:50` — **Run 2 (Re-triggered `Read Whole Page` on Short #3):** HUD refreshed to `@ClippyJr` and played cleanly at `1x` with zero errors/fallback, but extracted and spoke every Shorts UI chrome control and counter before reaching comments: `@ClippyJr` → title with verbalized emoji & hashtag (`"fishing pole, hash harra-potter"`) → `1.4K` → `414` → `Save` → `Share` → `Remix` → `Comments` → `414` → first comment (`@Celticpie 1888`, `5 hours ago`, body, `504`). Dismissed HUD at `13:50`.
- `13:52` – `23:13` — Screen remained parked on the paused Short with HUD closed while developer delivered a ~9m spoken debrief covering Discord user testing insights, target personas, settings UX philosophy, and open-source release plans.

## Expected vs. Observed
- **Expected:** Navigating across SPA routes (like YouTube Shorts) invalidates or updates stale player state cleanly; reading YouTube Shorts skips action-button chrome (`Save`, `Share`, `Remix`, counters) and lets users target a specific visual section (like Comments).
- **Observed:**
  - **Verified (`US-01`, `US-04`):** Kokoro-82M in-browser audio in Firefox at `1x` was clear, natural, and unclipped with zero error or fallback notices across both playback runs.
  - **Issue 1 — High (`US-02`, `US-05`, SPA stale queue on YouTube Shorts navigation):** Navigating from Short #1 → Short #2 → Short #3 left the HUD displaying and holding Short #1's extracted chunks (`05:14`–`12:45`) until manually re-triggered (`13:01`).
  - **Issue 2 — High (`US-07`, `US-09`, YouTube Shorts extraction noise & section mismatch):** Right-clicking the open Comments drawer (`div#anchored-panel`) still read from the top of the Short, speaking Shorts action buttons and numeric counters (`1.4K`, `414`, `Save`, `Share`, `Remix`, `Comments`, `414`, `504`), verbalizing emoji (`🎣` → `"fishing pole"`), and reading `#harrypotter` as `"hash harra-potter"`.
  - **Issue 3 — Medium (`US-05`, Missing HUD Stop button):** Tester explicitly noted needing a **Stop** button on the floating HUD (`12:46`–`12:54`) to cleanly terminate/reset playback on dynamic pages.
  - **Note on `67c65fe` re-test coverage:** None of the `67c65fe` regression fixes (`2x` onset clamping, Pause during `Synthesizing...`, `150ms` rapid-skip debounce, Google AI Overview entity links & YouTube card filter, Wikipedia External Links cutoff, 4chan multi-thread `.board`, Chrome parity) were exercised in this recording and remain open for live re-test.

## Transcript / Notice Text Captured
> **Notice banner:** None (no fallback or error banners appeared across the full 23m 13s session).
>
> **Run 1 (`03:19`, Short #1):** `@FromZero98x` → spoken as `"At from zero ninety-eight x"`; Chunk `2/34` visible: `Lee was shocked at how casually the locals carried g*ns around | Frisco King #movie #friscoking`.
>
> **Run 2 (`13:08`–`13:49`, Short #3 — UI chrome, emoji & hashtag noise):**
> - `13:08`: `@ClippyJr` → `"At Clippy JR"`
> - `13:13`: `How Dumbledore Tricked Gringotts Into Telling the Truth 🎣 #harrypotter` → `"How Dumbledore tricked Gringotts into telling the truth fishing pole, hash harra-potter"`
> - `13:19`–`13:35`: `"1.4K"` → `"414"` → `"Save"` → `"Share"` → `"Remix"` → `"Comments"` → `"414"`
> - `13:36`–`13:49`: `"@Celticpie 1888"` → `"5 hours ago"` → `"If you told me, this was a parody of H P I D believe you."` *(unpunctuated `id` spelled `"I D"`)* → `"504"`

## Spoken Commentary & Feedback
Solo **Tester / Developer** speaking directly to the AI assistant (`00:28`–`23:13`, no Discord participants on mic):

- `00:28` – `00:41` **(Testing goal):** `"I am just going to wonder how behavior in like YouTube comment sections would go. And YouTube streams."`
- `03:14` – `04:03` **(Feature request — Context-aware "Read This Section"):** Points out the context menu only has `Read Whole Page` and `Read Selection`, and asks for a third option targeting the visual container under the cursor (`"visually, I'm aware that this is a section, right? And I'm going to assume that in the HTML that this is a div"`).
- `04:04` – `04:43` **(Dynamic / lazy-loaded DOM architecture concern):** Notes extraction may be reading HTML before dynamic elements finish loading and asks whether that root problem has been addressed directly rather than indirectly.
- `05:36` – `07:03` **(Site structure & YouTube Shorts DOM discovery):** Suggests checking public site DOM patterns + live testing for major sites; locates YouTube Shorts comments container in DevTools (`"It's just called anchored-panel... YouTube Shorts"`).
- `07:15` – `08:30` **(Desired comment reading order & chrome question):** Walks through reading a comment section (`"Comments. Anime channel 7209, 2 days ago... 15k likes, 108 replies..."`) and wonders whether UI buttons/counts should be read or skipped.
- `08:32` – `09:35` **(Feature request — Accessibility Settings Panel & Recommended Presets):** `"Perhaps that should be a decision made by the user through exposed settings. Like, genuinely a panel for accessibility features... you can have Accessibility and then like maybe just recommended presets for common or popular use cases... be it disability or convenience or whatever else."`
- `09:40` – `09:57` **(Section reading for sidebars/navigation):** Wants right-click section reading to also work on regions like YouTube's left navigation sidebar (`History`, `Playlists`, `Watch Later`, `Subscriptions`).
- `10:11` – `11:15` **(Feature request — In-Player Section Indicator & Hover-Highlight Section Switcher):** Proposes the floating HUD showing which section it's currently reading (e.g., `Comments`) plus clickable sibling section chips (e.g., `Side panel`) that highlight the corresponding DOM region on the page when hovered.
- `12:07` – `12:54` **(SPA stale-queue bug & HUD Stop button request):** Demonstrates Short navigation leaving old text in the HUD (`"a live demonstration of the page loading new elements, or reloading its elements, while the translator is in place"`) and requests a Stop button: `"So maybe there should be like a stop button here as well."`
- `13:52` – `16:52` & `17:43` – `18:18` **(Organic Discord validation & core user personas):** Recounts Discord friends immediately seeing practical use cases unprompted (retaining Roblox facts while gaming, asking him to run Google searches for VoxBridge to read aloud over stream). Defines two target personas: (1) **Accessibility users** and (2) **Multitaskers** (`"people who don't like their brains being idle... but don't necessarily always have the cognition to be taking in information visually"`).
- `16:53` – `17:06` **(Future idea from friend):** Notes another tester suggested a **Discord bot** version later on.
- `18:19` – `19:17` **(A/B retention experiment idea):** Suggests comparing comprehension/listening engagement between natural Kokoro AI voices vs. built-in Browser Voice fallback.
- `19:21` – `20:06` **(Settings UX philosophy):** `"You need to expose as many settings as you can, as coherently and as un-intimidatingly as you can, right? Without taking a hit on performance."`
- `20:13` – `21:31` **(Open-source & community vision):** Plans to push VoxBridge *"to its logical extreme"* and release it under an **open-source license** (potentially with Patreon/Ko-fi community support).

## Signals & Likely Area
- **Suspected area:**
  - `src/content/content.js` & `src/content/audio-queue.js`: detect SPA route changes (`popstate`, `yt-navigate-finish`, URL polling) to clear/invalidate or prompt-refresh stale queues when navigating between YouTube Shorts; add a dedicated **Stop** button to `src/content/player-ui.js`.
  - `src/content/readability.js` & `src/shared/text-processing.js`: add YouTube Shorts / Comments extraction rules (skip Shorts action rail buttons `Save`/`Share`/`Remix`/counters, support `div#anchored-panel` comments cleanly, and add optional emoji/hashtag cleanup like stripping `🎣` / `#` prefixes).
  - `src/background/index.js` & `src/content/content.js` (new feature candidates): context-aware **"Read This Section"** right-click target detection (capturing `contextmenu` event target element → nearest semantic container), in-player **Section Indicator & Hover-Highlight Switcher**, and an **Accessibility / Reading Verbosity Presets** settings panel (`src/options/options.js`).
- **Follow-up action:**
  1. Fix SPA stale-queue persistence on YouTube navigation and add a HUD Stop button (`US-02` / `US-05`).
  2. Add YouTube Shorts extraction cleanup + emoji/hashtag normalization (`US-07` / `US-09`).
  3. Capture new backlog user stories for **Read This Section + In-Player Section Switcher** and **Accessibility/Verbosity Presets**.
  4. Still run a quick live re-test of the `67c65fe` fixes (`2x` speed, Pause during `Synthesizing...`, Google AI Overview entity links, Wikipedia External Links, 4chan multi-thread `.board`, Chrome `DR-004`).
