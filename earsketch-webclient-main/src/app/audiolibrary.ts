// Fetch audio and metadata from the EarSketch library.
import ctx from "../audio/context"
import { SoundEntity } from "common"
import esconsole from "../esconsole"
import { getLocalSound, getDecodedBuffer, isLocalSound, getAllLocalSounds } from "../audio/localSounds"

const STATIC_AUDIO_URL_DOMAIN = URL_DOMAIN === "https://api.ersktch.gatech.edu/EarSketchWS"
    ? "https://earsketch.gatech.edu/backend-static"
    : "https://earsketch-test.ersktch.gatech.edu/backend-static"

export type Sound = SoundEntity & { buffer: AudioBuffer }

export const cache = {
    // We cache promises (rather than results) so we don't launch a second request while waiting on the first request.
    standardSounds: null as Promise<{ sounds: SoundEntity[], folders: string[] }> | null,
    promises: Object.create(null) as { [key: string]: Promise<Sound> },
}

// Get an audio buffer from a file key.
//   filekey: The constant associated with the audio clip that users type in EarSketch code.
export function getSound(filekey: string) {
    // Cache hit. A request for this sound is already in-progress/complete.
    const promiseFromCache = cache.promises[filekey]
    if (promiseFromCache) return promiseFromCache

    // Local sound: rebuild from the pre-decoded in-memory buffer instantly.
    // This handles the case where an external clearCache() call (e.g. SoundUploader,
    // soundsThunks) wiped cache.promises entirely with `cache.promises = {}`.
    // getDecodedBuffer() returns the already-decoded AudioBuffer synchronously
    // via a resolved promise — no SSD read, no decodeAudioData, no delay.
    if (isLocalSound(filekey)) {
        const promise = _getLocalSound(filekey)
        cache.promises[filekey] = promise
        return promise.catch(error => {
            delete cache.promises[filekey]
            throw error
        })
    }

    // Cache miss. Store promise immediately to prevent new duplicate requests.
    const promise = _getSound(filekey)
    cache.promises[filekey] = promise

    return promise.catch(error => {
        // Request failed. Remove from cache so future requests can try again.
        delete cache.promises[filekey]
        throw error
    })
}

// Detect BPM from an AudioBuffer using onset-based autocorrelation.
// Returns undefined if detection is unreliable (e.g. non-rhythmic content).
function detectBPM(buffer: AudioBuffer): number | undefined {
    // Downsample to mono at 4410 Hz (1/10 of 44100) for fast analysis
    const sampleRate = buffer.sampleRate
    const downsample = 10
    const targetRate = sampleRate / downsample
    const channelData = buffer.getChannelData(0)
    const len = Math.floor(channelData.length / downsample)

    // Build energy envelope via half-wave rectified first-order difference
    const energy = new Float32Array(len)
    for (let i = 1; i < len; i++) {
        const diff = channelData[i * downsample] - channelData[(i - 1) * downsample]
        energy[i] = diff > 0 ? diff : 0
    }

    // Autocorrelation over lag range corresponding to 60–200 BPM
    const minLag = Math.floor(targetRate * 60 / 200)
    const maxLag = Math.floor(targetRate * 60 / 60)
    let bestLag = minLag
    let bestCorr = -Infinity

    for (let lag = minLag; lag <= maxLag; lag++) {
        let corr = 0
        for (let i = 0; i < len - lag; i++) {
            corr += energy[i] * energy[i + lag]
        }
        if (corr > bestCorr) { bestCorr = corr; bestLag = lag }
    }

    const bpm = Math.round(targetRate * 60 / bestLag)
    // Sanity check: return undefined for anything outside a reasonable range
    return (bpm >= 60 && bpm <= 200) ? bpm : undefined
}

// Decode a locally registered audio file into a Sound object.
// Uses the pre-decoded buffer stored in the localSounds registry — instant after
// first load, no SSD read, no codec work on repeat calls (e.g. every Run press).
async function _getLocalSound(name: string): Promise<Sound> {
    esconsole("Loading local audio: " + name, ["debug", "audiolibrary"])

    const localSound = getLocalSound(name)
    if (!localSound) {
        throw new ReferenceError(`Local sound "${name}" not found in registry`)
    }

    // getDecodedBuffer returns immediately if already decoded, or awaits the
    // in-progress background decode started at registration time.
    let buffer: AudioBuffer
    try {
        buffer = await getDecodedBuffer(name)
    } catch (err) {
        esconsole("Error decoding local audio: " + name, ["error", "audiolibrary"])
        throw err
    }

    // For file-server sounds that went through /convert (CAF → WAV via afconvert),
    // the blobUrl is an http URL. Check if it points to /convert so we know the
    // decoded data came from a converted file (no special offset fix needed for WAV,
    // but we log it for debugging).
    const isConverted = localSound.blobUrl.includes("/convert?")
    if (isConverted) {
        esconsole(`${name} was served via afconvert (CAF → WAV)`, ["debug", "audiolibrary"])
    }

    // Auto-detect BPM so postRun can timestretch the clip correctly.
    // If the entity already has a tempo (e.g. set from filename), keep it.
    let tempo = localSound.entity.tempo
    if (!tempo) {
        tempo = detectBPM(buffer)
        if (tempo) {
            esconsole(`Detected BPM for ${name}: ${tempo}`, ["debug", "audiolibrary"])
            // Update the registry so subsequent calls and the UI see the detected tempo
            localSound.entity.tempo = tempo
        } else {
            esconsole(`Could not detect BPM for ${name}, treating as tempoless`, ["debug", "audiolibrary"])
        }
    }

    // Build the final Sound object with the resolved tempo.
    // Spread localSound.entity AFTER tempo detection so the cached promise
    // returned by getSound() always carries the correct tempo — this is critical
    // because postRun.getClipTempo() calls getSound() a second time and reads
    // sound.tempo to decide whether to timestretch.
    const sound: Sound = { ...localSound.entity, tempo, buffer }

    // Re-store in cache.promises with the BPM-resolved entity so any subsequent
    // getSound() call (e.g. getClipTempo) gets the complete object immediately.
    cache.promises[name] = Promise.resolve(sound)

    esconsole("Local sound ready: " + name, ["debug", "audiolibrary"])
    return sound
}

