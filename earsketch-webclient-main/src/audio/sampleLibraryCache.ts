// Singleton cache for the sample_library.json metadata.
//
// Loads once over the lifetime of the page, builds an O(1) Map keyed by
// constant_name (so per-row look-ups in the sound browser and the DAW are
// instant instead of O(N) on a 13 000-row array), and notifies subscribers
// when the data becomes available.
//
// This module deliberately has no React imports so it can be used from
// pure-JS code paths (e.g. the audiolibrary loader) as well as from React
// components via the small `useSampleLibrary()` hook exported at the bottom.

import { useEffect, useState } from "react"

export interface SampleMeta {
    constant_name: string
    filename: string
    relative_path: string
    folder: string
    genre: string
    role: string
    instrument: string
    bpm: number | null
    key: string | null
}

export interface SampleLibrary {
    samples: SampleMeta[]
    structure?: Record<string, Record<string, Record<string, string[]>>>
    total?: number
    missing?: boolean
}

const FILE_SERVER = "http://localhost:9876"

type Status = "idle" | "loading" | "ready" | "missing" | "error"

interface State {
    status: Status
    library: SampleLibrary | null
    byName: Map<string, SampleMeta>
}

const state: State = {
    status: "idle",
    library: null,
    byName: new Map(),
}

const listeners = new Set<() => void>()
function notify() { listeners.forEach(fn => fn()) }

let loadPromise: Promise<void> | null = null

// Kick off a fetch only once. Subsequent callers join the same promise.
export function loadSampleLibrary(): Promise<void> {
    if (loadPromise) return loadPromise
    state.status = "loading"
    notify()
    loadPromise = fetch(`${FILE_SERVER}/library`)
        .then(r => r.json())
        .then((data: SampleLibrary) => {
            if (!data || data.missing || !Array.isArray(data.samples)) {
                state.status = "missing"
                state.library = null
                state.byName = new Map()
                notify()
                return
            }
            // Build O(1) lookup map once
            const map = new Map<string, SampleMeta>()
            for (const s of data.samples) map.set(s.constant_name, s)
            state.library = data
            state.byName = map
            state.status = "ready"
            notify()
        })
        .catch(() => {
            state.status = "error"
            state.library = null
            state.byName = new Map()
            notify()
        })
    return loadPromise
}

// Synchronous accessors — safe to call from anywhere (returns undefined if
// the library hasn't loaded yet).
export function getSampleMeta(constantName: string): SampleMeta | undefined {
    return state.byName.get(constantName)
}

export function getSampleLibraryState(): { status: Status, library: SampleLibrary | null, byName: Map<string, SampleMeta> } {
    return state
}

// Force a reload — useful after the user re-runs scan_samples.py without
// refreshing the page. Not wired into the UI today, but harmless to expose.
export function reloadSampleLibrary(): Promise<void> {
    loadPromise = null
    state.status = "idle"
    state.byName = new Map()
    state.library = null
    notify()
    return loadSampleLibrary()
}

// React hook: returns the current cache state and triggers a load on first use.
export function useSampleLibrary() {
    const [, force] = useState(0)
    useEffect(() => {
        const fn = () => force(n => n + 1)
        listeners.add(fn)
        if (state.status === "idle") void loadSampleLibrary()
        return () => { listeners.delete(fn) }
    }, [])
    return state
}

// Kick off the load eagerly when this module is first imported so that the
// DAW (and any other consumer) has metadata available before a user even
// opens the LOCAL FILES panel. Safe: if the file-server isn't running the
// fetch just fails silently and we fall back to the basic tooltip.
if (typeof window !== "undefined") {
    void loadSampleLibrary()
}
