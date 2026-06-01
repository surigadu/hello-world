#!/usr/bin/env python3
"""
scan_samples.py — EarSketch Local Sample Library Scanner
=========================================================
Scans a folder of audio samples, extracts/infers metadata
(BPM, key, instrument role, EDM genre) from filenames and
audio analysis, and outputs sample_library.json.

Usage:
    pip install librosa mutagen
    python3 scan_samples.py /Volumes/MySSD/Samples

The output JSON is read by EarSketch's Sounds panel for filtering.

Dependencies:
    pip install librosa mutagen
"""

import os
import re
import json
import argparse
from pathlib import Path

# ── Try to import analysis libs (optional — fallback to filename only) ─────────
try:
    import librosa
    HAS_LIBROSA = True
except ImportError:
    HAS_LIBROSA = False
    print("[WARN] librosa not found. Install with: pip install librosa")
    print("       Falling back to filename-only metadata extraction.\n")

try:
    from mutagen import File as MutagenFile
    HAS_MUTAGEN = True
except ImportError:
    HAS_MUTAGEN = False

AUDIO_EXTENSIONS = {".wav", ".mp3", ".aiff", ".aif", ".flac", ".ogg", ".m4a"}

# ── Arrangement map: instrument name → role/section ────────────────────────────
INSTRUMENT_ROLES = {
    # RHYTHM SECTION
    "KICK":             "Rhythm Section",
    "CLAP":             "Rhythm Section",
    "SNARE":            "Rhythm Section",
    "HI-HAT":           "Rhythm Section",
    "HIHAT":            "Rhythm Section",
    "CLOSED HH":        "Rhythm Section",
    "OPEN HH":          "Rhythm Section",
    "RIDE":             "Rhythm Section",
    "CRASH":            "Rhythm Section",
    "TOM":              "Rhythm Section",
    "DRUM LOOP":        "Rhythm Section",
    "DRUM":             "Rhythm Section",
    # PERCUSSION LAYER
    "SHAKER":           "Percussion Layer",
    "TAMBOURINE":       "Percussion Layer",
    "CONGA":            "Percussion Layer",
    "BONGO":            "Percussion Layer",
    "RIMSHOT":          "Percussion Layer",
    "COWBELL":          "Percussion Layer",
    "WOODBLOCK":        "Percussion Layer",
    "STUTTER":          "Percussion Layer",
    "PERC":             "Percussion Layer",
    # BASS
    "SUB BASS":         "Bass",
    "SUB":              "Bass",
    "BASS LINE":        "Bass",
    "BASSLINE":         "Bass",
    "WOBBLE":           "Bass",
    "ACID":             "Bass",
    "REESE":            "Bass",
    "BASS":             "Bass",
    # HARMONIC LAYER
    "PAD":              "Harmonic Layer",
    "STAB":             "Harmonic Layer",
    "CHORD":            "Harmonic Layer",
    "PIANO":            "Harmonic Layer",
    "KEYS":             "Harmonic Layer",
    "STRINGS":          "Harmonic Layer",
    "BRASS":            "Harmonic Layer",
    "GUITAR":           "Harmonic Layer",
    # MELODIC LEAD
    "LEAD":             "Melodic Lead",
    "ARP":              "Melodic Lead",
    "PLUCK":            "Melodic Lead",
    "SYNTH":            "Melodic Lead",
    # TEXTURE & ATMOSPHERE
    "ATMOSPHERE":       "Texture & Atmosphere",
    "ATMOS":            "Texture & Atmosphere",
    "DRONE":            "Texture & Atmosphere",
    "NOISE":            "Texture & Atmosphere",
    "AMBIENT":          "Texture & Atmosphere",
    "TEXTURE":          "Texture & Atmosphere",
    "FX":               "Texture & Atmosphere",
    # EAR CANDY
    "BELL":             "Ear Candy",
    "KALIMBA":          "Ear Candy",
    "MARIMBA":          "Ear Candy",
    # TRANSITIONS
    "RISER":            "Transitions",
    "IMPACT":           "Transitions",
    "SWEEP":            "Transitions",
    "REVERSE":          "Transitions",
    "FILL":             "Transitions",
    "BUILDUP":          "Transitions",
    "DOWNLIFTER":       "Transitions",
    "UPLIFTER":         "Transitions",
    # VOCAL
    "VOCAL":            "Vocal",
    "VOX":              "Vocal",
    "VOICE":            "Vocal",
    "SPOKEN":           "Vocal",
    "CHOP":             "Vocal",
}

