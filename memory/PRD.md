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

## Performance + DAW hover follow-up (Jun 2026)
- New module `src/audio/sampleLibraryCache.ts` — singleton fetch + O(1) Map
  lookup by `constant_name`. Eagerly preloaded on first import so the DAW and
  the sound browser share the same in-memory copy (no duplicate fetches).
- `Sounds.tsx` — replaced O(N) `library.samples.find()` per row with O(1)
  `byName.get()`, wrapped `applyLocalFilters` in `useMemo`, debounced the
  search input by 150 ms, and made `LocalSoundRow` lazy: each row's audio
  metadata is loaded only when the row scrolls into view (IntersectionObserver
  with 200 px root margin). For a 1 000-sample Added library this drops the
  Added-tab-open cost from "freeze for several seconds" to instant.
- `DAW.tsx` — Clip tooltip now mirrors the Added-sounds panel: File, Source
  line, Start measure, Length-in-measures, BPM, Key, Instrument, Genre, Role,
  and Duration. Falls back gracefully when `sample_library.json` isn't loaded.

## Editor preview + hover info (Jun 2026)
- `localSounds.ts` — added `subscribeLocalSounds()` pub/sub + `getAllLocalSoundNames()`;
  `registerLocalSound` / `registerFileServerSound` / `removeLocalSound` now fire change
  notifications so listeners stay in sync without polling.
- `Editor.tsx` — merges local sound names into the editor's `setSoundNames`
  effect (subscribed to the localSounds pub/sub), so every local constant in
  the script now renders the same in-line ▶ play button as standard sounds.
  Clicking it routes through the existing `togglePreview` thunk →
  `audioLibrary.getSound()` which already short-circuits to the in-memory
  AudioBuffer for local sounds (instant playback, no SSD round-trip).
- `EditorWidgets.ts` — `PreviewWidget` now sets a rich `title` tooltip on the
  preview button mirroring the LOCAL FILES panel + DAW clip tooltip: Sound
  name, BPM, Key, Instrument, Genre, Role, Local-file path, plus play/stop
  hint. Beat strings keep a simpler tooltip.

## Rich hover-card + "Match selected clip" (Jun 2026)
- New `src/audio/waveformMini.ts` — tiny zero-dep canvas painter that draws a
  min/max envelope from any AudioBuffer.
- New `src/daw/clipSelection.ts` — singleton + `useSelectedClip()` hook; the
  DAW writes, the LOCAL FILES panel reads.
- `EditorWidgets.ts` — replaced the native `title` tooltip with a rich,
  styled hover card (rendered once, reused across every ▶ widget). Shows
  name, BPM, Key, Instrument, Genre, Role, source, and a live mini-waveform
  decoded from the in-memory buffer (local) or audiolibrary (standard).
  Stays open while the cursor is over the card itself.
- `DAW.tsx` — clicking a clip selects it (`setSelectedClip(...)`), drawing a
  yellow ring + glow. Clicking the same clip again clears the selection.
- `Sounds.tsx` — Added new `LocalFilters.matchSelectedClip` + `bpmTolerance`
  fields. `LocalFilterPanel` renders a "selected clip" bar at the top of the
  Added view when a clip is selected: shows file/BPM/key/line + a "Match
  compatible sounds" toggle and editable ± BPM window (default 5). When
  enabled, the filter additionally enforces key equality (when both sides
  have key data) and BPM within tolerance.
- `applyLocalFilters` signature extended with `selectedClip` arg; memoised
  list now depends on it so the panel re-narrows the moment a clip is
  selected/cleared.
- Workspace recovery note: the skulpt vendor blobs
  (`lib/skulpt/dist/skulpt.min.js` and `skulpt-stdlib.js`) are
  .gitignore'd; restored from jsdelivr CDN after the accidental delete.

## Swap-clip action + browser waveform (Jun 2026)
- `Editor.tsx` — new `replaceFilekeyOnLine(lineNumber, oldKey, newKey)` API.
  Targets the first occurrence of `oldKey` on the given source line, falls
  back to ±3 lines for fitMedia calls split across multiple lines. Returns
  true/false so the UI can surface feedback.
- `Sounds.tsx` LocalSoundRow:
  - Added a "↔ swap" button on each row that shows only when **match mode is
    on AND a DAW clip is selected AND that clip is not already this sound**.
    Click ⇒ rewrites the corresponding `fitMedia(...)` line in place,
    flashes ✓ swapped (green) or "not found" (red), then promotes the
    selection's filekey to the new sound so chained swaps keep working.
  - Added a **mini-waveform canvas** below each row. Decoded buffer fetched
    lazily on first viewport intersection via `getDecodedBuffer()` (reuses
    the same cache used by playback — no extra decode). One `requestAnimationFrame`
    is used so the canvas has its final CSS width before painting.
