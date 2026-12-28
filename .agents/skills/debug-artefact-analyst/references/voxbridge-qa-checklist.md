# VoxBridge Debug QA Checklist (Distilled from DR-001–DR-010)

Verify every category below when analyzing a recording window:

## 1. Audio Fidelity
- Leading-onset syllable clipping at `1.5x–2x` speed (e.g., `"DevEx"` → `"Vex"`, dropped opening words).
- Trailing year/number garbling or robotic/synthetic timbre shifts after speed changes.
- Silent drops of math/punctuation symbols (`−`, `~`, `+`) or odd verbalizations (`vs.`, `No.`, `▶`).
- Verbatim long bare URLs / 19-digit IDs spelled out (`"2 quintillion..."`) or URLs split at `?`.
- Emojis, hashtags, or social counters spoken aloud in Clean Prose mode (`🎣`, `#tag`, view counts).

## 2. Latency & Concurrency
- Inter-chunk synthesis gaps `> 3s` (cross-check against `packet.json["silences"]`).
- Rapid `Next`/`Prev` skip stalls (`Synthesizing...` stuck `> 10s` without audio or timeout notice).
- Browser Voice fallback notice banners (`Could not establish connection. Receiving end does not exist.`) or mid-session voice swaps.
- Play/Pause button locked/unclickable during `Synthesizing...` / buffering.
- `Synthesizing...` flash when jumping chunks while paused.

## 3. DOM Extraction & SPA Hygiene
- Missing inline entity links (`<a>` or `[role="button"]`) inside prose (e.g., `"David Baszucki"` dropped).
- Leaked boilerplate: Wikipedia `Contents`/diagram captions/`See also`/`External links`, Google right-hand citation Markdown tables, inline embedded YouTube cards, 4chan `.summary` (`N replies omitted`), or Shorts UI chrome.
- Punctuation-only chunks (`>>`, `---`, `▶`) queued to TTS.
- Multi-thread board index stopping after Thread 1.
- Stale HUD queue remaining active after SPA route navigation (e.g., YouTube Shorts swipe).

## 4. Highlighting
- Leading or trailing highlight cutoff on inline markup (`<b>`, `<em>`, `<mark>`, links, em-dashes).
- Complete highlight failure (indicates extracted text diverged from DOM text).
- Highlight failing to clear promptly on skip/Stop.

## 5. Spoken Commentary & Post-Processing
- Identify speakers cleanly (Tester/Developer, Friend 1, Friend 2, etc.) with **absolute `MM:SS`**.
- Capture bug reactions, comprehension feedback, UX feature requests, and target use cases; summarize off-topic chatter ranges briefly.
- Map findings to existing IDs in `docs/user-stories.json` (`US-01`–`US-13` or propose a new ID).
- Record exact `source_recording` filename (normalized ASCII spaces), browser, tested URL, commit hash, and `status` (`open | fixed | verified | info`).
