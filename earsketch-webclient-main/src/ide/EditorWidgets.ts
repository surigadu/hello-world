import { WidgetType, EditorView, Decoration, ViewUpdate, ViewPlugin, DecorationSet } from "@codemirror/view"
import { syntaxTree } from "@codemirror/language"
import { Range, StateEffect, StateEffectType } from "@codemirror/state"
import * as soundsThunks from "../browser/soundsThunks"
import store from "../reducers"
import { ENGLISH_LOCALE, Locale } from "../locales/AvailableLocales"
import i18n from "i18next"
import { Preview } from "../browser/soundsState"
import { getSampleMeta } from "../audio/sampleLibraryCache"
import { getLocalSound, getDecodedBuffer } from "../audio/localSounds"
import { getSound as audioLibGetSound } from "../app/audiolibrary"
import { drawMiniWaveform } from "../audio/waveformMini"
import _ from "lodash"

// ─── Shared hover-card singleton ─────────────────────────────────────────────
// One floating panel is created lazily on first hover and reused for every
// preview widget. This avoids leaking DOM nodes when the user scrolls the
// editor (CodeMirror re-creates widgets aggressively).

interface HoverCardState {
    el: HTMLDivElement
    canvas: HTMLCanvasElement
    nameEl: HTMLDivElement
    metaEl: HTMLDivElement
    hideTimer: number | null
    currentName: string | null
    waveformAbort: { cancelled: boolean } | null
}

let hoverCard: HoverCardState | null = null

function ensureHoverCard(): HoverCardState {
    if (hoverCard) return hoverCard
    const el = document.createElement("div")
    el.className = "es-preview-hovercard"
    el.style.cssText = [
        "position:fixed", "z-index:9999", "pointer-events:auto",
        "min-width:240px", "max-width:320px", "padding:8px 10px",
        "border-radius:8px", "font-family:inherit", "font-size:12px",
        "background:rgba(20,18,12,0.96)", "color:#fde68a",
        "box-shadow:0 8px 24px rgba(0,0,0,0.45), 0 0 0 1px rgba(255,255,255,0.08)",
        "backdrop-filter:blur(4px)", "opacity:0", "transform:translateY(-4px)",
        "transition:opacity 120ms ease, transform 120ms ease", "display:none",
    ].join(";")

    const nameEl = document.createElement("div")
    nameEl.style.cssText = "font-weight:600;color:#fef3c7;font-size:13px;margin-bottom:4px;word-break:break-all"
    el.appendChild(nameEl)

    const canvas = document.createElement("canvas")
    canvas.style.cssText = "display:block;width:100%;height:38px;background:rgba(255,255,255,0.04);border-radius:4px;margin:6px 0"
    canvas.width = 280
    canvas.height = 38
    el.appendChild(canvas)

    const metaEl = document.createElement("div")
    metaEl.style.cssText = "display:grid;grid-template-columns:auto 1fr;gap:2px 8px;color:#fcd34d"
    el.appendChild(metaEl)

    const hint = document.createElement("div")
    hint.style.cssText = "margin-top:6px;font-size:10px;color:#a8a29e;font-style:italic"
    hint.textContent = "▶ click to preview · hover lingers"
    el.appendChild(hint)

    document.body.appendChild(el)
    hoverCard = {
        el, canvas, nameEl, metaEl, hideTimer: null, currentName: null, waveformAbort: null,
    }
    // Keep card alive while the cursor is over it
    el.addEventListener("mouseenter", () => {
        if (hoverCard?.hideTimer) { clearTimeout(hoverCard.hideTimer); hoverCard.hideTimer = null }
    })
    el.addEventListener("mouseleave", () => scheduleHideHoverCard(150))
    return hoverCard
}

function scheduleHideHoverCard(delay = 150) {
    const hc = hoverCard
    if (!hc) return
    if (hc.hideTimer) clearTimeout(hc.hideTimer)
    hc.hideTimer = window.setTimeout(() => {
        hc.el.style.opacity = "0"
        hc.el.style.transform = "translateY(-4px)"
        // Detach after fade so it doesn't block clicks
        window.setTimeout(() => { if (hc.el.style.opacity === "0") hc.el.style.display = "none" }, 150)
        hc.hideTimer = null
        hc.currentName = null
        if (hc.waveformAbort) hc.waveformAbort.cancelled = true
        hc.waveformAbort = null
    }, delay)
}

