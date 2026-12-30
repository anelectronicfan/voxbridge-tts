# Phase 2 Live Verification Runbook

Structured checklist for verifying all **13 `verify` user stories (`US-02`–`US-05`, `US-07`, `US-08`, `US-10`–`US-14`, `US-18`, `US-20`, `US-21`)** plus the two open Windows Firefox reports (**`DR-014`**, **`DR-015`**) in four short recording sessions (3–5 minutes each).

*(Notice: `US-18` is added here as part of Phase 2 Prep so we confirm one-click rebuild/reload right in Pre-Flight.)*

## Pre-Flight (30 seconds)
- [ ] Run `scripts\dev-rebuild.cmd` (or `python3 scripts/build.py` on macOS/Linux).
- [ ] Click the **`↻`** icon in the VoxBridge toolbar popup (or **`↻ Reload Extension`** in Options).
- [ ] Confirm the build badge in Popup, Options, and the floating HUD matches `git rev-parse --short=7 HEAD` (no `commit: "unknown"` in new debug reports).
- [ ] Confirm open tabs respond immediately after reload without pressing F5 (`US-18`).

---

## Session 1 — Windows Firefox (`DR-014`, `DR-015`, `US-02`, `US-04`, `US-05`, `US-20`, `US-21`)
- [ ] **Voicebox authorized origin (`US-04`):** With the Firefox extension origin permitted in Voicebox, run **Read Whole Page** on the VoxBridge README and confirm the selected local voice plays (no 403 fallback).
- [ ] **Voicebox rejected origin (`US-04`, `DR-014`):** Temporarily trigger a 403 rejection and confirm a clear notice + audible Browser Voice fallback.
- [ ] **Preset dropdowns (`US-20`, `US-21`, `DR-015`):** Open Options → Presets → Edit. Verify **Fetch Voices** shows voice names (not bare UUIDs), **Model** offers `tts-1` in OpenAI-compatible mode plus custom ID entry, and selections persist after Save + browser restart.
- [ ] **Kokoro Heart at `1x` & `2x` (`US-02`, `US-05`, `DR-014`, `DR-015`):** Read the VoxBridge GitHub README from card 1 through cards 2/66, 56, and 80 (keep Console open). Confirm audio stays intelligible with no onset clipping at `2x`; if a WebGPU validation error fires, confirm automatic WASM failover notice appears.
- [ ] **HUD copy & short-viewport scroll (`US-05`, `DR-014`):** Highlight and copy text out of `.vb-notice`. Dock DevTools so the viewport is short, expand the transcript, scroll manually back to Row 1, and confirm narration does not yank the transcript or scroll the host page.

---

## Session 2 — Windows Chrome / Edge (`US-02`, `US-03`, `US-07`, `US-08`, `US-10`, `DR-004`, `DR-009`)
- [ ] **Google Search AI Overview (`US-03`, `US-07`, `DR-004`):** Run **Read Whole Page** on a Google Search query with AI Overview (e.g., Roblox founders). Confirm inline entity links (`David Baszucki`, `Erik Cassel`) are read inside their sentence while `Show more`, YouTube cards, and the right-hand citation rail are skipped.
- [ ] **Wikipedia article (`US-07`, `US-08`):** Confirm lead prose precedes any figure captions, `[1]`/`[edit]` markers are stripped, and reading stops before `See also` / `External links`.
- [ ] **4chan board index (`US-10`, `DR-009`):** On a non-catalog board index, confirm reading continues past Thread 1 into Thread 2+ while skipping omitted-reply `.summary` banners and `>>` quote chunks.
- [ ] **Transport & highlighting (`US-02`, `US-08`):** Click **Next/Prev** rapidly 5+ times with no 30–48s stall; click **Pause** while showing `Synthesizing…` and confirm playback does not leak; click a transcript row while paused and confirm silent jump + accurate full-sentence highlight (including leading bold/link markup).

---

## Session 3 — YouTube Shorts SPA & Verbosity (`US-11`, `US-12`, `US-13`, `DR-010`)
- [ ] **SPA route change (`US-11`):** Start reading a YouTube Short, navigate to the next Short, and confirm the HUD shows the `"Page changed — click Refresh"` banner without speaking stale chunks; click **Refresh** to read the new Short.
- [ ] **HUD Stop vs Close (`US-11`):** Click the dedicated **Stop** button and confirm playback/highlight stop while the HUD stays open; click **Close** and confirm the HUD unmounts.
- [ ] **Read This Section & Switcher (`US-12`):** Right-click inside the Comments drawer (`#anchored-panel`) → **Read This Section**. Hover sibling chips in the HUD Section Switcher to verify the DOM highlight overlay, then click a chip to switch.
- [ ] **Verbosity presets (`US-13`):** Switch Options → General between **Clean Prose**, **Social & Comments**, and **Full Accessibility** and verify emojis/hashtags/counts/UI controls respond as labeled.

---

## Session 4 — Firefox for Android (`US-14`)
- [ ] Install `dist/voxbridge-firefox.xpi` cleanly (no desktop `contextMenus` startup crash).
- [ ] Confirm mobile popup spans full width with touch-friendly button/select heights.
- [ ] Confirm floating HUD renders cleanly on narrow viewports and drags smoothly without sliding off-screen.
- [ ] Verify lock-screen / headphone **MediaSession** play, pause, next, previous, and stop controls.
- [ ] Test adding a Tailscale/LAN provider URL (with port) and confirm the optional host-permission prompt succeeds cleanly.

---

## Recording Outcomes
- File any defects as `docs/debug-reports/DR-NNN-*.md` from [TEMPLATE.md](debug-reports/TEMPLATE.md) (include the exact commit printed in `#vb-build`!).
- Promote passing stories in `docs/user-stories.json` from `verify` → `verified` and close resolved `DR-014` / `DR-015` reports.
