---
id: DR-015
date: 2026-12-29 00:10
source_recording: "Desktop 2026.12.29 - 00.10.27.02.mp4"
browser: "Firefox on Windows"
page_tested: "https://github.com/anelectronicfan/voxbridge-tts"
commit: "unknown"
status: "open"
stories: ["US-02", "US-04", "US-20", "US-21"]
summary: "Two Voicebox preset tests hit the same origin rejection. Kokoro Heart then produced garbled speech on the second card."
---

# Voicebox preset comparison and Kokoro distortion

## Test Setup
Firefox, VoxBridge README, 05:33. Desktop and microphone audio reviewed separately. The installed build is unknown. This session predates [DR-014](DR-014-2026-12-29-firefox-voicebox-403-kokoro-distortion.md).

## Timeline of What Happened
- 01:08 - Voice settings show Flirt (en), tts-1 and the qwen_voice_design option.
- 01:51-02:05 - The default Voicebox test reads the title and introduction in a male-sounding voice. At 01:58 the player shows Balanced, 1x, Speaking 2/60 and a fallback notice. At 02:06 it shows Paused 2/60.
- 02:57-03:07 - The tester configures the flirt preset with Flirt (en) and qwen_voice_design and saves it.
- 04:19-04:43 - The same passage sounds similar. At 04:32 the player shows flirt, Balanced, 1x, Speaking 2/60 and the same rejection.
- 05:24-05:28 - A female-sounding voice reads the title clearly.
- 05:29-05:33 - Speech turns into unintelligible oscillating syllables through the end of the clip. The player shows In-Browser AI, Kokoro Heart, Sentence, 1x, Speaking 2/66. The introduction is highlighted.

## Expected vs. Observed
The tester wanted to compare models. Both Voicebox attempts reached Browser Voice fallback, so neither establishes how the selected Voicebox model sounds. Kokoro distortion appeared within two cards. The ending prevents a recovery check.

## Transcript / Notice Text Captured
At 01:58 and 04:32 the notice identifies a disallowed extension origin, names VOICEBOX_ALLOWED_HOSTS and VOICEBOX_CORS_ORIGINS and says "using Browser Voice fallback." The HTTP status is unclear here.

## Spoken Commentary & Feedback
- 00:55-01:30 - Tester asks about tts-1 versus Qwen Voice Design and chooses the default first.
- 02:12 - "That's pretty much what I expected."
- 03:23-03:32 - Automatic preset refresh might help, though the tester questions its value given manual refresh.
- 03:37-04:17 - Considers a debug view showing the reading source, then observes that highlighting may already suffice.
- 04:48-05:11 - "Can we make the fallback, like, staggered?" Suggests trying in-browser AI after a local provider fails, before built-in Browser Voice. This remains a suggestion.

## Signals & Likely Area
- US-02 - Retest the README introduction from a fresh Kokoro session at 1x. Compare card 2 against DR-014's later failures. This clip has no console evidence establishing the cause.
- US-04 - Check origin authorization before comparing models. The fallback branch in src/content/audio-queue.js calls playWithWebSpeech directly when enabled.
- US-20 and US-21 - The settings show model choices and a named voice. The clip does not verify successful synthesis with that selection or persistence across restart.