function row(label: string, value: string): [HTMLDivElement, HTMLDivElement] {
    const k = document.createElement("div")
    k.style.cssText = "color:#a8a29e"
    k.textContent = label
    const v = document.createElement("div")
    v.style.cssText = "color:#fde68a;word-break:break-word"
    v.textContent = value
    return [k, v]
}

function showHoverCardFor(name: string, anchor: HTMLElement) {
    const hc = ensureHoverCard()
    if (hc.hideTimer) { clearTimeout(hc.hideTimer); hc.hideTimer = null }

    const meta = getSampleMeta(name)
    const local = getLocalSound(name)
    const bpm = local?.entity.tempo ?? meta?.bpm

    hc.nameEl.textContent = name
    hc.metaEl.innerHTML = ""
    const add = (k: string, v: string | null | undefined) => {
        if (!v) return
        const [a, b] = row(k, v)
        hc.metaEl.appendChild(a); hc.metaEl.appendChild(b)
    }
    add("BPM", bpm ? String(Math.round(bpm)) : null)
    add("Key", meta?.key || null)
    add("Instrument", (meta?.instrument && meta.instrument !== "Unknown") ? meta.instrument : null)
    add("Genre", meta?.genre || null)
    add("Role", (meta?.role && meta.role !== "Unknown") ? meta.role : null)
    add("Source", local ? "local file" : "library")
    add("File", local ? (local.entity as any).file_key : null)

    // Position relative to the anchor (the play button wrapper)
    const r = anchor.getBoundingClientRect()
    const vpW = window.innerWidth
    const vpH = window.innerHeight
    hc.el.style.display = "block"
    // Compute size after display
    const cardW = hc.el.offsetWidth
    const cardH = hc.el.offsetHeight
    let left = r.left
    if (left + cardW + 8 > vpW) left = Math.max(8, vpW - cardW - 8)
    let top = r.bottom + 6
    if (top + cardH + 8 > vpH) top = Math.max(8, r.top - cardH - 6)
    hc.el.style.left = left + "px"
    hc.el.style.top = top + "px"
    requestAnimationFrame(() => {
        hc.el.style.opacity = "1"
        hc.el.style.transform = "translateY(0)"
    })

    // Try to render the mini-waveform asynchronously. Prefer the local-sound
    // pre-decoded buffer (instant); otherwise kick off audiolibrary.getSound.
    if (hc.waveformAbort) hc.waveformAbort.cancelled = true
    const abort = { cancelled: false }
    hc.waveformAbort = abort
    hc.currentName = name

    // Clear canvas while we load
    const ctx = hc.canvas.getContext("2d")
    if (ctx) ctx.clearRect(0, 0, hc.canvas.width, hc.canvas.height)

    const paint = (buf: AudioBuffer) => {
        if (abort.cancelled || hc.currentName !== name) return
        drawMiniWaveform(hc.canvas, buf)
    }

    if (local?.buffer) {
        paint(local.buffer)
    } else if (local) {
        getDecodedBuffer(name).then(paint).catch(() => {})
    } else {
        audioLibGetSound(name).then(s => paint(s.buffer)).catch(() => {})
    }
}

function hoverEnter(name: string, anchor: HTMLElement) {
    showHoverCardFor(name, anchor)
}

function hoverLeave() {
    scheduleHideHoverCard(120)
}

type PreviewState = { preview: Preview | null, playing: boolean }

export const setPreview: StateEffectType<PreviewState> = StateEffect.define()
export const setSoundNames: StateEffectType<string[]> = StateEffect.define()
export const setAppLocale: StateEffectType<Locale> = StateEffect.define()

class PreviewWidget extends WidgetType {
    constructor(readonly preview: Preview, readonly state: "playing" | "loading" | "stopped") {
        super()
    }

    override eq(other: PreviewWidget) {
        return _.isEqual(this.preview, other.preview) && this.state === other.state
    }

