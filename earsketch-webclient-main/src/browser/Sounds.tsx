import React, { useRef, useEffect, ChangeEvent, useState, createRef, useLayoutEffect, useMemo } from "react"
import { useAppDispatch as useDispatch, useAppSelector as useSelector } from "../hooks"
import { useTranslation } from "react-i18next"

import { ListOnScrollProps, VariableSizeList as List } from "react-window"
import AutoSizer from "react-virtualized-auto-sizer"
import classNames from "classnames"

import { addUIClick } from "../cai/dialogue/student"
import * as sounds from "./soundsState"
import * as soundsThunks from "./soundsThunks"
import * as appState from "../app/appState"
import { reloadRecommendations } from "../app/reloadRecommender"
import * as editor from "../ide/Editor"
import * as user from "../user/userState"
import * as tabs from "../ide/tabState"
import type { RootState } from "../reducers"
import type { SoundEntity } from "common"
import { BrowserTabType } from "./BrowserTab"

import { SearchBar } from "./Utils"
import { CheckboxButton } from "../Utils"
import { registerLocalSound, registerFileServerSound, removeLocalSound, getAllLocalSounds, toConstantName, FILE_SERVER, setLocalSoundTempo, getLocalSound, getDecodedBuffer } from "../audio/localSounds"
import { cache as audioLibraryCache } from "../app/audiolibrary"
import { useSampleLibrary } from "../audio/sampleLibraryCache"
import { useSelectedClip, setSelectedClip, type SelectedClipInfo } from "../daw/clipSelection"
import { drawMiniWaveform } from "../audio/waveformMini"
import { replaceFilekeyOnLine } from "../ide/Editor"

// TODO: Consider passing these down as React props or dispatching via Redux.
export const callbacks = {
    rename: (_: SoundEntity) => {},
    delete: (_: SoundEntity) => {},
    upload: () => {},
}

const SoundSearchBar = () => {
    const dispatch = useDispatch()
    const searchText = useSelector(sounds.selectSearchText)
    const dispatchSearch = (event: ChangeEvent<HTMLInputElement>) => dispatch(sounds.setSearchText(event.target.value))
    const dispatchReset = () => dispatch(sounds.setSearchText(""))
    const props = { id: "soundSearchBar", searchText, dispatchSearch, dispatchReset }

    return <SearchBar {...props} />
}

const FilterButton = ({ category, value, label = value, fullWidth = false }: { category: keyof sounds.Filters, value: string, label?: string, fullWidth?: boolean }) => {
    const selected = useSelector((state: RootState) => state.sounds.filters[category].includes(value))
    const dispatch = useDispatch()

    return <CheckboxButton
        label={label}
        onClick={() => {
            if (selected) dispatch(sounds.removeFilterItem({ category, value }))
            else dispatch(sounds.addFilterItem({ category, value }))
            addUIClick("filter: " + label + (selected ? " off" : " on"))
        }}
        selected={selected}
        selectedColor="green"
        fullWidth={fullWidth}
    />
}

interface ButtonFilterProps {
    title: string
    category: keyof sounds.Filters
    ariaTabPanel: string
    ariaListBox: string
    items: string[]
    position: "center" | "left" | "right"
    justification: "flex" | "keySignatureGrid"
    showMajMinPageOne?: boolean
    setShowMajMinPageOne?: Function
}

const ButtonFilterList = ({ category, ariaTabPanel, ariaListBox, items, justification, showMajMinPageOne = true, setShowMajMinPageOne = () => {} }: ButtonFilterProps) => {
    const classes = classNames({
        "flex flex-row flex-wrap": justification === "flex",
        "grid grid-cols-4 gap-2": justification === "keySignatureGrid",
    })

    return (
        <div role="tabpanel" aria-label={ariaTabPanel} className="relative px-1.5">
            {justification === "keySignatureGrid" &&
            <MajMinRadioButtons
                chooseMaj={() => setShowMajMinPageOne(true)}
                chooseMin={() => setShowMajMinPageOne(false)}
                showMajMinPageOne={showMajMinPageOne}
            />}
            <div role="listbox" aria-label={ariaListBox} className={classes}>
                {justification === "keySignatureGrid" &&
                <KeySignatureFilterList items={items} category={category} showMajMinPageOne={showMajMinPageOne} />}
                {justification === "flex" &&
                <FlexButtonFilterList items={items} category={category} />}
            </div>
        </div>
    )
}

const FlexButtonFilterList = ({ items, category }: { items: string[], category: keyof sounds.Filters }) => {
    return <>
        {items.map((item, index) =>
            <div key={index}>
                <FilterButton
                    value={item}
                    category={category}
                />
            </div>
        )}
    </>
}

interface KeySignatureFilterListProps {
    items: string[],
    category: keyof sounds.Filters,
    showMajMinPageOne: boolean
}

const KeySignatureFilterList = ({ items, category, showMajMinPageOne }: KeySignatureFilterListProps) => {
    const keySignatureSequence = [
        "C major", "G major", "D major", "A major", "E major", "B major",
        "F#/Gb major", "C#/Db major", "G#/Ab major", "D#/Eb major", "A#/Bb major", "F major",
        "A minor", "E minor", "B minor", "F#/Gb minor", "C#/Db minor", "G#/Ab minor",
        "D#/Eb minor", "A#/Bb minor", "F minor", "C minor", "G minor", "D minor",
    ]
    const visibleKeySignatures = keySignatureSequence.slice(showMajMinPageOne ? 0 : 12, showMajMinPageOne ? 12 : 24)
    return <>
        {visibleKeySignatures.map((item, index) => <div key={index}>
            {items.includes(item)
                ? <FilterButton
                    value={item}
                    label={item.replace(" major", "").replace(" minor", "")}
                    category={category}
                    fullWidth={true}
                />
                : <div className="h-8" >{" "}</div>}
        </div>)}
    </>
}

interface MajMinRadioButtonsProps {
    chooseMaj: () => void,
    chooseMin: () => void,
    showMajMinPageOne: boolean,
}

const MajMinRadioButtons = ({ chooseMaj, chooseMin, showMajMinPageOne }: MajMinRadioButtonsProps) => {
    const majorButtonClass = classNames({
        "py-1.5 px-2 text-xs border-y border-l rounded-l": true,
        "bg-slate-200 dark:bg-slate-600 border-slate-400 border-r": showMajMinPageOne,
        "border-slate-200": !showMajMinPageOne,
    })
    const minorButtonClass = classNames({
        "py-1.5 px-2 text-xs border-y border-r rounded-r": true,
        "border-slate-200": showMajMinPageOne,
        "bg-slate-200 dark:bg-slate-600 border-slate-400 border-l": !showMajMinPageOne,
    })
    return <div className="flex items-center justify-center mb-1">
        <div className="inline-flex" role="tablist">
            <button role="tab" className={majorButtonClass} onClick={chooseMaj}>Major</button>
            <button role="tab" className={minorButtonClass} onClick={chooseMin}>Minor</button>
        </div>
    </div>
}

const SoundFilterTab = ({ soundFilterKey, numItemsSelected, setCurrentFilterTab, currentFilterTab }: { soundFilterKey: keyof sounds.Filters, numItemsSelected: number, setCurrentFilterTab: (current: keyof sounds.Filters) => void, currentFilterTab: keyof sounds.Filters }) => {
    const { t } = useTranslation()
    const tabClass = classNames({
        "text-xs uppercase rounded p-1 min-w-1/5 max-w-1/4 text-black bg-gray-200 aria-selected:bg-amber": true,
    })
    const spanClass = "absolute -top-[0.6rem] right-[-8px] inline-flex items-center justify-center px-1 py-0.5 z-10 text-xs font-bold leading-none text-white bg-blue shadow rounded-full"

    return (
        <div className="flex flex-row flex-wrap">
            <div className="relative inline-block">
                {numItemsSelected > 0 ? <div className={spanClass}>{numItemsSelected}</div> : null}
                <button role="tab"
                    aria-selected={currentFilterTab === soundFilterKey}
                    className={tabClass}
                    onClick={() => setCurrentFilterTab(soundFilterKey)}>
                    {t(`soundBrowser.filterDropdown.${soundFilterKey}`)}
                </button>
            </div>
        </div>
    )
}

