---
id: DR-014
date: 2026-12-29 02:18
source_recording: "Desktop 2026.12.29 - 02.18.49.06.DVR.mp4"
browser: "Firefox on Windows"
page_tested: "https://github.com/anelectronicfan/voxbridge-tts"
commit: "unknown"
status: "open"
stories: ["US-02", "US-04", "US-05"]
summary: "Voicebox rejected the Firefox extension origin and Browser Voice took over. Later, Kokoro Heart produced distorted speech at 1x alongside WebGPU validation errors."
---

# Firefox playback on the VoxBridge GitHub page

## Test Setup
- ShadowPlay replay, 08:16. Reviewed desktop audio and microphone separately, with contact sheets and five full-resolution frames. Both tracks are present. The clip cannot establish the configured 20-minute buffer.
- The tester believed the session had not been reloaded. The GitHub revision on screen does not identify the installed extension build.
- Voicebox Local, flirt, Balanced, 1x followed by In-Browser AI, Kokoro Heart, Sentence, 1x. The initial reading command is unclear.

## Timeline of What Happened
- 01:09-01:37 - Audible README narration. At 01:35 the player shows Speaking 3/60, a Voicebox origin rejection and Browser Voice fallback. Repeated local POST requests return 403.
- 02:08-04:03 - A different voice reads GitHub repository metadata, file names and commit summaries. At 02:19 Kokoro Heart shows Speaking 6/129. The earlier 403 entries remain in console history.
- 04:23-04:30 - Voicebox setup prose and a partial loopback address. Provider names in the README are also spoken content.
- 04:37-04:53 - Unintelligible oscillating syllables. At 04:45 the player shows Speaking 56/129 and highlights "OpenAI-Compatible Local & Cloud Servers" while WebGPU reports an invalid bind group.
- 05:03-05:35 - Clear build instructions resume. Distortion recurs at 05:42-05:45 and 05:59-06:01, interspersed with short fragments of speech.
- 06:22-06:41 - Clear instructions resume, including a literal "right arrow". At 06:41-07:00 speech becomes unintelligible again. At 06:53 the player shows Speaking 80/129, "Kokoro-FastAPI", with transcript rows 101-105 in view and invalid GPU resources in the console.
- 07:00-08:16 - Desktop narration stops. At 07:47 the player shows Paused 81/129. The silence alone does not establish a stall.

## Expected vs. Observed
Speech should remain intelligible or give a clear recovery notice. The first provider rejection produced a visible fallback and audible narration. The later Kokoro run advanced through cards with intermittent distortion. Clear speech returned at least twice. Failure of all subsequent cards was not demonstrated.

## Transcript / Notice Text Captured
- 01:35 - "Voicebox /v1/audio/speech failed (403)" and "using Browser Voice fallback." The notice identifies the extension origin as disallowed and names VOICEBOX_ALLOWED_HOSTS and VOICEBOX_CORS_ORIGINS. Extension identifier omitted.
- 04:45 - "Uncaptured WebGPU error: Validation Error" in Queue::submit, "BindGroup with 'ReduceMeanShared' label is invalid".
- 06:53 - "In Device::create_bind_group, label = 'Pad'", "Buffer with '' label is invalid" and "BindGroup with 'ConvTranspose2D' label is invalid".

## Spoken Commentary & Feedback
- 00:06-00:53 - Tester describes an Instant Replay test with the console open.
- 01:30-01:43 - "I can't even highlight that" to copy the error into a debug report.
- 02:27-02:51 - "I can't access the top of the transcript anymore." At 02:53-03:44 the tester suggests resizing and reflowing controls, leaving the solution open.
- 03:49-05:49 - Tester tries to provoke failure, recognizes garbling and asks about the validation error.
- 06:02-06:16 - Mentions automated live smoke tests as an idea. Brief transcription aside follows.
- 06:49-07:29 - Describes a previous failure affecting all remaining cards while already generated cards might still play. Plans to capture a recurrence.
- 07:36-07:54 - Asks whether replay worked. This file contains both commentary and desktop playback.

## Signals & Likely Area
- US-02 - WebGPU validation errors coincide with distorted Kokoro speech. Causation remains unproven. Compare the same text on WebGPU and WASM at 1x, recording the first error, card index, cache hit and output. Test new cards and cached replay separately.
- US-04 - Check Voicebox origin handling separately from Kokoro. Verify the selected voice with an authorized origin and verify fallback under rejection.
- US-05 - Check text selection on the notice in src/content/player-ui.js and transcript scrolling in a short viewport with the console docked. Verify manual access to the first row while narration continues.
