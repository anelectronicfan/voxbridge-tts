---
id: DR-004
date: 2026-12-26 19:56
source_recording: "Screen Recording 2026-12-26 at 7.56.25 pm.mov"
browser: "Chrome"
page_tested: "https://www.google.com/search?q=kate+bishop"
commit: "pre-5b836e0"
status: "fixed"
stories: ["US-02", "US-04"]
summary: "Chrome WebGPU cached Kokoro-82M and spoke chunk 1/2 cleanly, then lost the background connection on chunk 2/2 and switched mid-paragraph to Browser Voice."
---

# Debug Report: Chrome Mid-Session Fallback to Browser Voice After Initial Kokoro WebGPU Model Cache

## Test Setup
- **Mode:** Read Selection (2-sentence intro inside Google AI Overview for *Kate Bishop*; chunks `1/2`–`2/2`)
- **Preset / Provider:** In-Browser AI — Kokoro Heart (`Kokoro-82M In-Browser`, `webgpu/fp32`) selected via `Read Selection with Preset` (default preset was `Voicebox — Balanced`)
- **Chunking Flow:** Sentence (`1x` speed)
- **Recording:** 80.7s, 3240×2122, AAC stereo audio

## Timeline of What Happened
- `00:00` – `00:09` — Highlighted the 2-sentence Google AI Overview summary on *Kate Bishop* in Chrome and chose `VoxBridge Text-to-Speech > Read Selection with Preset > In-Browser AI — Kokoro Heart`.
- `00:15` – `00:35` — Floating player showed first-time model caching (`Caching model.onnx (webgpu/fp32): 16%` progressing to completion) followed by `Synthesizing...` (`1/2`).
- `00:36` – `00:50` — Chunk `1/2` played cleanly in **Kokoro Heart (WebGPU fp32)** with natural, glitch-free AI audio.
- `00:51` – `01:03` — Immediately upon advancing to chunk `2/2`, amber notice banner appeared: `Could not establish connection. Receiving end does not exist. — using Browser Voice fallback.` Audio abruptly switched from Kokoro Heart to macOS Browser Voice (Australian female SpeechSynthesis voice) for chunk `2/2`.
- `01:08` – `01:10` — User clicked Previous (`1/2`); cached Kokoro Heart audio briefly resumed (`"Katherine Elizab..."`) before the user paused at `1/2`.

## Expected vs. Observed
- **Expected:** Once `model.onnx (webgpu/fp32)` finishes caching and chunk `1/2` plays via Kokoro Heart, chunk `2/2` should continue seamlessly on Kokoro Heart.
- **Observed:** Chunk `1/2` succeeded in Kokoro Heart, confirming WebGPU fp32 audio quality is clean, but the Chrome MV3 service worker / offscreen connection dropped right at the `1/2` → `2/2` transition (~35s after trigger), causing an abrupt mid-paragraph voice switch to Browser Voice.

## Transcript / Notice Text Captured
> **Progress banner:** `Caching model.onnx (webgpu/fp32): 16%`
>
> **Notice banner (at chunk 2/2):** `Could not establish connection. Receiving end does not exist. — using Browser Voice fallback.`
>
> **Chunk 1/2 (Kokoro Heart):** `Katherine Elizabeth "Kate" Bishop is a Marvel superhero—most famously sharing the Hawkeye mantle with Clint Barton—who relies on elite marksmanship, combat training, and improvising her way out of trouble rather than superpowers.`
>
> **Chunk 2/2 (Browser Voice fallback):** `Created by writer Allan Heinberg and artist Jim Cheung, she debuted in Young Avengers #1 (April 2005), and in the MCU she's played by Hailee Steinfeld (with Clara Stack as a younger version).`

## Signals & Likely Area
- **Suspected area:** `src/content/audio-queue.js` (retry/reconnect handling on `Receiving end does not exist` when Chrome MV3 service worker suspends right after a long model download) and `src/background/index.js` / `src/offscreen/offscreen.js` (offscreen document lifecycle / keep-alive during multi-chunk synthesis).
- **Follow-up action:** Re-test multi-chunk Chrome Kokoro-82M playback (both cold cache and warm cache) to verify whether Chrome's MV3 service worker still idles out between chunk 1 and chunk 2, and ensure `audio-queue.js` retries waking the worker before falling back.