const Filters = ({ currentFilterTab, setCurrentFilterTab }: { currentFilterTab: keyof sounds.Filters, setCurrentFilterTab: React.Dispatch<React.SetStateAction<keyof sounds.Filters>> }) => {
    const { t } = useTranslation()
    const [showMajMinPageOne, setShowMajMinPageOne] = useState(true)
    const artists = useSelector(sounds.selectFilteredArtists)
    const genres = useSelector(sounds.selectFilteredGenres)
    const instruments = useSelector(sounds.selectFilteredInstruments)
    const keys = useSelector(sounds.selectFilteredKeys)
    const numItemsSelected = useSelector(sounds.selectNumItemsSelected)

    return (
        <div>
            <div role="tablist" className="flex flex-row grow justify-between px-1.5 mb-0.5 mt-2.5 mr-2">
                {Object.entries(numItemsSelected).map(([name, num]: [string, number]) => {
                    return <SoundFilterTab
                        key={name}
                        soundFilterKey={name as keyof sounds.Filters}
                        numItemsSelected={num}
                        setCurrentFilterTab={setCurrentFilterTab}
                        currentFilterTab={currentFilterTab} />
                })}
            </div>

            {/* TODO: add an SR-only message about clicking on the buttons to filter the sounds (similar to soundtrap) */}
            {currentFilterTab === "artists" && <ButtonFilterList
                title={t("soundBrowser.filterDropdown.artists")}
                category="artists"
                ariaTabPanel={t("soundBrowser.clip.tooltip.artist")}
                ariaListBox={t("ariaDescriptors:sounds.artistFilter")}
                items={artists}
                position="center"
                justification="flex"
            />}
            {currentFilterTab === "genres" && <ButtonFilterList
                title={t("soundBrowser.filterDropdown.genres")}
                category="genres"
                ariaTabPanel={t("soundBrowser.clip.tooltip.genre")}
                ariaListBox={t("ariaDescriptors:sounds.genreFilter")}
                items={genres}
                position="center"
                justification="flex"
            />}
            {currentFilterTab === "instruments" && <ButtonFilterList
                title={t("soundBrowser.filterDropdown.instruments")}
                category="instruments"
                ariaTabPanel={t("soundBrowser.clip.tooltip.instrument")}
                ariaListBox={t("ariaDescriptors:sounds.instrumentFilter")}
                items={instruments}
                position="center"
                justification="flex"
            />}
            {currentFilterTab === "keys" && <ButtonFilterList
                title={t("soundBrowser.filterDropdown.keys")}
                category="keys"
                ariaTabPanel={t("soundBrowser.clip.tooltip.key")}
                ariaListBox={t("ariaDescriptors:sounds.keyFilter")}
                items={keys}
                position="center"
                justification="keySignatureGrid"
                showMajMinPageOne={showMajMinPageOne}
                setShowMajMinPageOne={setShowMajMinPageOne}
            />}
        </div>
    )
}

const NumberOfSounds = () => {
    const { t } = useTranslation()
    const numFiltered = useSelector(sounds.selectFilteredRegularNames).length

    return <div className="flex items-center text-xs">
        {t("numSounds", { count: numFiltered })}
    </div>
}

const ShowOnlyFavorites = () => {
    const dispatch = useDispatch()
    const { t } = useTranslation()
    const filterByFavorites = useSelector(sounds.selectFilterByFavorites)
    const loggedIn = useSelector(user.selectLoggedIn)

    return (
        <label className="flex items-center" style={{ opacity: loggedIn ? "1" : "0" }}>
            <input
                type="checkbox"
                className="mr-1.5"
                onChange={() => { dispatch(sounds.setFilterByFavorites(!filterByFavorites)) }}
                disabled={!loggedIn}
                title={t("soundBrowser.button.showOnlyStarsDescriptive")}
                aria-label={t("soundBrowser.button.showOnlyStarsDescriptive")}
                role="checkbox"
                checked={filterByFavorites}
            />
            <span className="text-sm">
                {t("soundBrowser.button.showOnlyStars")}
                <i className="icon icon-star-full2 text-orange-600 ml-1" />
            </span>
        </label>
    )
}

const AddSound = () => {
    const { t } = useTranslation()
    const loggedIn = useSelector(user.selectLoggedIn)
    const tooltip = `${loggedIn ? t("soundBrowser.button.addSound") : "Log in to add sounds"}`

    return (
        <button
            className={`flex items-center rounded-full px-2 ${loggedIn ? "bg-black text-white cursor-pointer" : "text-gray-200 border-gray-200"}`}
            onClick={callbacks.upload}
            disabled={!loggedIn}
            title={tooltip}
        >
            <i className="icon icon-plus2 text-xs mr-1" />
            <div className="text-sm">
                {t("soundBrowser.button.addSound")}
            </div>
        </button>
    )
}

const Clip = ({ clip, bgcolor }: { clip: SoundEntity, bgcolor: string }) => {
    const dispatch = useDispatch()
    const preview = useSelector(sounds.selectPreview)
    const previewNodes = useSelector(sounds.selectPreviewNodes)
    const name = clip.name
    const theme = useSelector(appState.selectColorTheme)
    const { t } = useTranslation()

    let tooltip = `${t("soundBrowser.clip.tooltip.file")}: ${name}
    ${t("soundBrowser.clip.tooltip.folder")}: ${clip.folder}
    ${t("soundBrowser.clip.tooltip.artist")}: ${clip.artist}
    ${t("soundBrowser.clip.tooltip.genre")}: ${clip.genre}
    ${t("soundBrowser.clip.tooltip.instrument")}: ${clip.instrument}
    ${t("soundBrowser.clip.tooltip.originalTempo")}: ${clip.tempo}
    ${t("soundBrowser.clip.tooltip.year")}: ${clip.year}`.replace(/\n\s+/g, "\n")

    if (clip.keySignature) {
        tooltip = tooltip.concat("\n", t("soundBrowser.clip.tooltip.key"), ": ", clip.keySignature)
    }

    const loggedIn = useSelector(user.selectLoggedIn)
    const isFavorite = loggedIn && useSelector(sounds.selectFavorites).includes(name)
    const userName = useSelector(user.selectUserName) as string
    const isUserOwned = loggedIn && clip.folder === userName.toUpperCase()
    const tabsOpen = !!useSelector(tabs.selectOpenTabs).length

    return (
        <div className="flex flex-row justify-start">
            <div className="h-auto border-l-8 border-blue-300" />
            <div className={`flex grow truncate justify-between py-0.5 ${bgcolor} border ${theme === "light" ? "border-gray-300" : "border-gray-700"}`}>
                <div className="flex items-center min-w-0" title={tooltip}>
                    <span className="text-sm truncate pl-2">{name}</span>
                </div>
                <div className="pl-2 pr-4">
                    <button
                        className="text-xs pr-1.5"
                        onClick={() => { dispatch(soundsThunks.togglePreview({ name, kind: "sound" })); addUIClick("sound preview - " + name + (previewNodes ? " stop" : " play")) }}
                        title={t("soundBrowser.clip.tooltip.previewSound")}
                        aria-label={t("ariaDescriptors:sounds.preview", { name })}
                    >
                        {preview?.kind === "sound" && preview.name === name
                            ? (previewNodes ? <i className="icon icon-stop2" /> : <i className="animate-spin es-spinner" />)
                            : <i className="icon icon-play4" />}
                    </button>
                    {loggedIn &&
                        (
                            <button
                                className="text-xs px-1.5"
                                onClick={() => dispatch(soundsThunks.markFavorite({ name, isFavorite }))}
                                title={t("soundBrowser.clip.tooltip.markFavorite")}
                            >
                                {isFavorite
                                    ? <i className="icon icon-star-full2 text-orange-600" />
                                    : <i className="icon icon-star-empty3 text-orange-600" />}
                            </button>
                        )}
                    {tabsOpen &&
                        (
                            <button
                                className="text-xs px-1.5 text-sky-700 dark:text-blue-400"
                                onClick={() => { editor.pasteCode(name); addUIClick("sound copy - " + name) }}
                                title={t("soundBrowser.clip.tooltip.paste")}
                                aria-label={t("ariaDescriptors:sounds.paste", { name })}
                            >
                                <i className="icon icon-paste2" />
                            </button>
                        )}
                    {(loggedIn && isUserOwned) &&
                        (
                            <>
                                <button
                                    className="text-xs px-1.5 text-sky-700 dark:text-blue-400"
                                    onClick={() => callbacks.rename(clip)}
                                    title="Rename sound"
                                >
                                    <i className="icon icon-pencil3" />
                                </button>
                                <button
                                    className="text-xs pl-1.5 text-sky-700 dark:text-blue-400"
                                    onClick={() => callbacks.delete(clip)}
                                    title="Delete sound"
                                >
                                    <i className="icon icon-backspace" />
                                </button>
                            </>
                        )}
                </div>
            </div>
        </div>
    )
}

const ClipList = ({ names }: { names: string[] }) => {
    const entities = useSelector(sounds.selectAllEntities)
    const theme = useSelector(appState.selectColorTheme)

    return (
        <div className="flex flex-col">
            {names?.map((v: string) =>
                entities[v] && <Clip
                    key={v} clip={entities[v]}
                    bgcolor={theme === "light" ? "bg-white" : "bg-gray-900"}
                />
            )}
        </div>
    )
}

interface FolderProps {
    folder: string,
    names: string[],
    index: number,
    listRef: React.RefObject<any>
}

const Folder = ({ folder, names }: FolderProps) => {
    return (<>
        <div className="flex flex-row justify-start sticky top-0 bg-inherit">
            <div
                className="flex grow truncate justify-between items-center pl-2 p-0.5 border-b border-r border-gray-500 dark:border-gray-700"
                title={folder}
            >
                <div className="text-sm truncate">{folder}</div>
            </div>
        </div>
        <ClipList names={names} />
    </>)
}

interface SoundSearchAndFiltersProps {
    currentFilterTab: keyof sounds.Filters,
    setCurrentFilterTab: React.Dispatch<React.SetStateAction<keyof sounds.Filters>>
    setFilterHeight: React.Dispatch<React.SetStateAction<number>>
}

