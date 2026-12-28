---
id: DR-011
date: 2026-12-28 17:26
source_recording: "Logic of Eye Drift on Page for Agents to Follow.mp3"
browser: "N/A (Audio Voice Memo)"
page_tested: "N/A (Architecture & QA Methodology Brainstorm)"
commit: "6472a07"
status: "info"
stories: ["US-09", "US-07", "US-12", "US-15"]
summary: "Developer voice memo proposing extraction-only (no-TTS) cross-site compatibility testing using VoxBridge's ordered transcript output and asking how agents can programmatically follow human visual reading-order ('eye drift') heuristics."
---

# Debug Report: Decoupled Extraction-Only Site QA & Visual "Eye Drift" Reading-Order Logic

## Test Setup
- **Mode:** Solo architecture & QA methodology voice memo (no browser recording or live TTS run)
- **Preset / Provider:** N/A (pipeline design discussion)
- **Chunking Flow:** N/A (covers the extraction + chunking stage upstream of TTS synthesis)
- **Recording:** 131.4s (`02:11`), stereo MP3 48 kHz 320 kbps, mean `-28.6 dB`, max `-1.4 dB`. All 5 detected silence gaps (`00:12–00:16`, `00:21–00:31`, `00:31–00:35`, `01:10–01:14`, `01:51–01:55`) are natural human thinking/recall pauses, not TTS latency stalls.

## Timeline of What Happened
- `00:01` – `00:18` — Owner asks when text extraction/chunking ("transcribing") and audio generation happen in VoxBridge, confirming aloud that the two stages are separate.
- `00:21` – `00:38` — Extended thinking pause (`14.3s` combined across two silence windows) followed by a quiet aside (`00:35–00:37`: *"Ah, God, I lost my train of thought..."*).
- `00:38` – `01:05` — Proposes testing a large share of **site-wide compatibility** by exercising only the text extraction and chunking pipeline—without invoking TTS audio synthesis—across a broad range of websites.
- `01:10` – `01:26` — Notes that because VoxBridge emits an **ordered transcript**, extraction quality can be verified directly by checking reading order.
- `01:26` – `01:51` — Explains the human verification mental model: look at the live website alongside the ordered transcript, track where the human eye naturally drifts across the page, and check whether the ordered transcript follows that same progression.
- `01:55` – `02:09` — Concludes there is an underlying logic to natural eye drift that AI agents can follow, and raises the open research question: is that visual reading-order logic already established in existing literature/standards, or does VoxBridge need to define its own rubric?

## Expected vs. Observed
- **Expected:** N/A (design/methodology memo rather than a live defect reproduction).
- **Observed:**
  - **Pipeline confirmation:** VoxBridge's architecture already separates DOM extraction (`src/content/readability.js`) + chunking (`src/shared/text-processing.js`) from TTS playback (`src/content/audio-queue.js`), so headless / dry-run transcript-only testing across live sites is immediately feasible without paying synthesis time or API cost.
  - **Open research/engineering question (`US-09` / `US-15`):** Establishing a formal **visual reading-order ("eye drift") rubric** for agentic verification—combining existing foundations (visual hierarchy / F- and Z-pattern scanpaths, Gestalt proximity/containment, CSS layout geometry via `getBoundingClientRect()`, WAI-ARIA landmarks / accessibility tree order, and multimodal screenshot-vs-transcript auditing via Chrome DevTools).

## Transcript / Notice Text Captured
> No live TTS playback or HUD notices captured (voice memo only).
>
> *(Note on supplementary Whisper indexing: direct MP3 listening corrected three ASR errors — `00:42` `"site-wide compatibility"` was misheard as `"sidebar compatibility"`, `01:49` `"ordered transcript"` was misheard as `"autoant transcript"`, and `[02:09–02:39] "Let's get started."` was an end-of-file hallucination.)*

## Spoken Commentary & Feedback
Solo **Project Owner / Developer** (`00:01`–`02:09`):

- `00:01` – `00:18` **(Pipeline decoupling check):** *"In VoxBridge, when is the transcribing and the audio generation happening? ... It's separate?"*
- `00:38` – `01:05` **(Extraction-only site-matrix testing):** *"Oh, I remember. Um, we can just test, um, site-wide compatibility—we can test a large part of that by, um, like just firstly testing the chunking and transcribing feature, um, you know, without audio generation across like a whole bunch of different websites, um, as like, you know, previously discussed."*
- `01:14` – `01:23` **(Ordering as a test oracle):** *"We can just, um, test it with ordering. Sorry, um, because the transcript comes out ordered."*
- `01:25` – `01:50` **(Human "eye drift" evaluation model):** *"I'm not sure how we can achieve this agentically, but at least from my end, if I were to do this by myself, I'd be able to look at the transcript, I'd be able to look at the website, and I'll be able to go, 'Okay, my eye naturally drifts at this point in the page, and does that match the transcript? Does that match the ordered transcript?'"*
- `01:56` – `02:09` **(Core research question for agents):** *"There's absolutely a logic to that that agents can follow, and the question is: is that logic known already, or is that something we need to figure out for ourselves?"*

## Signals & Likely Area
- **Suspected area:**
  - `src/content/readability.js` & `src/shared/text-processing.js`: DOM extraction, section/landmark prioritization, and ordered chunk output.
  - `src/content/content.js`: potential dry-run / transcript-export hook (or Chrome DevTools evaluation harness) that runs extraction + chunking without starting `AudioQueue` synthesis.
  - `scripts/test.py` (Suite 6): site-family fixture matrix (`US-09`) that can be expanded with visual reading-order assertions and live-site screenshot-vs-transcript agentic audits.
- **Follow-up action:**
  1. Track as `US-15` in `docs/user-stories.json` (linked with `US-09` Phase 3 live compatibility checks).
  2. Document an explicit **"Eye Drift" Reading-Order Rubric** for agents (combining visual bounding-box geometry, heading/landmark saliency, Gestalt grouping, and DevTools screenshot-vs-ordered-transcript inspection) and add a fast no-TTS dry-run harness to audit real sites.
