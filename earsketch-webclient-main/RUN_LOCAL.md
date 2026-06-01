# Running EarSketch locally (with your modifications)

Node 20.x is required (see `engines` in package.json).

## 1. Install dependencies (once)

```bash
cd earsketch-webclient-main
npm install
```

On Apple Silicon / Linux ARM you may need to additionally install the platform
Rollup binary if `npm install` warns about it:

```bash
npm install @rollup/rollup-linux-arm64-gnu --no-save   # Linux ARM
npm install @rollup/rollup-darwin-arm64 --no-save      # macOS Apple Silicon
```

## 2. (Optional) Scan your sample library

This populates `fileserver/sample_library.json` so the **Genre / Role / Key /
Instrument** filters and the **Key + Measures hover tooltips** show rich
metadata. Without scanning, filters still work — they fall back to filename
matching and the hover tooltip still computes BPM × measures from the audio
file's duration.

```bash
pip install librosa mutagen      # optional, enables audio-based BPM/key detection
python3 scan_samples.py /path/to/your/sample/folder
# Faster (filename-only):
python3 scan_samples.py /path/to/your/sample/folder --no-audio
```

The output `sample_library.json` ends up next to `scan_samples.py`. Copy/move
it into `fileserver/sample_library.json` so the file server can serve it:

```bash
mv sample_library.json fileserver/sample_library.json
```

## 3. Edit your watched folders

Open `fileserver/server.js` and set `WATCHED_ROOTS` to the folders you want to
browse from the **LOCAL FILES → Browse Drive** tab, e.g.:

```js
const WATCHED_ROOTS = [
    "/Users/you/Music",
    "/Volumes/ssd/EDM",
]
```

## 4. Start the two servers

In **two separate terminals**:

```bash
# Terminal 1 — local file server (port 9876)
node fileserver/server.js

# Terminal 2 — Vite dev server (port 5173)
npm run dev
```

Then open <http://localhost:5173/> in your browser.

---

## What's new in the Added-sounds panel

1. **Instrument filter (priority)** — chips multi-select grouped by arrangement
   role (Rhythm Section → Percussion Layer → Bass → Harmonic Layer → Melodic
   Lead → Texture & Atmosphere → Ear Candy → Transitions → Vocal). Works even
   without `sample_library.json` (falls back to filename matching).
2. **Genre multi-select dropdown** — searchable; pick one or many. Always
   visible at the top of the filter panel.
3. **Hover tooltip** on every Added sound now shows:
   - File name + constant name
   - BPM (from filename / scan / manual override)
   - **Key** (from `sample_library.json` or filename fallback) — also shown as
     a coloured pill next to the sound name
   - **Number of measures** (computed as `duration × bpm / 60 / 4`) — also
     shown as a coloured pill next to the sound name
   - Duration in seconds, plus instrument / genre / role when available
4. **Filter logic** — AND between filter types, OR within (e.g. Instrument =
   {Kick, Snare} AND Genre = {House, Techno} returns kicks-or-snares that are
   also house-or-techno).
