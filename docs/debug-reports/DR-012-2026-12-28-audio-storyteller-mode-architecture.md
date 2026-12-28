---
id: DR-012
date: 2026-12-28 17:26
source_recording: "Meeting recording 1.aac"
browser: "N/A (Audio Voice Memo)"
page_tested: "N/A (Feature Roadmap Brainstorm)"
commit: "6472a07"
status: "info"
stories: ["US-04", "US-02", "US-09", "US-16"]
summary: "Developer voice memo outlining 'Storyteller Mode': a multi-voice, hybrid-provider narration architecture with a casting-agency orchestrator, lookahead character pre-synthesis, and optional context-aware AI background music."
---

# Debug Report: Storyteller Mode — Hybrid Multi-Voice Casting, Lookahead Synthesis & AI Score

## Test Setup
- **Mode:** Solo product/architecture brainstorm voice memo (no screen recording or live TTS run)
- **Preset / Provider:** N/A (proposes mixing In-Browser AI narration with external/distinct actor voice models)
- **Chunking Flow:** N/A (proposes dialogue-aware chunking + lookahead pre-synthesis)
- **Recording:** 110.0s (`01:50`), stereo AAC 44.1 kHz 103 kbps, mean `-17.3 dB`, max `-0.4 dB`, zero silence gaps `>= 2.5s`. Audio cuts off abruptly mid-word at `01:50` (`"from uh the s—"`). *(Triage note: sibling file `Meeting recording 2.aac` [~06:45, 4.77 MB] from the same batch was audited via isolated subagent and intentionally excluded from `DR-*` reports because it is an unrelated personal monologue on AI philosophy and segmented space-elevator engineering with zero VoxBridge content.)*

## Timeline of What Happened
- `00:00` – `00:11` — Introduces **"Storyteller Mode"**: combining a hybrid of different voice models contributing to the same story.
- `00:11` – `00:29` — Proposes a hierarchical multi-agent casting model: a narrator plus distinct voice models playing individual characters, coordinated as sub-agents under a top-level **"casting agency" agent**.
- `00:31` – `00:41` — Proposes a **hybrid performance pipeline** across providers: e.g., using the fast **in-browser** engine (Kokoro-82M) for narration while delegating character lines to other voice models.
- `00:41` – `01:03` — Describes **context-aware handoff**: passing dialogue lines along with relevant story context and additional performance-shaping cues/metadata to each character voice model.
- `01:05` – `01:17` — Explains **lookahead pre-synthesis**: dispatching upcoming character dialogue to sub-agents ahead of time so they finish generating before the narrator reaches their line, allowing seamless handoff.
- `01:19` – `01:34` — Extends the orchestration concept to **AI background music** driven by the same context-aware layer.
- `01:34` – `01:50` — Compares two background-music designs: a fully situation-aware **composer/conductor** agent vs. a cue-driven agent reacting to signals from the storyteller (cuts off at `01:50` on `"from uh the s—"`).

## Expected vs. Observed
- **Expected:** N/A (future roadmap ideation memo; no live bug observed).
- **Observed:** Clear architectural blueprint for a future multi-voice **Storyteller Mode** (`US-16`) that builds directly on VoxBridge's existing multi-provider routing (`US-04`) and prefetch queue (`US-02`), naturally targeting long-form fiction surfaces (`US-09`, e.g., AO3, Substack, web novels) and linking directly to the static HTML game voicing follow-up in `DR-013`.

## Transcript / Notice Text Captured
> No live TTS playback or HUD notices captured (voice memo only).
>
> *(Note from direct MP3 listening: at `01:49–01:50` the recording cuts off mid-word at `"the s—"`; Whisper's supplementary index auto-completed `"storyteller"`, which fits contextually though the full word was truncated.)*

## Spoken Commentary & Feedback
Solo **Project Owner / Developer** (`00:01`–`01:50`):

- `00:01` – `00:29` **(Multi-voice casting hierarchy):** *"Okay, um, a storyteller mode could have some hybrid of, um, different voice models contributing to the same story. Uh, you know, you'd have a narrator, you'd have different voice models playing different actors, and you might have—and these might be sub-agents to a greater, um, I guess casting agency, uh, agent."*
- `00:31` – `00:41` **(Hybrid in-browser + external providers):** *"And, you know, it could be a hybrid of performances as well, as in like, um, one could be the in-browser—the narration could be the in-browser—"*
- `00:41` – `01:00` **(Context & direction handoff):** *"—and it would know to like, um, hand off dialogue and relevant context to the models, um, in terms of like the story it's telling, and then like whatever additional info it wants to give it that it knows it will affect their performance."*
- `01:05` – `01:17` **(Lookahead async pre-processing):** *"And, you know, then these sub-agents will have time to, uh, process that before the narration gets to, uh, I guess their line, and they can go and say it and move forward."*
- `01:19` – `01:50` **(Context-aware AI background music / conductor):** *"We could even extend this, and by, by, um, you know, introducing AI music, um, in the background. Uh, and, and, you know, you'd have the same context-aware, uh, orchestration. ... You can have a composer that's fully, uh, or a conductor that's fully aware of the situation, or a—or, you know, it's, they're also dependent on cues from, uh, the s—"* `[cuts off]`

## Signals & Likely Area
- **Suspected area:**
  - `src/shared/text-processing.js`: quote/dialogue boundary segmentation so narrator prose and character lines become distinct routable chunks.
  - `src/content/audio-queue.js`: per-chunk `{ speaker, providerId, voiceId, styleContext }` metadata, deeper lookahead prefetch window for slower actor providers, and future Web Audio mixer/ducking for background music.
  - `src/providers/index.js` & `src/background/index.js`: concurrent hybrid provider dispatch (e.g., Kokoro-82M narration + Voicebox/ElevenLabs/OpenAI-compatible character voices) and optional casting/LLM orchestration proxy.
  - `src/options/options.js` & `src/content/player-ui.js`: Storyteller Mode preset/cast configuration, active speaker badge, and background music volume/mute toggle.
- **Follow-up action:**
  1. Track as proposed backlog epic `US-16` in `docs/user-stories.json`, phased as: (1) per-chunk multi-voice/provider routing, (2) lookahead speaker attribution & casting director, (3) optional adaptive AI background music with speech ducking.
  2. Link with follow-up memo `DR-013` (applying voice acting + music to static HTML games).
