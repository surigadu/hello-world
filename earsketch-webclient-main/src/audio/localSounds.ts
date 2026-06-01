// Registry for local audio files loaded from the user's hard disk.
// These are stored as blob URLs mapped by their constant name (e.g. "MY_KICK_DRUM").
// The registry is module-level so it persists for the lifetime of the browser session.

import ctx from "../audio/context"
import { SoundEntity } from "common"

export interface LocalSound {
    entity: SoundEntity
    blobUrl: string
    file: File  // kept so audiolibrary can read it directly via arrayBuffer()
    // Decoded AudioBuffer — populated eagerly on registration so subsequent
    // getSound() calls are instant (no SSD read, no codec decode).
    buffer: AudioBuffer | null
    // In-progress decode promise — so concurrent callers await the same work, never double-decode.
    bufferPromise: Promise<AudioBuffer> | null
}

// Map from constant name (filekey) → { entity, blobUrl, file }
const registry = new Map<string, LocalSound>()

// Derives a safe ALL_CAPS_UNDERSCORE constant name from a filename.
// e.g. "my kick drum.wav" → "MY_KICK_DRUM"
// e.g. "05_140_AMIN_DEMO.wav" → "S_05_140_AMIN_DEMO"  (prefix S_ when starts with digit)
export function toConstantName(filename: string): string {
    const base = filename
        .replace(/\.[^.]+$/, "")           // strip extension
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")       // non-alphanumeric chars → underscore
        .replace(/^_+|_+$/g, "")           // trim leading/trailing underscores
    // Identifiers cannot start with a digit in Python or JavaScript
    return /^[0-9]/.test(base) ? "S_" + base : base
}

// Try to extract a BPM hint from a filename.
// Matches patterns like "140bpm", "140 BPM", "_140_", "- 128 -" etc.
// Returns undefined if no reliable BPM hint is found.
export function extractBPMFromFilename(filename: string): number | undefined {
    // Pattern 1: explicit "bpm" suffix e.g. "mysound_140bpm.wav", "140BPM_kick.wav"
    const explicitMatch = filename.match(/(?:^|[\s_\-])(\d{2,3})\s*bpm(?:$|[\s_\-.])/i)
    if (explicitMatch) {
        const bpm = parseInt(explicitMatch[1])
        if (bpm >= 60 && bpm <= 200) return bpm
    }
    // Pattern 2: standalone 2-3 digit number surrounded by separators e.g. "_140_", "- 128 -", " 90 "
    const numberMatches = filename.match(/(?:^|[\s_\-])(\d{2,3})(?:$|[\s_\-.])/g)
    if (numberMatches) {
        for (const m of numberMatches) {
            const bpm = parseInt(m.replace(/[^0-9]/g, ""))
            if (bpm >= 60 && bpm <= 200) return bpm
        }
    }
    return undefined
}

// ─── Decode concurrency limiter ──────────────────────────────────────────────
// Prevents firing hundreds of simultaneous decodeAudioData calls when a large
// folder is added. Keeps at most MAX_CONCURRENT decodes running at once.
const MAX_CONCURRENT_DECODES = 4
let activeDecodes = 0
const decodeQueue: Array<() => void> = []

function runNextDecode() {
    if (decodeQueue.length > 0 && activeDecodes < MAX_CONCURRENT_DECODES) {
        activeDecodes++
        decodeQueue.shift()!()
    }
}

function throttledDecode(fn: () => Promise<AudioBuffer>): Promise<AudioBuffer> {
    return new Promise((resolve, reject) => {
        const run = () => {
            fn().then(buf => {
                activeDecodes--
                runNextDecode()
                resolve(buf)
            }).catch(err => {
                activeDecodes--
                runNextDecode()
                reject(err)
            })
        }
        if (activeDecodes < MAX_CONCURRENT_DECODES) {
            activeDecodes++
            run()
        } else {
            decodeQueue.push(run)
        }
    })
}

// ─── LRU AudioBuffer cache ────────────────────────────────────────────────────
// Decoded AudioBuffers are large (raw PCM floats). We keep only the most recently
// used sounds in memory. When the limit is exceeded the oldest buffer is evicted —
// it will be re-decoded on next use (one SSD read, ~100ms), which is far better
// than keeping 3GB of decoded audio permanently in the browser tab.
const LRU_MAX = 30  // max number of decoded buffers kept in memory simultaneously
const lruOrder: string[] = []  // front = oldest, back = most-recently-used

