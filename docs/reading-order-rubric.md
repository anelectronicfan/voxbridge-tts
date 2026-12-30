# Visual "Eye Drift" Reading-Order Rubric (`US-15` / `DR-011`)

VoxBridge extracts and chunks webpage text before audio synthesis begins. This rubric lets developers and agents evaluate the **ordered transcript** produced by the no-TTS dry-run harness against how a human reader's eyes naturally progress across the page.

## Running the No-TTS Dry-Run Harness

Offline fixture matrix (used in CI, zero network access):

```bash
python3 scripts/test-e2e.py --dump-transcripts
```

Export ordered transcripts to JSON for automated comparison or diffing:

```bash
python3 scripts/test-e2e.py --out-json /tmp/voxbridge-transcripts.json
```

Audit a single fixture:

```bash
python3 scripts/test-e2e.py --fixture google-ai-overview --dump-transcripts
```

Audit a single live page (explicit opt-in; never invoked by CI):

```bash
python3 scripts/test-e2e.py --url https://en.wikipedia.org/wiki/Acoustic_phonetics --dump-transcripts
```

## Five-Point Eye-Drift Checklist

Compare the rendered page (or screenshot) side by side with `chunks` / `spokenChunks` returned by `VOXBRIDGE_EXTRACT_PREVIEW`:

1. **Focal entry:** Chunk 1 starts at the primary title, headline, or focal answer (e.g., Wikipedia `#firstHeading`, Google `AI Overview`, Reddit post `h1`) — never at nav links, cookie banners, or sidebar logos.
2. **Column-coherent top-to-bottom scanpath:** Follow-on chunks progress through the main visual column in reading order without jumping sideways into infoboxes, citation rails, or recommended sidebars mid-paragraph.
3. **Gestalt containment & inline continuity:** Headings stay paired immediately before the body prose they introduce; inline links, bold terms, and entity buttons (e.g., `"David Baszucki"`) remain embedded inside their sentence rather than split or dropped.
4. **Natural end-matter termination:** Reading stops at the end of substantive content (e.g., before Wikipedia `See also` / `External links`, AO3 `#feedback`, or repetitive footer widgets). Multi-thread views (e.g., 4chan board index) continue across visible threads while dropping omitted-reply banners.
5. **Spoken cleanliness:** No raw citation markers (`[1]`), edit links (`[edit]`), icon ligatures, bare punctuation chunks (`>>`), social counters (in Clean Prose profile), or long raw URLs leak into `spokenChunks`.

## Defect Severity Table

Log failures as `docs/debug-reports/DR-NNN-*.md` (see `docs/debug-reports/TEMPLATE.md`) and link them to `US-09` / `US-15` in `docs/user-stories.json`:

| Severity | Definition | Examples |
|---|---|---|
| **P0 — Blocker** | Main content missing, wrong container chosen, or extraction throws. | Skipped AI Overview block (`DR-005`), only first thread read on board index (`DR-009`). |
| **P1 — Order / Drift** | Substantive prose appears out of natural visual reading order or interleaved with sidebar/card noise. | Figure captions spoken before lead paragraph (`DR-003`), inline YouTube cards breaking paragraphs (`DR-007`). |
| **P2 — Polish / Cleanliness** | Core order is right, but minor UI tokens, citations, or end-matter fragments remain. | Trailing `See also` heading, stray `[edit]`, or punctuation-only chunk (`>>`). |