async function _getSound(name: string) {
    esconsole("Loading audio: " + name, ["debug", "audiolibrary"])

    // STEP 1: check if sound exists
    // TODO: Sample download includes clip verification on server side, so probably we can skip the first part.
    let result
    try {
        result = await getMetadata(name)
    } catch (err) {
        esconsole("Error getting sound: " + name, ["error", "audiolibrary"])
        throw err
    }
    if (result === null) {
        throw new ReferenceError(`Sound ${name} does not exist`)
    }

    // Server uses -1 to indicate no tempo; for type-safety, we remap this to undefined.
    if (result.tempo === -1) {
        result.tempo = undefined
    }

    // STEP 2: Ask the server for the audio file
    esconsole(`Getting ${name} buffer from server`, ["debug", "audiolibrary"])

    // Using the public flag to determine "standard library" sounds. Could be improved.
    const url = result.public === 1
        ? STATIC_AUDIO_URL_DOMAIN + "/" + result.path
        : URL_DOMAIN + "/audio/sample?" + new URLSearchParams({ name })

    let data: ArrayBuffer
    try {
        data = await (await fetch(url)).arrayBuffer()
    } catch (err: any) {
        esconsole("Error getting " + name + " from the server", ["error", "audiolibrary"])
        const status = err.status
        if (status <= 0) {
            throw new Error(`NetworkError: Could not retreive sound file ${name} due to network error`)
        } else if (status >= 500 && status < 600) {
            throw new Error(`ServerError: Could not retreive sound file ${name} due to server error`)
        } else {
            throw err
        }
    }

    // Need to do this before decodeAudioData() call, as that 'detaches' the ArrayBuffer.
    const bytes = new Uint8Array(data)
    // Check for MP3 file signatures.
    const isMP3 = (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff || bytes[1] === 0xfb)

    // STEP 3: decode the audio data.
    esconsole(`Decoding ${name} buffer`, ["debug", "audiolibrary"])
    let buffer: AudioBuffer
    try {
        // Using decodeAudioData's newer promise-based syntax (requires Safari 14.1+)
        // See https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData#browser_compatibility
        buffer = await ctx.decodeAudioData(data)
    } catch (err) {
        esconsole("Error decoding audio: " + name, ["error", "audiolibrary"])
        throw err
    }
    esconsole(name + " buffer decoded", ["debug", "audiolibrary"])

    if (isMP3) {
        // MP3-specific offset fix
        const fixed = new Float32Array(buffer.length)
        // Offset chosen based on https://lame.sourceforge.io/tech-FAQ.txt
        buffer.copyFromChannel(fixed, 0, 1057)
        buffer.copyToChannel(fixed, 0)
    }

    // STEP 4: Return the sound metadata and decoded audio buffer.
    esconsole("Returning sound", ["debug", "audiolibrary"])
    return { ...result, buffer }
}

export function clearCache() {
    esconsole("Clearing the cache", ["debug", "audiolibrary"])
    cache.standardSounds = null
    // Clear only remote sounds — local sounds are never evicted because their
    // AudioBuffer is already in memory and re-decoding from SSD on every Run
    // is the source of the buffering delay. Keeping them in cache.promises means
    // getSound() returns the resolved promise instantly, with zero async work.
    for (const key of Object.keys(cache.promises)) {
        if (!isLocalSound(key)) {
            delete cache.promises[key]
        }
    }
}

export function getStandardSounds() {
    // Cache hit. A request for this data is already in-progress/complete.
    const promiseFromCache = cache.standardSounds
    if (promiseFromCache) return promiseFromCache

    // Cache miss. Store promise immediately to prevent new duplicate requests.
    const promise = _getStandardSounds()
    cache.standardSounds = promise

    return promise.catch(error => {
        // Request failed. Remove from cache so future requests can try again.
        cache.standardSounds = null
        throw error
    })
}

async function _getStandardSounds() {
    esconsole("Fetching standard sound metadata", ["debug", "audiolibrary"])
    try {
        const url = STATIC_AUDIO_URL_DOMAIN + "/audio-standard.json"
        const sounds: SoundEntity[] = await (await fetch(url)).json()
        const folders = [...new Set(sounds.map(entity => entity.folder))]
        esconsole(`Fetched ${Object.keys(sounds).length} sounds in ${folders.length} folders`, ["debug", "audiolibrary"])
        return { sounds, folders }
    } catch (err: any) {
        esconsole("HTTP status: " + err.status, ["error", "audiolibrary"])
        throw err
    }
}

export async function getMetadata(name: string) {
    esconsole("Verifying the presence of audio clip for " + name, ["debug", "audiolibrary"])
    const url = URL_DOMAIN + "/audio/metadata?" + new URLSearchParams({ name })
    const response = await fetch(url)
    const text = await response.text()
    if (!text) {
        // Server returns 200 OK + empty string for invalid keys, which breaks JSON parsing.
        // TODO: Server should return a more reasonable response. (Either an HTTP error code or a valid JSON object such as `null`.)
        return null
    }
    const data: SoundEntity = JSON.parse(text)
    return "name" in data ? data : null
}