const SoundFilters = ({ currentFilterTab, setCurrentFilterTab, setFilterHeight }: SoundSearchAndFiltersProps) => {
    const { t } = useTranslation()
    const filterRef: React.RefObject<HTMLDivElement> = createRef()
    const dispatch = useDispatch()
    const numItemsSelected = useSelector(sounds.selectNumItemsSelected)
    const showFavoritesSelected = useSelector(sounds.selectFilterByFavorites)
    const searchText = useSelector(sounds.selectSearchText)
    const clearButtonEnabled = Object.values(numItemsSelected).some(x => x > 0) || showFavoritesSelected || searchText
    const clearClassnames = classNames({
        "text-sm flex items-center rounded pl-1 pr-1.5 border": true,
        "text-red-800 border-red-800 bg-red-50": clearButtonEnabled,
        "text-gray-200 border-gray-200": !clearButtonEnabled,
    })

    useLayoutEffect(() => {
        const soundFilterHeight = filterRef.current?.offsetHeight || 0
        setFilterHeight(soundFilterHeight)
    })

    return (
        <div ref={filterRef} className="pb-1">
            <div className="pb-1">
                <Filters
                    currentFilterTab={currentFilterTab}
                    setCurrentFilterTab={setCurrentFilterTab}/>
            </div>
            <div className="flex justify-between px-1.5 py-1 mb-0.5">
                <ShowOnlyFavorites />
                <AddSound />
            </div>
            <div className="flex justify-between items-end px-1.5 py-1 mb-2">
                <button
                    className={clearClassnames}
                    onClick={() => { dispatch(sounds.resetAllFilters()); reloadRecommendations() }}
                    disabled={!clearButtonEnabled}
                    title={t("ariaDescriptors:sounds.clearFilter")}
                    aria-label={t("ariaDescriptors:sounds.clearFilter")}
                >
                    <span className="icon icon-cross3 text-base pr-0.5"></span>{t("soundBrowser.clearFilters")}
                </button>
                <NumberOfSounds />
            </div>
        </div>
    )
}

// ─── Local Sounds Section ────────────────────────────────────────────────────

interface LocalSoundRowProps {
    name: string
    fileName: string
    blobUrl: string
    onRemove: (name: string) => void
    onPaste: (name: string) => void
    onTempoChange: (name: string) => void
    tabsOpen: boolean
    theme: string
    meta?: SampleMeta
    selectedClip?: SelectedClipInfo | null
    matchActive?: boolean
}