# ── EDM genre keywords in filenames ────────────────────────────────────────────
GENRE_KEYWORDS = {
    "HOUSE":            "House",
    "DEEP HOUSE":       "Deep House",
    "TECH HOUSE":       "Tech House",
    "TECHNO":           "Techno",
    "TRANCE":           "Trance",
    "PSYTRANCE":        "Psytrance",
    "DUBSTEP":          "Dubstep",
    "DRUM AND BASS":    "Drum and Bass",
    "DNB":              "Drum and Bass",
    "DnB":              "Drum and Bass",
    "BREAKBEAT":        "Breakbeat",
    "BREAKS":           "Breakbeat",
    "HARDSTYLE":        "Hardcore",
    "HARDCORE":         "Hardcore",
    "ELECTRO":          "Electro",
    "TRAP":             "Trap",
    "FUTURE BASS":      "Future Bass",
    "CHILLOUT":         "Downtempo",
    "DOWNTEMPO":        "Downtempo",
    "AMBIENT":          "Ambient",
    "IDM":              "IDM",
    "UK GARAGE":        "UK Garage",
    "GARAGE":           "UK Garage",
    "GRIME":            "Grime",
    "SYNTHPOP":         "Synth-pop",
    "SYNTH POP":        "Synth-pop",
    "VAPORWAVE":        "Vaporwave",
    "LOFI":             "Lo-Fi",
    "LO-FI":            "Lo-Fi",
    "DANCEHALL":        "Dancehall",
    "DUB":              "Dub",
    "EDM":              "EDM",
    "EW":               "EDM",     # e.g. "EW_128_BPM_FX_BUILDUP" = EarWorm EDM packs
}

# ── Key detection from filename ────────────────────────────────────────────────
# Matches patterns like: 4Am, 4Bm, Am, Cmaj, F#min, _Gm_, _A_MIN_, 8B, 4A, 3B (Camelot)
KEY_PATTERN = re.compile(
    r'(?:^|[_\-\s])('
    r'(?:[A-G][#b]?(?:maj|min|m|M|major|minor|MAJ|MIN|AMIN|AMAJ))'  # e.g. Am, F#maj
    r'|(?:\d{1,2}[AB])'            # Camelot: 4A, 11B, 8B
    r')(?:[_\-\s.]|$)',
    re.IGNORECASE
)

def extract_key(name: str) -> str | None:
    m = KEY_PATTERN.search(name)
    if not m:
        return None
    raw = m.group(1).upper()
    # Normalise Camelot → keep as-is, already meaningful for DJs
    return raw

def extract_bpm(name: str) -> int | None:
    """Extract BPM from filename. Matches: 128bpm, _128_, -128-, 128BPM, BPM128"""
    explicit = re.search(r'(?:^|[\s_\-])(\d{2,3})\s*bpm(?:$|[\s_\-.])', name, re.IGNORECASE)
    if explicit:
        bpm = int(explicit.group(1))
        if 60 <= bpm <= 220: return bpm

    bpm_prefix = re.search(r'bpm[\s_\-]*(\d{2,3})', name, re.IGNORECASE)
    if bpm_prefix:
        bpm = int(bpm_prefix.group(1))
        if 60 <= bpm <= 220: return bpm

    # Standalone 2-3 digit number between separators
    for m in re.finditer(r'(?:^|[\s_\-])(\d{2,3})(?:$|[\s_\-.])', name):
        bpm = int(m.group(1))
        if 60 <= bpm <= 220:
            return bpm
    return None

def detect_role(name: str) -> tuple[str, str]:
    """Returns (role, instrument) from filename."""
    upper = name.upper()
    for keyword, role in sorted(INSTRUMENT_ROLES.items(), key=lambda x: -len(x[0])):
        if keyword.upper() in upper:
            return role, keyword.title()
    return "Unknown", "Unknown"

def detect_genre(name: str, folder_path: str) -> str:
    """Infer EDM genre from filename and folder path."""
    combined = (name + " " + folder_path).upper()
    for keyword, genre in sorted(GENRE_KEYWORDS.items(), key=lambda x: -len(x[0])):
        if keyword.upper() in combined:
            return genre
    return "EDM"  # default for EDM sample packs

def analyse_audio(filepath: str) -> dict:
    """Use librosa to detect BPM and key from audio content."""
    result = {}
    if not HAS_LIBROSA:
        return result
    try:
        y, sr = librosa.load(filepath, sr=None, mono=True, duration=30)
        # BPM
        tempo, _ = librosa.beat.beat_track(y=y, sr=sr)
        if 60 <= float(tempo) <= 220:
            result["bpm_audio"] = round(float(tempo))
        # Key via chroma
        chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
        chroma_mean = chroma.mean(axis=1)
        NOTES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"]
        root = NOTES[chroma_mean.argmax()]
        # Simple major/minor heuristic: compare major 3rd (4 semitones) vs minor 3rd (3 semitones)
        root_idx = chroma_mean.argmax()
        major_third = chroma_mean[(root_idx + 4) % 12]
        minor_third = chroma_mean[(root_idx + 3) % 12]
        quality = "maj" if major_third > minor_third else "min"
        result["key_audio"] = f"{root}{quality}"
    except Exception as e:
        pass
    return result