    override toDOM() {
        const wrap = document.createElement("span")
        wrap.className = "cm-preview-sound mr-1.5"
        wrap.setAttribute("aria-hidden", "true")
        const previewButton = wrap.appendChild(document.createElement("button"))
        previewButton.setAttribute("tabindex", "-1")
        previewButton.innerHTML = {
            playing: '<i class="icon icon-stop2" />',
            loading: '<i class="animate-spin es-spinner" />',
            stopped: '<i class="icon icon-play4" />',
        }[this.state]

        if (this.preview.kind === "sound") {
            const name = this.preview.name
            // Rich hover card (BPM, Key, Instrument, mini-waveform) — replaces
            // the native browser tooltip. Card stays open while the cursor is
            // over either the button or the card itself, so users can copy
            // info text from it.
            previewButton.setAttribute("aria-label", `Preview ${name}`)
            wrap.addEventListener("mouseenter", () => hoverEnter(name, wrap))
            wrap.addEventListener("mouseleave", hoverLeave)
            // Hide on click so the card doesn't obscure the editor after press
            previewButton.addEventListener("click", () => scheduleHideHoverCard(0))
        } else {
            previewButton.title = this.state === "playing" ? "Click to stop" : "Click to preview beat"
        }
        previewButton.onclick = () => {
            store.dispatch(soundsThunks.togglePreview(this.preview))
        }
        return wrap
    }

    override ignoreEvent(event: Event) {
        // tell CodeMirror to ignore clicks so our widget can always handle them
        return event.type === "mousedown"
    }
}

class BeatCharacterCountWidget extends WidgetType {
    constructor(readonly beat: string, readonly locale: Locale) {
        super()
    }

    override eq(other: BeatCharacterCountWidget) {
        return this.beat === other.beat && this.locale.localeCode === other.locale.localeCode
    }

    override toDOM() {
        const wrap = document.createElement("span")
        wrap.setAttribute("aria-hidden", "true")
        const characterCount = this.beat.length
        const characterCountBadge = wrap.appendChild(document.createElement("span"))
        characterCountBadge.className = "align-middle bg-blue-200 text-blue-900 rounded-md px-1 ml-1.5"
        characterCountBadge.setAttribute("style", "font-size: 0.9em")
        characterCountBadge.innerText = i18n.t("editor.stepCount", { count: characterCount, lng: this.locale.localeCode })
        return wrap
    }
}

function previews(view: EditorView, soundNames: string[], { preview, playing }: PreviewState, locale: Locale) {
    const widgets: Range<Decoration>[] = []
    const beatStringRegex = /^[0-9A-Fa-f\-+]+$/
    for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({
            from,
            to,
            enter: (node) => {
                if (node.name === "VariableName") {
                    const name = view.state.doc.sliceString(node.from, node.to)
                    if (soundNames.includes(name)) {
                        const state = preview?.kind === "sound" && preview.name === name
                            ? playing ? "playing" : "loading"
                            : "stopped"
                        const deco = Decoration.widget({
                            widget: new PreviewWidget({ kind: "sound", name }, state),
                            side: 1,
                        })
                        widgets.push(deco.range(node.from))
                    }
                } else if (node.name === "String") {
                    const quotedBeatString = view.state.doc.sliceString(node.from, node.to)
                    const beat = quotedBeatString.slice(1, quotedBeatString.length - 1)
                    if (beatStringRegex.test(beat)) {
                        const state = preview?.kind === "beat" && preview.beat === beat
                            ? playing ? "playing" : "loading"
                            : "stopped"
                        const deco = Decoration.widget({
                            widget: new PreviewWidget({ kind: "beat", beat }, state),
                            side: 1,
                        })
                        const charCount = Decoration.widget({
                            widget: new BeatCharacterCountWidget(beat, locale),
                            side: 1,
                        })
                        widgets.push(deco.range(node.from))
                        widgets.push(charCount.range(node.to))
                    }
                }
            },
        })
    }
    return Decoration.set(widgets)
}

let soundNames: string[] = []
let currentPreview: PreviewState = { preview: null, playing: false }
let appLocale: Locale = ENGLISH_LOCALE

export const previewPlugin = ViewPlugin.fromClass(class {
    decorations: DecorationSet

    constructor(view: EditorView) {
        this.decorations = previews(view, soundNames, currentPreview, appLocale)
    }

    update(update: ViewUpdate) {
        let updated = update.docChanged || update.viewportChanged
        for (const t of update.transactions) {
            for (const effect of t.effects) {
                if (effect.is(setPreview)) {
                    currentPreview = effect.value
                    updated = true
                } else if (effect.is(setSoundNames)) {
                    soundNames = effect.value
                    updated = true
                } else if (effect.is(setAppLocale)) {
                    appLocale = effect.value
                    updated = true
                }
            }
        }
        if (updated) {
            this.decorations = previews(update.view, soundNames, currentPreview, appLocale)
        }
    }
}, {
    decorations: v => v.decorations,
})
