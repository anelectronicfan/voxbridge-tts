---
id: DR-016
date: 2026-12-29 00:41
source_recording: "Desktop 2026.12.29 - 00.41.09.04.DVR.mp4"
browser: "Windows desktop"
page_tested: "NVIDIA Instant Replay capture check"
commit: "unknown"
status: "info"
stories: ["US-19", "US-06"]
summary: "A five-minute desktop replay preserved microphone commentary. The tester explored using replay for retrospective debugging."
---

# Instant Replay capture check

## Test Setup
Windows desktop, 1920 x 802, 05:00. Reviewed both audio tracks separately. No VoxBridge narration test took place.

## Timeline of What Happened
- 00:00-02:51 - Desktop activity unrelated to the test omitted.
- 02:52-03:32 - Tester reports enabling Instant Replay and asks about disk space.
- 03:43-04:11 - Tester asks whether the overlay and mouse demonstration are visible in the saved replay.
- 04:19-04:43 - Tester considers ways to review hardware utilization.

## Expected vs. Observed
The replay preserved desktop video and intelligible microphone audio. Desktop sound was effectively silent throughout. There is no evidence of a playback stall. The upper-right overlay and cursor are visible. At 04:03 the pointer is on the FPS row and at 04:09 it reaches CPU temperature. At 04:06 GPU utilization reads 99% and CPU utilization 22%. CPU temperature changes from 45 C to 48 C by 04:33. These readings do not establish a cause for any playback issue.

## Transcript / Notice Text Captured
No VoxBridge notice.

## Spoken Commentary & Feedback
- 02:52 - "I've enabled Instant Replay." The tester suspects the earlier event occurred before activation.
- 03:04-03:32 - Asks whether available storage could inform advice on when to toggle replay.
- 03:57-04:11 - Suggests reviewing "the last five minutes" to interpret mouse gestures.
- 04:19-04:43 - Explores reviewing performance metrics through the overlay or NVIDIA MCP.

## Signals & Likely Area
US-19 remains exploratory. A saved file supports retrospective review. It does not establish live access to hardware metrics or the configured replay duration. No settings, access or automation changed.