function lruTouch(name: string) {
    const idx = lruOrder.indexOf(name)
    if (idx !== -1) lruOrder.splice(idx, 1)
    lruOrder.push(name)
    // Evict oldest if over limit
    while (lruOrder.length > LRU_MAX) {
        const evict = lruOrder.shift()!
        const entry = registry.get(evict)
        if (entry) {
            entry.buffer = null  // release the AudioBuffer — GC will reclaim the RAM
        }
    }
}

// Decode a File's raw bytes into an AudioBuffer.
async function decodeFile(file: File): Promise<AudioBuffer> {
    const data = await file.arrayBuffer()
    return ctx.decodeAudioData(data)
}

// Decode from a URL (used for file-server sounds including CAF→WAV conversions).
async function decodeFromUrl(url: string): Promise<AudioBuffer> {
    const data = await (await fetch(url)).arrayBuffer()
    return ctx.decodeAudioData(data)
}

// Register a local File as a sound constant. Returns the constant name used.
// Registration is instant — NO eager decoding. Decoding happens on first use only.
export function registerLocalSound(file: File): string {
    const name = toConstantName(file.name)

    // Revoke any existing blob URL for this name to free memory
    if (registry.has(name)) {
        const existing = registry.get(name)!
        if (existing.blobUrl.startsWith("blob:")) URL.revokeObjectURL(existing.blobUrl)
    }

    const blobUrl = URL.createObjectURL(file)
    const tempo = extractBPMFromFilename(file.name)

    const entity: SoundEntity = {
        name,
        folder: "LOCAL",
        file_key: file.name,
        path: blobUrl,
        artist: "",
        genre: "",
        instrument: "",
        tempo: tempo as any,
        year: "",
        public: 0,
        keySignature: undefined,
    }

    // Registration is instant — buffer stays null until getDecodedBuffer() is called.
    registry.set(name, { entity, blobUrl, file, buffer: null, bufferPromise: null })
    notifyLocalSoundsChanged()
    return name
}

// Returns the decoded AudioBuffer for a local sound.
// - Already decoded and in LRU → instant (zero async work)
// - In-progress decode → awaits the same promise (never double-decodes)
// - Not yet decoded → decodes now with concurrency throttling
export async function getDecodedBuffer(name: string): Promise<AudioBuffer> {
    const entry = registry.get(name)
    if (!entry) throw new ReferenceError(`Local sound "${name}" not found in registry`)

    // Cache hit
    if (entry.buffer) {
        lruTouch(name)
        return entry.buffer
    }

    // Decode already in progress — join it
    if (entry.bufferPromise) return entry.bufferPromise

    // Decode on demand with throttling
    const decodeFn = entry.file
        ? () => decodeFile(entry.file)
        : () => decodeFromUrl(entry.blobUrl)

    entry.bufferPromise = throttledDecode(decodeFn).then(buffer => {
        entry.buffer = buffer
        entry.bufferPromise = null
        lruTouch(name)
        return buffer
    }).catch(err => {
        entry.bufferPromise = null
        throw err
    })

    return entry.bufferPromise
}

// Override the tempo for a local sound manually.
// Also clears the cached promise in audiolibrary so the next getSound() call
// picks up the new tempo and retriggers timestretch correctly.
export function setLocalSoundTempo(name: string, tempo: number | undefined): void {
    const entry = registry.get(name)
    if (!entry) return
    entry.entity.tempo = tempo as any
    // Clear the decoded buffer cache so audiolibrary re-runs with the new tempo
    entry.buffer = null
    entry.bufferPromise = null
    // Remove from LRU so eviction logic stays consistent
    const idx = lruOrder.indexOf(name)
    if (idx !== -1) lruOrder.splice(idx, 1)
}

// Remove a local sound and free its blob URL.
export function removeLocalSound(name: string): void {
    const entry = registry.get(name)
    if (entry) {
        URL.revokeObjectURL(entry.blobUrl)
        registry.delete(name)
        notifyLocalSoundsChanged()
    }
}