const LocalSoundRow = ({ name, fileName, blobUrl, onRemove, onPaste, onTempoChange, tabsOpen, theme, meta, selectedClip, matchActive }: LocalSoundRowProps) => {
    const audioRef = useRef<HTMLAudioElement | null>(null)
    const [playing, setPlaying] = useState(false)
    const [editingBpm, setEditingBpm] = useState(false)
    const [bpmInput, setBpmInput] = useState("")
    const [durationSec, setDurationSec] = useState<number | null>(null)
    const [swapStatus, setSwapStatus] = useState<"idle" | "ok" | "fail">("idle")
    const rowRef = useRef<HTMLDivElement>(null)
    const waveCanvasRef = useRef<HTMLCanvasElement>(null)
    const metaLoadStarted = useRef(false)
    const waveLoadStarted = useRef(false)

    // Read current tempo from registry for display
    const currentTempo = getLocalSound(name)?.entity.tempo

    // Lazy: only fetch audio metadata + waveform when the row scrolls into
    // view. Single IntersectionObserver kicks off both jobs.
    useEffect(() => {
        if (!rowRef.current) return
        const startWork = () => {
            if (!metaLoadStarted.current) {
                metaLoadStarted.current = true
                const a = new Audio()
                a.preload = "metadata"
                a.addEventListener("loadedmetadata", () => {
                    if (!isNaN(a.duration) && isFinite(a.duration)) setDurationSec(a.duration)
                }, { once: true })
                a.src = blobUrl
            }
            if (!waveLoadStarted.current && waveCanvasRef.current) {
                waveLoadStarted.current = true
                getDecodedBuffer(name).then(buf => {
                    // Wait one frame so the canvas has its final CSS width
                    requestAnimationFrame(() => {
                        const c = waveCanvasRef.current
                        if (c && buf) drawMiniWaveform(c, buf, theme === "light" ? "#b45309" : "#fbbf24")
                    })
                }).catch(() => { /* decode error — leave canvas blank */ })
            }
        }
        if (typeof IntersectionObserver === "undefined") {
            startWork()
            return
        }
        const obs = new IntersectionObserver(entries => {
            if (entries.some(e => e.isIntersecting)) {
                startWork()
                obs.disconnect()
            }
        }, { rootMargin: "200px" })
        obs.observe(rowRef.current)
        return () => obs.disconnect()
    }, [blobUrl, name, theme])

    const togglePreview = () => {
        if (!audioRef.current) {
            audioRef.current = new Audio(blobUrl)
            audioRef.current.onended = () => setPlaying(false)
        }
        if (playing) {
            audioRef.current.pause()
            audioRef.current.currentTime = 0
            setPlaying(false)
        } else {
            audioRef.current.src = blobUrl
            audioRef.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
        }
    }

    const startBpmEdit = () => {
        setBpmInput(currentTempo ? String(Math.round(currentTempo)) : "")
        setEditingBpm(true)
    }

    const commitBpmEdit = () => {
        const val = parseInt(bpmInput)
        if (!isNaN(val) && val >= 40 && val <= 300) {
            setLocalSoundTempo(name, val)
            // Also evict from audiolibrary cache so next Run uses new tempo
            import("../app/audiolibrary").then(lib => {
                delete lib.cache.promises[name]
            })
        } else if (bpmInput === "" || bpmInput === "0") {
            // Empty input = clear BPM (treat as one-shot / no timestretch)
            setLocalSoundTempo(name, undefined)
            import("../app/audiolibrary").then(lib => {
                delete lib.cache.promises[name]
            })
        }
        setEditingBpm(false)
        onTempoChange(name)
    }

    useEffect(() => {
        return () => { audioRef.current?.pause() }
    }, [])

    const bpmLabel = currentTempo
        ? `${Math.round(currentTempo)} BPM`
        : "? BPM"

    const bpmColor = currentTempo
        ? "text-green-700 dark:text-green-400"
        : "text-orange-500 dark:text-orange-400"

    // Compute number of measures from duration + tempo (assumes 4/4 time)
    // measures = (seconds × bpm / 60) / 4
    const measures = (durationSec && currentTempo)
        ? Math.round((durationSec * currentTempo / 60) / 4 * 10) / 10
        : null

    // Resolve key — prefer sample_library metadata, else fall back to filename parse
    const keyFromMeta = meta?.key
    const keyFromName = (() => {
        if (keyFromMeta) return null
        const m = fileName.match(/(?:^|[_\-\s])([A-G][#b]?(?:maj|min|m|M)?|[0-9]{1,2}[AB])(?:[_\-\s.]|$)/i)
        return m ? m[1].toUpperCase() : null
    })()
    const keyLabel = keyFromMeta || keyFromName || null

    const tooltipLines = [
        `Local file: ${fileName}`,
        `Use as: ${name}`,
        `BPM: ${currentTempo ?? "not detected"}`,
        `Key: ${keyLabel ?? "—"}`,
        `Measures: ${measures !== null ? measures : (durationSec ? `(set BPM to compute)` : "—")}`,
        durationSec ? `Duration: ${durationSec.toFixed(2)}s` : "",
        meta?.instrument && meta.instrument !== "Unknown" ? `Instrument: ${meta.instrument}` : "",
        meta?.genre ? `Genre: ${meta.genre}` : "",
        meta?.role && meta.role !== "Unknown" ? `Role: ${meta.role}` : "",
    ].filter(Boolean).join("\n")

    return (
        <div ref={rowRef} className="flex flex-col">
            <div className="flex flex-row justify-start">
                <div className="h-auto border-l-8 border-yellow-400" />
                <div className={`flex grow truncate justify-between py-0.5 ${theme === "light" ? "bg-yellow-50 border-gray-300" : "bg-yellow-900/20 border-gray-700"} border`}>
                    <div className="flex items-center min-w-0 gap-1.5 pl-2" title={tooltipLines}>
                        <span className="text-xs font-bold text-yellow-700 dark:text-yellow-400 shrink-0">LOCAL</span>
                        <span className="text-sm truncate">{name}</span>
                        {keyLabel && (
                            <span
                                className={`text-[10px] px-1 rounded shrink-0 ${
                                    theme === "light" ? "bg-purple-100 text-purple-700" : "bg-purple-900/40 text-purple-300"
                                }`}
                                title={`Key: ${keyLabel}`}
                            >{keyLabel}</span>
                        )}
                        {measures !== null && (
                            <span
                                className={`text-[10px] px-1 rounded shrink-0 ${
                                    theme === "light" ? "bg-blue-100 text-blue-700" : "bg-blue-900/40 text-blue-300"
                                }`}
                                title={`${measures} measures @ ${Math.round(currentTempo!)} BPM (4/4)`}
                            >{measures}m</span>
                        )}
                    </div>
                    <div className="pl-2 pr-2 flex items-center gap-1 shrink-0">
                        {/* BPM badge / editor */}
                        {editingBpm ? (
                            <input
                                type="number"
                                min={40}
                                max={300}
                                value={bpmInput}
                                autoFocus
                                className={`w-16 text-xs px-1 rounded border ${theme === "light" ? "bg-white border-gray-300" : "bg-gray-800 border-gray-600 text-white"}`}
                                onChange={e => setBpmInput(e.target.value)}
                                onBlur={commitBpmEdit}
                                onKeyDown={e => {
                                    if (e.key === "Enter") commitBpmEdit()
                                    if (e.key === "Escape") setEditingBpm(false)
                                }}
                                placeholder="BPM"
                            />
                        ) : (
                            <button
                                className={`text-xs px-1 rounded border ${bpmColor} ${theme === "light" ? "border-gray-300 hover:bg-yellow-100" : "border-gray-600 hover:bg-yellow-900/40"}`}
                                onClick={startBpmEdit}
                                title={currentTempo
                                    ? `Detected ${Math.round(currentTempo)} BPM — click to override`
                                    : "BPM not detected — click to set manually for correct grid alignment"}
                            >
                                {bpmLabel}
                            </button>
                        )}
                        {/* Preview */}
                        <button
                            className="text-xs px-1"
                            onClick={togglePreview}
                            title={playing ? `Stop ${name}` : `Preview ${name}`}
                        >
                            {playing ? <i className="icon icon-stop2" /> : <i className="icon icon-play4" />}
                        </button>
                        {/* Paste */}
                        {tabsOpen && (
                            <button
                                className="text-xs px-1 text-sky-700 dark:text-blue-400"
                                onClick={() => onPaste(name)}
                                title={`Paste ${name} into editor`}
                            >
                                <i className="icon icon-paste2" />
                            </button>
                        )}
                        {/* Swap selected clip with this sound */}
                        {matchActive && selectedClip && selectedClip.filekey !== name && selectedClip.sourceLine != null && (
                            <button
                                className={`text-[10px] px-1.5 py-0.5 rounded font-semibold transition-colors shrink-0 ${
                                    swapStatus === "ok"
                                        ? "bg-green-600 text-white"
                                        : swapStatus === "fail"
                                            ? "bg-red-500 text-white"
                                            : theme === "light"
                                                ? "bg-yellow-600 text-white hover:bg-yellow-700"
                                                : "bg-yellow-500 text-gray-900 hover:bg-yellow-400"
                                }`}
                                onClick={() => {
                                    if (!selectedClip || selectedClip.sourceLine == null) return
                                    const ok = replaceFilekeyOnLine(selectedClip.sourceLine, selectedClip.filekey, name)
                                    setSwapStatus(ok ? "ok" : "fail")
                                    if (ok) {
                                        // Move the DAW selection to the new filekey so further swaps keep working
                                        setSelectedClip({
                                            ...selectedClip,
                                            filekey: name,
                                        })
                                    }
                                    window.setTimeout(() => setSwapStatus("idle"), 1500)
                                }}
                                title={`Swap ${selectedClip.filekey} → ${name} on line ${selectedClip.sourceLine}`}
                            >
                                {swapStatus === "ok" ? "✓ swapped" : swapStatus === "fail" ? "not found" : "↔ swap"}
                            </button>
                        )}
                        {/* Remove */}
                        <button
                            className="text-xs px-1 text-red-500 dark:text-red-400"
                            onClick={() => onRemove(name)}
                            title={`Remove ${name}`}
                        >
                            <i className="icon icon-backspace" />
                        </button>
                    </div>
                </div>
            </div>
            {/* Mini-waveform — drawn on first viewport intersection. Stays out
                of the way until the row scrolls in so the panel renders fast. */}
            <div className={`pl-2 pr-2 ${theme === "light" ? "bg-yellow-50" : "bg-yellow-900/10"}`}>
                <canvas
                    ref={waveCanvasRef}
                    className="block w-full"
                    style={{ height: 22, opacity: 0.85 }}
                    aria-hidden="true"
                />
            </div>
        </div>
    )
}

// ─── File Server Tree Browser ─────────────────────────────────────────────────

interface TreeNode {
    type: "file" | "folder"
    name: string
    path: string
    children: TreeNode[] | null  // null = not yet loaded; [] = loaded but empty
}

// Merge freshly fetched children into the tree immutably
function mergeChildren(nodes: TreeNode[], folderPath: string, children: TreeNode[]): TreeNode[] {
    return nodes.map(n => {
        if (n.path === folderPath) return { ...n, children }
        if (n.type === "folder" && n.children) return { ...n, children: mergeChildren(n.children, folderPath, children) }
        return n
    })
}

const FileServerTree = ({ onRegister, registered, tabsOpen, theme }: {
    onRegister: (name: string) => void
    registered: Set<string>
    tabsOpen: boolean
    theme: string
}) => {
    const [tree, setTree] = useState<TreeNode[]>([])
    const [expanded, setExpanded] = useState<Set<string>>(new Set())
    const [loading, setLoading] = useState<Set<string>>(new Set())
    const [serverAvailable, setServerAvailable] = useState<boolean | null>(null)

    // On mount: fetch only the top-level roots (fast — no recursion on server)
    useEffect(() => {
        fetch(`${FILE_SERVER}/tree`)
            .then(r => r.json())
            .then(data => { setTree(data); setServerAvailable(true) })
            .catch(() => setServerAvailable(false))
    }, [])

    // Expand a folder: if children not yet loaded, fetch them first
    const toggleFolder = (node: TreeNode) => {
        const folderPath = node.path
        const isOpen = expanded.has(folderPath)

        if (isOpen) {
            setExpanded(prev => { const s = new Set(prev); s.delete(folderPath); return s })
            return
        }

        // Already loaded — just expand
        if (node.children !== null) {
            setExpanded(prev => new Set(prev).add(folderPath))
            return
        }

        // Not yet loaded — fetch children first, then expand
        setLoading(prev => new Set(prev).add(folderPath))
        fetch(`${FILE_SERVER}/children?path=${encodeURIComponent(folderPath)}`)
            .then(r => r.json())
            .then((children: TreeNode[]) => {
                setTree(prev => mergeChildren(prev, folderPath, children))
                setExpanded(prev => new Set(prev).add(folderPath))
                setLoading(prev => { const s = new Set(prev); s.delete(folderPath); return s })
            })
            .catch(() => {
                setLoading(prev => { const s = new Set(prev); s.delete(folderPath); return s })
            })
    }

    const registerFile = (filePath: string) => {
        const name = registerFileServerSound(filePath)
        if (audioLibraryCache.promises[name]) delete audioLibraryCache.promises[name]
        onRegister(name)
    }

    // Register all files under a node — fetches any unloaded subfolders recursively
    const registerAll = async (node: TreeNode) => {
        if (node.type === "file") { registerFile(node.path); return }
        let children = node.children
        if (children === null) {
            const r = await fetch(`${FILE_SERVER}/children?path=${encodeURIComponent(node.path)}`)
            children = await r.json()
            setTree(prev => mergeChildren(prev, node.path, children!))
        }
        for (const child of children!) await registerAll(child)
    }

    const renderNode = (node: TreeNode, depth = 0): React.ReactNode => {
        const indent = depth * 12
        if (node.type === "folder") {
            const open = expanded.has(node.path)
            const isLoading = loading.has(node.path)
            return (
                <div key={node.path}>
                    <div
                        className={`flex items-center gap-1 py-0.5 cursor-pointer ${theme === "light" ? "hover:bg-yellow-100" : "hover:bg-yellow-900/30"}`}
                        style={{ paddingLeft: `${indent + 6}px` }}
                    >
                        <span onClick={() => toggleFolder(node)} className="shrink-0 w-4 text-center">
                            {isLoading
                                ? <i className="animate-spin es-spinner text-xs" />
                                : <i className={`icon ${open ? "icon-folder-open" : "icon-folder"} text-yellow-600 text-xs`} />}
                        </span>
                        <span className="text-sm truncate flex-1" onClick={() => toggleFolder(node)}>
                            {node.name}
                        </span>
                        <button
                            className="text-xs text-yellow-700 dark:text-yellow-400 pr-2 shrink-0 hover:underline"
                            title="Add all audio files in this folder"
                            onClick={() => registerAll(node)}
                        >
                            + all
                        </button>
                    </div>
                    {open && node.children?.map(child => renderNode(child, depth + 1))}
                </div>
            )
        }

        // File node
        const name = toConstantName(node.name)
        const isAdded = registered.has(name)
        return (
            <div
                key={node.path}
                className="flex items-center gap-1 py-0.5"
                style={{ paddingLeft: `${indent + 6}px` }}
            >
                <i className="icon icon-music text-xs text-gray-400 shrink-0" />
                <span className="text-sm truncate flex-1" title={`${node.name} → use as: ${name}`}>
                    {node.name}
                </span>
                {tabsOpen && isAdded && (
                    <button
                        className="text-xs px-1 text-sky-700 dark:text-blue-400 shrink-0"
                        onClick={() => { editor.pasteCode(name); addUIClick("local sound copy - " + name) }}
                        title={`Paste ${name} into editor`}
                    >
                        <i className="icon icon-paste2" />
                    </button>
                )}
                <button
                    className={`text-xs pr-2 shrink-0 ${isAdded ? "text-green-600 dark:text-green-400" : "text-yellow-700 dark:text-yellow-400 hover:underline"}`}
                    onClick={() => !isAdded && registerFile(node.path)}
                    title={isAdded ? `Already added as ${name}` : `Add as ${name}`}
                >
                    {isAdded ? "✓" : "+ add"}
                </button>
            </div>
        )
    }

    if (serverAvailable === null) {
        return <div className="px-3 py-2 text-xs text-gray-400 italic">Connecting to file server…</div>
    }

    if (!serverAvailable) {
        return (
            <div className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400">
                <span className="font-semibold text-orange-600 dark:text-orange-400">File server not running.</span>
                <br />Start it with:
                <br /><code className={`block mt-1 px-1.5 py-0.5 rounded text-xs ${theme === "light" ? "bg-gray-100" : "bg-gray-800"}`}>
                    node fileserver/server.js
                </code>
            </div>
        )
    }

    return (
        <div className="overflow-y-auto max-h-56">
            {tree.map(node => renderNode(node))}
        </div>
    )
}

// ─── Sample Library Types ────────────────────────────────────────────────────

interface SampleMeta {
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

// Arrangement map roles in order
const ARRANGEMENT_ROLES = [
    "Rhythm Section",
    "Percussion Layer",
    "Bass",
    "Harmonic Layer",
    "Melodic Lead",
    "Texture & Atmosphere",
    "Ear Candy",
    "Transitions",
    "Vocal",
    "Unknown",
]

const EDM_GENRES = [
    "EDM", "House", "Deep House", "Tech House", "Techno", "Trance", "Psytrance",
    "Dubstep", "Drum and Bass", "Breakbeat", "Hardcore", "Electro", "Trap",
    "Future Bass", "Downtempo", "Ambient", "IDM", "UK Garage", "Grime",
    "Synth-pop", "Vaporwave", "Lo-Fi", "Dancehall", "Dub", "Chiptune",
]

// ─── Arrangement-map Instruments (grouped by role) ───────────────────────────
// These names match the `instrument` field generated by scan_samples.py
// (Title-case of keywords in INSTRUMENT_ROLES). Filtering is case-insensitive
// and matches when any selected instrument is a substring of the sample's
// instrument tag (e.g. "Hi-Hat" selection also matches "Hihat", "Closed Hh").
const ARRANGEMENT_INSTRUMENTS: Record<string, string[]> = {
    "Rhythm Section":       ["Kick", "Clap", "Snare", "Hi-Hat", "Closed Hh", "Open Hh", "Ride", "Crash", "Tom", "Drum Loop", "Drum"],
    "Percussion Layer":     ["Shaker", "Tambourine", "Conga", "Bongo", "Rimshot", "Cowbell", "Woodblock", "Stutter", "Perc"],
    "Bass":                 ["Sub Bass", "Sub", "Bass Line", "Wobble", "Acid", "Reese", "Bass"],
    "Harmonic Layer":       ["Pad", "Stab", "Chord", "Piano", "Keys", "Strings", "Brass", "Guitar"],
    "Melodic Lead":         ["Lead", "Arp", "Pluck", "Synth"],
    "Texture & Atmosphere": ["Atmosphere", "Drone", "Noise", "Ambient", "Texture", "Fx"],
    "Ear Candy":            ["Bell", "Kalimba", "Marimba"],
    "Transitions":          ["Riser", "Impact", "Sweep", "Reverse", "Fill", "Buildup", "Downlifter", "Uplifter"],
    "Vocal":                ["Vocal", "Vox", "Voice", "Spoken", "Chop"],
}

// ─── Local Filter State ───────────────────────────────────────────────────────

interface LocalFilters {
    search: string
    instruments: string[]
    roles: string[]
    genres: string[]
    keys: string[]
    bpmMin: string
    bpmMax: string
    matchSelectedClip: boolean   // when true, also require key+BPM match with the DAW-selected clip
    bpmTolerance: number         // ± BPM window for "compatible" matching (default 5)
}

const DEFAULT_FILTERS: LocalFilters = {
    search: "", instruments: [], roles: [], genres: [], keys: [], bpmMin: "", bpmMax: "",
    matchSelectedClip: false, bpmTolerance: 5,
}

function applyLocalFilters(
    list: { name: string, fileName: string, blobUrl: string }[],
    filters: LocalFilters,
    byName: Map<string, SampleMeta>,
    selectedClip: SelectedClipInfo | null = null
): { name: string, fileName: string, blobUrl: string }[] {
    const searchLower = filters.search ? filters.search.toLowerCase() : ""
    const hasInst = filters.instruments.length > 0
    const instUpper = filters.instruments.map(i => i.toUpperCase())
    const hasRoles = filters.roles.length > 0
    const hasGenres = filters.genres.length > 0
    const hasKeys = filters.keys.length > 0
    const bpmMin = filters.bpmMin !== "" ? parseInt(filters.bpmMin) : null
    const bpmMax = filters.bpmMax !== "" ? parseInt(filters.bpmMax) : null

    // Compatibility filter — only active when both the toggle is on AND a
    // clip is currently selected. Requires either Key match (when both clip
    // and sample have key data) and/or BPM within the tolerance window.
    const compatActive = filters.matchSelectedClip && !!selectedClip
    const compatKey = compatActive ? selectedClip!.key : null
    const compatBpm = compatActive ? selectedClip!.bpm : null
    const tol = filters.bpmTolerance

    return list.filter(({ name, fileName }) => {
        if (searchLower) {
            if (!name.toLowerCase().includes(searchLower) && !fileName.toLowerCase().includes(searchLower)) return false
        }
        const meta = byName.get(name)
        if (hasInst) {
            const hay = ((meta?.instrument || "") + " " + fileName + " " + name).toUpperCase()
            if (!instUpper.some(u => hay.includes(u))) return false
        }
        if (hasRoles) {
            if (!meta || !filters.roles.includes(meta.role)) return false
        }
        if (hasGenres) {
            if (!meta || !filters.genres.includes(meta.genre)) return false
        }
        if (hasKeys) {
            if (!meta || !meta.key || !filters.keys.includes(meta.key)) return false
        }
        if (bpmMin !== null) {
            if (!meta?.bpm || meta.bpm < bpmMin) return false
        }
        if (bpmMax !== null) {
            if (!meta?.bpm || meta.bpm > bpmMax) return false
        }
        if (compatActive) {
            // Key match: if both have a key, require equality; if either
            // lacks one, fall through and only enforce BPM.
            if (compatKey && meta?.key && compatKey !== meta.key) return false
            // BPM match: if clip has a BPM and we know the sample's BPM,
            // enforce the tolerance window.
            if (compatBpm && meta?.bpm) {
                if (Math.abs(meta.bpm - compatBpm) > tol) return false
            }
        }
        return true
    })
}

// ─── Genre Multi-Select Dropdown (with search) ───────────────────────────────

const GenreMultiSelect = ({ selected, onChange, theme }: {
    selected: string[]
    onChange: (next: string[]) => void
    theme: string
}) => {
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState("")
    const wrapRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        const onDocClick = (e: MouseEvent) => {
            if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
        }
        document.addEventListener("mousedown", onDocClick)
        return () => document.removeEventListener("mousedown", onDocClick)
    }, [])

    const toggle = (g: string) => {
        onChange(selected.includes(g) ? selected.filter(x => x !== g) : [...selected, g])
    }

    const filtered = EDM_GENRES.filter(g => g.toLowerCase().includes(query.toLowerCase()))

    const summary = selected.length === 0
        ? "All genres"
        : selected.length <= 2
            ? selected.join(", ")
            : `${selected.length} genres selected`

    const buttonCls = `w-full flex items-center justify-between text-xs px-2 py-1 rounded border cursor-pointer ${
        theme === "light"
            ? "bg-white border-gray-300 hover:bg-yellow-50 text-gray-800"
            : "bg-gray-800 border-gray-600 hover:bg-yellow-900/30 text-gray-200"
    }`

    const panelCls = `absolute z-20 mt-1 w-full rounded border shadow-lg ${
        theme === "light" ? "bg-white border-gray-300" : "bg-gray-900 border-gray-600"
    }`

    return (
        <div ref={wrapRef} className="relative px-2 py-1.5">
            <button
                type="button"
                className={buttonCls}
                onClick={() => setOpen(o => !o)}
                title="Pick one or more genres"
            >
                <span className="truncate">{summary}</span>
                <span className="flex items-center gap-1 shrink-0">
                    {selected.length > 0 && (
                        <span
                            className="text-red-500 hover:text-red-700 px-1"
                            onClick={(e) => { e.stopPropagation(); onChange([]) }}
                            title="Clear selected genres"
                        >✕</span>
                    )}
                    <i className={`icon ${open ? "icon-arrow-up3" : "icon-arrow-down3"} text-xs`} />
                </span>
            </button>

            {open && (
                <div className={panelCls}>
                    <div className="p-1.5 border-b border-gray-200 dark:border-gray-700">
                        <input
                            type="text"
                            autoFocus
                            placeholder="Search genres…"
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                            className={`w-full text-xs px-2 py-1 rounded border ${
                                theme === "light" ? "bg-white border-gray-300" : "bg-gray-800 border-gray-600 text-white"
                            }`}
                        />
                    </div>
                    <div className="max-h-48 overflow-y-auto py-1">
                        {filtered.length === 0 && (
                            <div className="px-2 py-1 text-xs text-gray-400 italic">No genres match</div>
                        )}
                        {filtered.map(g => {
                            const isOn = selected.includes(g)
                            return (
                                <label
                                    key={g}
                                    className={`flex items-center gap-2 px-2 py-1 text-xs cursor-pointer ${
                                        theme === "light" ? "hover:bg-yellow-50" : "hover:bg-yellow-900/30"
                                    }`}
                                >
                                    <input
                                        type="checkbox"
                                        checked={isOn}
                                        onChange={() => toggle(g)}
                                        className="accent-yellow-600"
                                    />
                                    <span className={theme === "light" ? "text-gray-800" : "text-gray-200"}>{g}</span>
                                </label>
                            )
                        })}
                    </div>
                    {selected.length > 0 && (
                        <div className="px-2 py-1 border-t border-gray-200 dark:border-gray-700 flex justify-between">
                            <span className="text-xs text-gray-500">{selected.length} selected</span>
                            <button
                                className="text-xs text-red-500 hover:text-red-700"
                                onClick={() => onChange([])}
                            >Clear</button>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}

// ─── Local Filter UI ─────────────────────────────────────────────────────────

const LocalFilterPanel = ({ filters, setFilters, byName, libraryStatus, theme, selectedClip }: {
    filters: LocalFilters
    setFilters: React.Dispatch<React.SetStateAction<LocalFilters>>
    byName: Map<string, SampleMeta>
    libraryStatus: "idle" | "loading" | "ready" | "missing" | "error"
    theme: string
    selectedClip: SelectedClipInfo | null
}) => {
    const [activeTab, setActiveTab] = useState<"instrument" | "role" | "key" | "bpm">("instrument")

    const toggle = (field: "instruments" | "roles" | "genres" | "keys", val: string) => {
        setFilters(f => ({
            ...f,
            [field]: f[field].includes(val) ? f[field].filter(x => x !== val) : [...f[field], val],
        }))
    }

    const hasActive = filters.instruments.length > 0 || filters.roles.length > 0 || filters.genres.length > 0 ||
        filters.keys.length > 0 || filters.bpmMin !== "" || filters.bpmMax !== ""

    const libraryLoaded = libraryStatus === "ready"

    // Derive available keys from the loaded library once (memoised on the Map ref)
    const availableKeys = useMemo(() => {
        if (!libraryLoaded) return []
        const set = new Set<string>()
        byName.forEach(s => { if (s.key) set.add(s.key) })
        return Array.from(set).sort()
    }, [byName, libraryLoaded])

    const chipCls = (active: boolean) =>
        `text-xs px-1.5 py-0.5 rounded-full border cursor-pointer select-none transition-colors ${
            active
                ? "bg-yellow-600 text-white border-yellow-600"
                : theme === "light"
                    ? "bg-white text-gray-700 border-gray-300 hover:bg-yellow-50"
                    : "bg-gray-800 text-gray-300 border-gray-600 hover:bg-yellow-900/30"
        }`

    const tabCls = (t: string) =>
        `flex-1 py-0.5 text-xs border-b-2 transition-colors ${
            activeTab === t
                ? "border-yellow-600 text-yellow-700 dark:text-yellow-400 font-semibold"
                : "border-transparent text-gray-500"
        }`

    return (
        <div className={`border-b ${theme === "light" ? "border-yellow-200" : "border-yellow-800"}`}>
            {/* Selected-clip compatibility bar */}
            {selectedClip && (
                <div className={`px-2 py-1.5 border-b ${theme === "light" ? "bg-yellow-100 border-yellow-300" : "bg-yellow-900/30 border-yellow-700"}`}>
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <i className="icon icon-target2 text-yellow-700 dark:text-yellow-400 shrink-0" />
                            <div className="min-w-0">
                                <div className={`text-xs font-semibold truncate ${theme === "light" ? "text-yellow-900" : "text-yellow-200"}`}>
                                    {selectedClip.filekey}
                                </div>
                                <div className={`text-[10px] ${theme === "light" ? "text-yellow-700" : "text-yellow-400"}`}>
                                    {selectedClip.bpm ? `${Math.round(selectedClip.bpm)} BPM` : "no BPM"}
                                    {selectedClip.key ? ` · Key ${selectedClip.key}` : ""}
                                    {selectedClip.sourceLine ? ` · line ${selectedClip.sourceLine}` : ""}
                                </div>
                            </div>
                        </div>
                        <button
                            className="text-xs text-red-500 hover:text-red-700 px-1 shrink-0"
                            onClick={() => setSelectedClip(null)}
                            title="Clear selected clip"
                        >✕</button>
                    </div>
                    <label className={`flex items-center gap-2 mt-1.5 text-xs cursor-pointer ${theme === "light" ? "text-yellow-900" : "text-yellow-200"}`}>
                        <input
                            type="checkbox"
                            checked={filters.matchSelectedClip}
                            onChange={e => setFilters(f => ({ ...f, matchSelectedClip: e.target.checked }))}
                            className="accent-yellow-600"
                        />
                        <span>Match compatible sounds</span>
                        <span className="text-[10px] text-gray-500">(same key, ±</span>
                        <input
                            type="number"
                            min={0}
                            max={30}
                            value={filters.bpmTolerance}
                            onChange={e => setFilters(f => ({ ...f, bpmTolerance: Math.max(0, parseInt(e.target.value) || 0) }))}
                            className={`w-10 text-[10px] px-1 py-0 rounded border ${theme === "light" ? "bg-white border-gray-300" : "bg-gray-800 border-gray-600 text-white"}`}
                            onClick={e => e.stopPropagation()}
                        />
                        <span className="text-[10px] text-gray-500">BPM)</span>
                    </label>
                </div>
            )}

            {/* Search */}
            <div className="px-2 py-1">
                <input
                    type="text"
                    placeholder="Search local sounds…"
                    value={filters.search}
                    onChange={e => setFilters(f => ({ ...f, search: e.target.value }))}
                    className={`w-full text-xs px-2 py-1 rounded border ${
                        theme === "light" ? "bg-white border-gray-300" : "bg-gray-800 border-gray-600 text-white"
                    }`}
                />
            </div>

            {/* Genre multi-select dropdown — always visible (priority right after Instrument) */}
            <div className={`flex items-center gap-2 px-2 pt-1 ${theme === "light" ? "text-gray-600" : "text-gray-400"}`}>
                <span className="text-xs shrink-0 w-12">Genre</span>
                <div className="flex-1 -mx-2">
                    <GenreMultiSelect
                        selected={filters.genres}
                        onChange={next => setFilters(f => ({ ...f, genres: next }))}
                        theme={theme}
                    />
                </div>
            </div>

            {/* Filter tabs — Instrument first (priority), then Role/Key/BPM */}
            <div className="flex border-b border-yellow-200 dark:border-yellow-800 px-1 mt-1">
                {(["instrument", "role", "key", "bpm"] as const).map(t => (
                    <button key={t} className={tabCls(t)} onClick={() => setActiveTab(t)}>
                        {t === "instrument" ? `Instrument${filters.instruments.length ? ` (${filters.instruments.length})` : ""}` :
                         t === "role" ? `Role${filters.roles.length ? ` (${filters.roles.length})` : ""}` :
                         t === "key" ? `Key${filters.keys.length ? ` (${filters.keys.length})` : ""}` :
                         `BPM${filters.bpmMin || filters.bpmMax ? " ●" : ""}`}
                    </button>
                ))}
                {hasActive && (
                    <button
                        className="text-xs px-1 text-red-500 hover:text-red-700"
                        onClick={() => setFilters(DEFAULT_FILTERS)}
                        title="Clear all filters"
                    >✕</button>
                )}
            </div>

            {/* Instrument filter — Arrangement-map chips, grouped by role, multi-select */}
            {activeTab === "instrument" && (
                <div className="px-2 py-1.5 max-h-56 overflow-y-auto">
                    {Object.entries(ARRANGEMENT_INSTRUMENTS).map(([role, items]) => (
                        <div key={role} className="mb-1.5">
                            <div className={`text-[10px] font-semibold uppercase tracking-wide mb-0.5 ${
                                theme === "light" ? "text-yellow-800" : "text-yellow-400"
                            }`}>{role}</div>
                            <div className="flex flex-wrap gap-1">
                                {items.map(inst => (
                                    <button key={inst} className={chipCls(filters.instruments.includes(inst))}
                                        onClick={() => toggle("instruments", inst)}>
                                        {inst}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ))}
                    <div className={`text-[10px] mt-1 ${theme === "light" ? "text-gray-500" : "text-gray-400"}`}>
                        Matches sample metadata or filename — works even without scan_samples.py
                    </div>
                </div>
            )}

            {/* Role filter — Arrangement map sections */}
            {activeTab === "role" && (
                <div className="flex flex-wrap gap-1 px-2 py-1.5">
                    {ARRANGEMENT_ROLES.filter(r => r !== "Unknown").map(role => (
                        <button key={role} className={chipCls(filters.roles.includes(role))}
                            onClick={() => toggle("roles", role)}>
                            {role}
                        </button>
                    ))}
                    {!libraryLoaded && (
                        <div className="w-full text-xs text-gray-400 italic mt-1">
                            Run scan_samples.py to enable role filtering
                        </div>
                    )}
                </div>
            )}

            {/* Key filter */}
            {activeTab === "key" && (
                <div className="flex flex-wrap gap-1 px-2 py-1.5">
                    {availableKeys.length > 0
                        ? availableKeys.map(key => (
                            <button key={key} className={chipCls(filters.keys.includes(key))}
                                onClick={() => toggle("keys", key)}>
                                {key}
                            </button>
                        ))
                        : (
                            <div className="text-xs text-gray-400 italic">
                                {libraryLoaded ? "No key data found. Add key info to filenames (e.g. Am, F#maj, 4A)" : "Run scan_samples.py to enable key filtering"}
                            </div>
                        )
                    }
                </div>
            )}

            {/* BPM range filter */}
            {activeTab === "bpm" && (
                <div className="flex items-center gap-2 px-2 py-1.5">
                    <span className="text-xs text-gray-500">BPM</span>
                    <input
                        type="number" placeholder="Min" min={40} max={300}
                        value={filters.bpmMin}
                        onChange={e => setFilters(f => ({ ...f, bpmMin: e.target.value }))}
                        className={`w-16 text-xs px-1 py-0.5 rounded border ${theme === "light" ? "bg-white border-gray-300" : "bg-gray-800 border-gray-600 text-white"}`}
                    />
                    <span className="text-xs text-gray-400">–</span>
                    <input
                        type="number" placeholder="Max" min={40} max={300}
                        value={filters.bpmMax}
                        onChange={e => setFilters(f => ({ ...f, bpmMax: e.target.value }))}
                        className={`w-16 text-xs px-1 py-0.5 rounded border ${theme === "light" ? "bg-white border-gray-300" : "bg-gray-800 border-gray-600 text-white"}`}
                    />
                    {!libraryLoaded && (
                        <span className="text-xs text-gray-400 italic">
                            (uses detected BPM from filenames)
                        </span>
                    )}
                </div>
            )}
        </div>
    )
}

// ─── Local Sounds Section (tabbed: Browse Drive | Added Sounds) ───────────────

const LocalSoundsSection = () => {
    const theme = useSelector(appState.selectColorTheme)
    const tabsOpen = !!useSelector(tabs.selectOpenTabs).length
    const [activeTab, setActiveTab] = useState<"browse" | "added">("browse")
    const [localSoundList, setLocalSoundList] = useState<{ name: string, fileName: string, blobUrl: string }[]>([])
    const [nameConflicts, setNameConflicts] = useState<string[]>([])
    const [registeredNames, setRegisteredNames] = useState<Set<string>>(new Set())
    // Shared sample-library cache (loaded once per page, O(1) Map lookups)
    const libState = useSampleLibrary()
    const byName = libState.byName
    // Current DAW-selected clip — drives the "Match selected clip" filter
    const selectedClip = useSelectedClip()
    const [filters, setFilters] = useState<LocalFilters>(DEFAULT_FILTERS)
    // Debounced search text — keeps the input snappy while preventing the
    // filter routine from running on every keystroke.
    const [debouncedSearch, setDebouncedSearch] = useState(filters.search)
    useEffect(() => {
        const id = setTimeout(() => setDebouncedSearch(filters.search), 150)
        return () => clearTimeout(id)
    }, [filters.search])
    const effectiveFilters = useMemo(
        () => ({ ...filters, search: debouncedSearch }),
        [filters, debouncedSearch]
    )
    const fileInputRef = useRef<HTMLInputElement>(null)

    const refreshList = () => {
        const all = getAllLocalSounds()
        setLocalSoundList(all.map(ls => ({
            name: ls.entity.name,
            fileName: ls.entity.file_key,
            blobUrl: ls.blobUrl,
        })))
        setRegisteredNames(new Set(all.map(ls => ls.entity.name)))
    }

    useEffect(() => {
        refreshList()
    }, [])

    const handleTreeRegister = (_name: string) => { refreshList() }

    const handleFiles = (e: ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? [])
        const conflicts: string[] = []
        for (const file of files) {
            const name = toConstantName(file.name)
            if (audioLibraryCache.promises[name]) {
                conflicts.push(name)
                delete audioLibraryCache.promises[name]
            }
            registerLocalSound(file)
        }
        setNameConflicts(conflicts)
        refreshList()
        if (fileInputRef.current) fileInputRef.current.value = ""
    }

    const handleRemove = (name: string) => {
        removeLocalSound(name)
        delete audioLibraryCache.promises[name]
        setNameConflicts(prev => prev.filter(n => n !== name))
        refreshList()
    }

    const handlePaste = (name: string) => {
        editor.pasteCode(name)
        addUIClick("local sound copy - " + name)
    }

    const tabBtn = (label: string, tab: "browse" | "added", count?: number) => (
        <button
            className={`flex-1 py-1 text-xs font-semibold border-b-2 transition-colors ${activeTab === tab
                ? (theme === "light" ? "border-yellow-600 text-yellow-800" : "border-yellow-400 text-yellow-300")
                : "border-transparent text-gray-500 dark:text-gray-400"}`}
            onClick={() => setActiveTab(tab)}
        >
            {label}{count !== undefined ? ` (${count})` : ""}
        </button>
    )

    const headerBg = theme === "light" ? "bg-yellow-100 border-yellow-300" : "bg-yellow-900/30 border-yellow-700"

    // Apply filters to the added sounds list — memoised so it only recomputes
    // when the input list, the (debounced) filters, the library, or the
    // currently-selected DAW clip change.
    const filteredList = useMemo(
        () => applyLocalFilters(localSoundList, effectiveFilters, byName, selectedClip),
        [localSoundList, effectiveFilters, byName, selectedClip]
    )
    const hasFilters = !!filters.search || filters.instruments.length > 0 || filters.roles.length > 0 ||
        filters.genres.length > 0 || filters.keys.length > 0 || filters.bpmMin !== "" || filters.bpmMax !== ""

    return (
        <div className={`${theme === "light" ? "border-yellow-200 bg-yellow-50" : "border-yellow-800 bg-yellow-900/10"}`}>
            {/* Header row */}
            <div className={`flex items-center justify-end px-2 py-0.5 ${headerBg} border-b`}>
                <button
                    className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs cursor-pointer ${theme === "light" ? "bg-yellow-700 text-white" : "bg-yellow-600 text-white"}`}
                    onClick={() => fileInputRef.current?.click()}
                    title="Pick files from your hard disk"
                >
                    <i className="icon icon-upload2 text-xs" />
                    Upload
                </button>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*"
                    multiple
                    className="hidden"
                    onChange={handleFiles}
                    aria-label="Add local audio files"
                />
            </div>

            {/* Tabs: Browse Drive | Added */}
            <div className={`flex border-b ${theme === "light" ? "border-yellow-200" : "border-yellow-800"}`}>
                {tabBtn("Browse Drive", "browse")}
                {tabBtn("Added", "added", localSoundList.length)}
            </div>

            {/* Conflict warnings */}
            {nameConflicts.length > 0 && (
                <div className="px-2 py-1 text-xs text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-900/20">
                    <i className="icon icon-warning2 mr-1" />
                    Replaced remote cache for: {nameConflicts.join(", ")}. Re-run your script.
                </div>
            )}

            {/* Browse Drive tab */}
            {activeTab === "browse" && (
                <FileServerTree
                    onRegister={handleTreeRegister}
                    registered={registeredNames}
                    tabsOpen={tabsOpen}
                    theme={theme}
                />
            )}

            {/* Added tab — with filters */}
            {activeTab === "added" && (
                <>
                    {/* Filter panel — always shown when in Added tab */}
                    <LocalFilterPanel
                        filters={filters}
                        setFilters={setFilters}
                        byName={byName}
                        libraryStatus={libState.status}
                        theme={theme}
                        selectedClip={selectedClip}
                    />

                    {/* Library status hint */}
                    {libState.status !== "ready" && (
                        <div className={`px-2 py-0.5 text-xs ${theme === "light" ? "bg-yellow-50 text-yellow-700" : "bg-yellow-900/10 text-yellow-400"} border-b border-yellow-200 dark:border-yellow-800`}>
                            <i className="icon icon-info2 mr-1" />
                            {libState.status === "loading"
                                ? <>Loading <code className="font-mono">sample_library.json</code>…</>
                                : <>Run <code className="font-mono">scan_samples.py</code> for richer filtering / hover info</>}
                        </div>
                    )}

                    {localSoundList.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400 italic">
                            No sounds added yet. Browse Drive or use Upload.
                            <br />
                            <span className="not-italic font-mono text-yellow-700 dark:text-yellow-400">
                                Tip: "my kick.wav" → MY_KICK in your script.
                            </span>
                        </div>
                    ) : filteredList.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400 italic">
                            No sounds match the current filters.
                            <button className="ml-2 text-yellow-700 dark:text-yellow-400 underline"
                                onClick={() => setFilters(DEFAULT_FILTERS)}>Clear filters</button>
                        </div>
                    ) : (
                        <>
                            {/* Result count when filters are active */}
                            {hasFilters && (
                                <div className="px-2 py-0.5 text-xs text-gray-500 dark:text-gray-400 border-b border-yellow-200 dark:border-yellow-800">
                                    Showing {filteredList.length} of {localSoundList.length}
                                </div>
                            )}
                            <div className="overflow-y-auto max-h-56">
                                {filteredList.map(({ name, fileName, blobUrl }) => (
                                    <LocalSoundRow
                                        key={name}
                                        name={name}
                                        fileName={fileName}
                                        blobUrl={blobUrl}
                                        onRemove={handleRemove}
                                        onPaste={handlePaste}
                                        onTempoChange={() => refreshList()}
                                        tabsOpen={tabsOpen}
                                        theme={theme}
                                        meta={byName.get(name)}
                                        selectedClip={selectedClip}
                                        matchActive={filters.matchSelectedClip && !!selectedClip}
                                    />
                                ))}
                            </div>
                            <div className="px-2 py-1 text-xs text-gray-400 dark:text-gray-500 border-t border-yellow-200 dark:border-yellow-800">
                                <i className="icon icon-info2 mr-1" />
                                Cleared on page refresh.
                            </div>
                        </>
                    )}
                </>
            )}
        </div>
    )
}

// ─── Windowed Sound Collection ───────────────────────────────────────────────

const WindowedSoundCollection = ({ folders, namesByFolders, currentFilterTab, setCurrentFilterTab }: {
    title: string, folders: string[], namesByFolders: any, currentFilterTab: keyof sounds.Filters, setCurrentFilterTab: React.Dispatch<React.SetStateAction<keyof sounds.Filters>>
}) => {
    const { t } = useTranslation()
    const dispatch = useDispatch()
    const numItemsSelected = useSelector(sounds.selectNumItemsSelected)
    const showFavoritesSelected = useSelector(sounds.selectFilterByFavorites)
    const searchText = useSelector(sounds.selectSearchText)
    const clearButtonEnabled = Object.values(numItemsSelected).some(x => x > 0) || showFavoritesSelected || searchText
    const clearClassnames = classNames({
        "text-sm flex items-center rounded pl-1 pr-1.5 border": true,
        "text-red-800 border-red-800 bg-red-50": clearButtonEnabled,
        "text-gray-200 border-gray-200": !clearButtonEnabled,
    })
    const listRef = useRef<List>(null)
    const [scrolledOffset, setScrolledOffset] = useState(0)
    const [filterHeight, setFilterHeight] = useState(0)
    const filterThreshold = filterHeight - 7
    const filterIsOffscreen = scrolledOffset > filterThreshold
    const soundListClassnames = classNames({
        "grow transition-[margin] ease-in-out": true,
        "-mt-8": !filterIsOffscreen,
    })
    const extraFilterControlsClassnames = classNames({
        "flex justify-between items-end pl-1.5 pr-4 py-1 mb-0.5 transition ease-in-out": true,
        "-z-10 -translate-y-2": !filterIsOffscreen,
    })
    const scrolltoTopClassnames = classNames({
        "transition-[height] ease-in-out": true,
        "h-0": !filterIsOffscreen,
    })

    useEffect(() => {
        if (listRef?.current) {
            listRef.current.resetAfterIndex(0)
        }
    }, [folders, namesByFolders])

    useLayoutEffect(() => {
        listRef.current?.resetAfterIndex(0)
    }, [filterHeight])

    const getItemSize = (index: number) => {
        if (index === 0) {
            return filterHeight
        } else {
            const folderHeight = 25
            const clipHeight = 30
            return folderHeight + (clipHeight * namesByFolders[folders[index - 1]].length)
        }
    }

    const listScrolled = ({ scrollOffset }: ListOnScrollProps) => {
        setScrolledOffset(scrollOffset)
    }
    return (
        <div className="flex flex-col grow">
            <SoundSearchBar />
            <div className={extraFilterControlsClassnames} aria-hidden={!filterIsOffscreen}>
                <button
                    className={clearClassnames}
                    onClick={() => {
                        dispatch(sounds.resetAllFilters())
                        reloadRecommendations()
                    }}
                    disabled={!clearButtonEnabled}
                    title={t("ariaDescriptors:sounds.clearFilter")}
                    aria-label={t("ariaDescriptors:sounds.clearFilter")}
                    tabIndex={filterIsOffscreen ? 0 : -1}
                >
                    <span className="icon icon-cross3 text-base pr-0.5"></span>{t("soundBrowser.clearFilters")}
                </button>
                <NumberOfSounds/>
            </div>

            <div className={soundListClassnames}>
                <AutoSizer>
                    {({ height, width }: { height: number, width: number }) => (
                        <List
                            ref={listRef}
                            height={height}
                            width={width}
                            itemCount={folders.length + 1}
                            itemSize={getItemSize}
                            onScroll={listScrolled}
                        >
                            {({ index, style }) => {
                                if (index === 0) {
                                    return (
                                        <div style={style}>
                                            <SoundFilters
                                                currentFilterTab={currentFilterTab}
                                                setCurrentFilterTab={setCurrentFilterTab}
                                                setFilterHeight={setFilterHeight}
                                            />
                                        </div>
                                    )
                                } else {
                                    const names = namesByFolders[folders[index - 1]]
                                    const folderClass = classNames({
                                        "bg-gray-300 dark:bg-gray-800": true,
                                    })
                                    return (
                                        <div style={style}
                                            className={folderClass}>
                                            <Folder
                                                folder={folders[index - 1]}
                                                names={names}
                                                index={index - 1}
                                                listRef={listRef}
                                            />
                                        </div>
                                    )
                                }
                            }}
                        </List>
                    )}
                </AutoSizer>

            </div>
            <div className={scrolltoTopClassnames} aria-hidden={!filterIsOffscreen}>
                <button className="px-1 py-2 w-full text-amber bg-blue text-sm text-center"
                    onClick={() => listRef.current!.scrollToItem(0)} tabIndex={filterIsOffscreen ? 0 : -1}><i className="icon icon-arrow-up3 p-1"></i>{t("soundBrowser.button.backToTop").toLocaleUpperCase()}</button>
            </div>
        </div>
    )
}

const DefaultSoundCollection = () => {
    const { t } = useTranslation()
    let folders = useSelector(sounds.selectFilteredRegularFolders)
    const namesByFolders = useSelector(sounds.selectFilteredRegularNamesByFolders)
    const recommendationSounds = useSelector((state: RootState) => state.recommender.recommendations)
    const loggedIn = useSelector(user.selectLoggedIn)
    const tabsOpen = !!useSelector(tabs.selectOpenTabs).length
    const activeTab = useSelector(tabs.selectActiveTabID)
    const getStandardSounds = useSelector(sounds.selectAllRegularEntities)
    const numSounds = useSelector(sounds.selectAllRegularNames).length
    const numFiltered = useSelector(sounds.selectFilteredRegularNames).length
    const filtered = numFiltered !== numSounds
    const title = `${t("soundBrowser.title.collection").toLocaleUpperCase()} (${filtered ? numFiltered + "/" : ""}${numSounds})`
    const [currentFilterTab, setCurrentFilterTab] = useState<keyof sounds.Filters>("artists")

    useEffect(() => {
        reloadRecommendations()
    }, [activeTab, getStandardSounds])

    // insert "recommendations" folder at the top of the list
    let foldersWithRecs = namesByFolders
    if (loggedIn && tabsOpen && !filtered) {
        const recommendationsTitle = t("soundBrowser.title.recommendations").toLocaleUpperCase()
        folders = [recommendationsTitle, ...folders]
        foldersWithRecs = { ...namesByFolders, [recommendationsTitle]: recommendationSounds.slice(0, 5) }
    }
    const props = { title, folders, namesByFolders: foldersWithRecs, currentFilterTab, setCurrentFilterTab }
    return <WindowedSoundCollection {...props} />
}

export const SoundBrowser = () => {
    const [localExpanded, setLocalExpanded] = useState(false)
    const theme = useSelector(appState.selectColorTheme)
    const localCount = getAllLocalSounds().length

    return (
        <div className="flex flex-col h-full min-h-0" role="tabpanel" id={"panel-" + BrowserTabType.Sound}>
            {/* Collapsible LOCAL FILES section */}
            <div className="flex-none">
                <button
                    className={`flex items-center justify-between px-2 py-1 text-xs font-semibold w-full border-b
                        ${theme === "light" ? "bg-yellow-100 text-yellow-800 border-yellow-300 hover:bg-yellow-200" : "bg-yellow-900/30 text-yellow-300 border-yellow-700 hover:bg-yellow-900/50"}`}
                    onClick={() => setLocalExpanded(e => !e)}
                    title={localExpanded ? "Collapse local files" : "Expand local files"}
                >
                    <span>LOCAL FILES {localCount > 0 ? `(${localCount})` : ""}</span>
                    <i className={`icon ${localExpanded ? "icon-arrow-up3" : "icon-arrow-down3"} text-xs`} />
                </button>
                {localExpanded && (
                    <div className="overflow-y-auto" style={{ maxHeight: "45vh" }}>
                        <LocalSoundsSection />
                    </div>
                )}
            </div>
            {/* EarSketch sound library — always visible, fills all remaining space */}
            <div className="flex flex-col grow min-h-0">
                <DefaultSoundCollection />
            </div>
        </div>
    )
}

