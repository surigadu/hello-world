# EarSketch Customisation — Added-Sounds Filter Enhancement

## Original problem statement
User is customising EarSketch (drum/sample browser) and wants — under the
"Added" sounds tab of LOCAL FILES — (a) an Instruments filter based on the
arrangement map (with priority over genre), (b) a multi-genre selector
(dropdown w/ checkboxes + search), (c) hover tooltips on each sound showing
the key (from sample_library.json) and the number of measures, and (d) a
runnable-as-localhost setup.

## Tech stack
- Vite + React 18 + TypeScript (EarSketch webclient, node 20)
- Express fileserver (node) at :9876 for browsing the user's local
  audio drives and serving `sample_library.json`
- Optional Python scanner (`scan_samples.py`, librosa+mutagen) that
  emits `sample_library.json` with role/genre/instrument/bpm/key per sample

## Implementation (Jun 2026)
- `src/browser/Sounds.tsx`
  - New `ARRANGEMENT_INSTRUMENTS` map: instruments grouped by arrangement role
  - New `GenreMultiSelect` — searchable multi-select dropdown with checkboxes
  - `LocalFilterPanel` refactor:
    - Genre selector always-visible at top (dropdown with search + checkboxes)
    - Tabs reorganised: **Instrument** (default) | Role | Key | BPM
    - Instrument tab = chip multi-select grouped by role; works even without
      a scanned library (falls back to filename matching)
  - `applyLocalFilters` + `matchesInstrument`: AND between filter types, OR
    within each selection set
  - `LocalSoundRow`:
    - Loads audio duration via lightweight `<audio preload="metadata">`
    - Computes `measures = duration × bpm / 60 / 4`
    - Tooltip extended with Key, Measures, Duration, Instrument/Genre/Role
    - Inline pills next to the name: Key (purple) and Measures (blue)
    - Receives `meta?: SampleMeta` from the parent (`LocalSoundsSection`)
- `RUN_LOCAL.md` added with step-by-step local-run instructions
- Filter logic confirmed: Instrument AND Genre AND Role AND Key AND BPM-range;
  OR within each set of selected values

## Verified
- `npx tsc --noEmit` — no new errors introduced (3 pre-existing unrelated
  warnings remain in the user's earlier modifications)
- `npx vite` serves `Sounds.tsx` at HTTP 200 (~295 KB transformed JS) with no
  transform errors
- `node fileserver/server.js` boots and serves `/library` (6 MB JSON, 13 046
  samples) at HTTP 200

## Backlog / Next
- (UX) Persist Added-tab filters across page refresh via localStorage
- (UX) Bulk-tag instruments for sounds whose `instrument` is "Unknown" right
  from the row (quick chip picker)
- (PERF) Index `library.samples` by `constant_name` once on load so per-row
  `find()` lookups become O(1)