// Returns the LocalSound entry for a name, or undefined if it's not local.
export function getLocalSound(name: string): LocalSound | undefined {
    return registry.get(name)
}

// Returns true if this name belongs to a local file.
export function isLocalSound(name: string): boolean {
    return registry.has(name)
}

// Returns all registered local sounds (for rendering in the UI).
export function getAllLocalSounds(): LocalSound[] {
    return Array.from(registry.values())
}

// ─── Local-sound change listeners ─────────────────────────────────────────────
// Lightweight pub/sub used by the code editor (and anything else) to keep its
// list of preview-able sound names in sync with the local-sounds registry.

const changeListeners = new Set<() => void>()
function notifyLocalSoundsChanged() {
    changeListeners.forEach(fn => {
        try { fn() } catch { /* listener errors should not break callers */ }
    })
}

export function subscribeLocalSounds(fn: () => void): () => void {
    changeListeners.add(fn)
    return () => { changeListeners.delete(fn) }
}

// Returns all currently-registered local sound NAMES.
export function getAllLocalSoundNames(): string[] {
    return Array.from(registry.keys())
}


// ─── Memory management ───────────────────────────────────────────────────────

// Returns a snapshot of current memory usage for the local sounds registry.
export function getMemoryStats() {
    let decodedCount = 0
    let pendingCount = 0
    let unloadedCount = 0

    for (const entry of registry.values()) {
        if (entry.buffer) decodedCount++
        else if (entry.bufferPromise) pendingCount++
        else unloadedCount++
    }

    // Rough estimate: stereo 44.1kHz float32 = 2 channels × 4 bytes × sampleRate × duration
    const estimatedMB = lruOrder.reduce((sum, name) => {
        const buf = registry.get(name)?.buffer
        return buf ? sum + (buf.numberOfChannels * buf.length * 4) / (1024 * 1024) : sum
    }, 0)

    return {
        total: registry.size,
        decoded: decodedCount,
        pending: pendingCount,
        unloaded: unloadedCount,
        lruSlots: `${lruOrder.length}/${LRU_MAX}`,
        estimatedRAM: estimatedMB.toFixed(1) + " MB",
    }
}

// Evict all decoded buffers from memory immediately.
// They will be re-decoded on next use. Call this if the tab is running low on RAM.
export function clearDecodedBuffers() {
    for (const entry of registry.values()) {
        entry.buffer = null
        entry.bufferPromise = null
    }
    lruOrder.length = 0
}

// ─── File server support ─────────────────────────────────────────────────────

export const FILE_SERVER = "http://localhost:9876"

// Formats that need server-side conversion (afconvert) before the browser can decode them
const NEEDS_CONVERSION = new Set([".caf", ".aac", ".wma"])

function needsServerConversion(filename: string): boolean {
    const ext = filename.slice(filename.lastIndexOf(".")).toLowerCase()
    return NEEDS_CONVERSION.has(ext)
}

// Register a sound served by the local file server (no File object — URL only).
export function registerFileServerSound(filePath: string): string {
    const filename = filePath.split("/").pop()!
    const name = toConstantName(filename)
    // CAF and other non-native formats go through /convert (afconvert → WAV)
    // Native formats go through /file directly — no conversion overhead
    const endpoint = needsServerConversion(filename) ? "convert" : "file"
    const url = `${FILE_SERVER}/${endpoint}?path=${encodeURIComponent(filePath)}`

    // Revoke any existing blob URL for this name (only relevant if previously registered via file picker)
    if (registry.has(name)) {
        const existing = registry.get(name)!
        if (existing.blobUrl.startsWith("blob:")) {
            URL.revokeObjectURL(existing.blobUrl)
        }
    }

    // Try to get BPM from the filename before falling back to audio analysis
    const tempo = extractBPMFromFilename(filename)

    const entity: SoundEntity = {
        name,
        folder: "LOCAL",
        file_key: filename,
        path: url,
        artist: "",
        genre: "",
        instrument: "",
        tempo: tempo as any,
        year: "",
        public: 0,
        keySignature: undefined,
    }

    // File-server sounds have no File object; buffer decoded on first getDecodedBuffer() call.
    registry.set(name, { entity, blobUrl: url, file: null as any, buffer: null, bufferPromise: null })
    notifyLocalSoundsChanged()
    return name
}
