// Singleton store for the currently-selected DAW clip — the LOCAL FILES
// "Match selected clip" filter listens to this so it can highlight sounds
// compatible (same key, ±N BPM) with whatever the user just clicked in the
// timeline.
//
// Kept as a plain module (no Redux) to stay surgical: the DAW is the only
// writer, the sound browser is the only reader.

import { useEffect, useState } from "react"

export interface SelectedClipInfo {
    filekey: string
    bpm: number | null
    key: string | null
    sourceLine: number | null
    measure: number | null
    lengthMeasures: number | null
}

let selected: SelectedClipInfo | null = null
const listeners = new Set<() => void>()
function notify() { listeners.forEach(fn => { try { fn() } catch { /* ignore */ } }) }

export function setSelectedClip(info: SelectedClipInfo | null) {
    // Toggle off when the same clip is clicked twice
    if (info && selected && info.filekey === selected.filekey && info.sourceLine === selected.sourceLine && info.measure === selected.measure) {
        selected = null
    } else {
        selected = info
    }
    notify()
}

export function getSelectedClip(): SelectedClipInfo | null {
    return selected
}

// React hook — re-renders the caller whenever selection changes.
export function useSelectedClip(): SelectedClipInfo | null {
    const [, force] = useState(0)
    useEffect(() => {
        const fn = () => force(n => n + 1)
        listeners.add(fn)
        return () => { listeners.delete(fn) }
    }, [])
    return selected
}