def to_constant_name(filename: str) -> str:
    base = re.sub(r'\.[^.]+$', '', filename).upper()
    base = re.sub(r'[^A-Z0-9]+', '_', base).strip('_')
    if base and base[0].isdigit():
        base = 'S_' + base
    return base

def scan_folder(root: str, use_audio_analysis: bool = True) -> list[dict]:
    samples = []
    root_path = Path(root)
    all_files = []
    for ext in AUDIO_EXTENSIONS:
        all_files.extend(root_path.rglob(f'*{ext}'))
        all_files.extend(root_path.rglob(f'*{ext.upper()}'))

    total = len(all_files)
    print(f"Found {total} audio files in {root}")

    for i, filepath in enumerate(sorted(set(all_files))):
        filename = filepath.name
        name_no_ext = filepath.stem
        relative = str(filepath.relative_to(root_path))
        folder_parts = str(filepath.parent.relative_to(root_path))
        constant_name = to_constant_name(filename)

        # ── Filename-based extraction ──────────────────────────────────────────
        bpm_file = extract_bpm(name_no_ext) or extract_bpm(folder_parts)
        key_file = extract_key(name_no_ext) or extract_key(folder_parts)
        role, instrument = detect_role(name_no_ext + " " + folder_parts)
        genre = detect_genre(name_no_ext, folder_parts)

        entry = {
            "constant_name":  constant_name,
            "filename":       filename,
            "relative_path":  relative,
            "folder":         folder_parts,
            "genre":          genre,
            "role":           role,           # Arrangement map section
            "instrument":     instrument,     # Specific sound type
            "bpm":            bpm_file,
            "key":            key_file,
            "bpm_source":     "filename" if bpm_file else None,
            "key_source":     "filename" if key_file else None,
        }

        # ── Audio analysis (slower, optional) ─────────────────────────────────
        if use_audio_analysis:
            if (i + 1) % 50 == 0:
                print(f"  Analysing... {i+1}/{total}")
            audio_data = analyse_audio(str(filepath))
            if audio_data.get("bpm_audio") and not bpm_file:
                entry["bpm"] = audio_data["bpm_audio"]
                entry["bpm_source"] = "audio_analysis"
            if audio_data.get("key_audio") and not key_file:
                entry["key"] = audio_data["key_audio"]
                entry["key_source"] = "audio_analysis"

        samples.append(entry)

    return samples

def build_folder_structure(samples: list[dict]) -> dict:
    """Build a nested folder structure grouped by role → genre → instrument."""
    structure = {}
    for s in samples:
        role = s["role"]
        genre = s["genre"]
        instrument = s["instrument"]
        structure.setdefault(role, {}).setdefault(genre, {}).setdefault(instrument, []).append(s["constant_name"])
    return structure

def main():
    parser = argparse.ArgumentParser(description="Scan audio samples and generate sample_library.json")
    parser.add_argument("folder", help="Root folder to scan (e.g. /Volumes/MySSD/Samples)")
    parser.add_argument("--no-audio", action="store_true", help="Skip audio analysis (filename only, much faster)")
    parser.add_argument("--output", default="sample_library.json", help="Output JSON file path")
    args = parser.parse_args()

    samples = scan_folder(args.folder, use_audio_analysis=not args.no_audio)
    structure = build_folder_structure(samples)

    output = {
        "version": 1,
        "scanned_from": args.folder,
        "total": len(samples),
        "samples": samples,
        "structure": structure,   # role → genre → instrument → [constant_names]
    }

    with open(args.output, "w") as f:
        json.dump(output, f, indent=2)

    print(f"\n✓ Scanned {len(samples)} samples")
    print(f"✓ Written to {args.output}")

    # Print summary
    print("\n── Summary by Role ──────────────────────")
    for role, genres in sorted(structure.items()):
        count = sum(len(names) for instruments in genres.values() for names in instruments.values())
        print(f"  {role}: {count} samples")
    print("\n── Summary by Genre ─────────────────────")
    genre_counts: dict[str, int] = {}
    for s in samples:
        genre_counts[s["genre"]] = genre_counts.get(s["genre"], 0) + 1
    for genre, count in sorted(genre_counts.items(), key=lambda x: -x[1]):
        print(f"  {genre}: {count} samples")
    print("\n── Samples missing BPM ──────────────────")
    no_bpm = [s["filename"] for s in samples if not s["bpm"]]
    print(f"  {len(no_bpm)} samples have no BPM detected")
    print("\n── Samples missing Key ──────────────────")
    no_key = [s["filename"] for s in samples if not s["key"]]
    print(f"  {len(no_key)} samples have no Key detected")

if __name__ == "__main__":
    main()
