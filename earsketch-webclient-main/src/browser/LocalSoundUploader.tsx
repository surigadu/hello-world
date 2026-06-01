// src/browser/LocalSoundUploader.tsx
import { useDispatch } from "react-redux"
import { registerLocalSound } from "../audio/localSounds"
import { addLocalSound } from "./soundsSlice"

// Derives a safe constant name from a filename.
// e.g. "my kick drum.wav" → "MY_KICK_DRUM"
function toConstantName(filename: string): string {
    return filename
        .replace(/\.[^.]+$/, "")           // strip extension
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")       // non-alphanumeric → underscore
        .replace(/^_|_$/g, "")             // trim leading/trailing underscores
}

export function LocalSoundUploader() {
    const dispatch = useDispatch()

    function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
        const files = Array.from(e.target.files ?? [])
        for (const file of files) {
            const name = toConstantName(file.name)
            registerLocalSound(name, file)
            dispatch(addLocalSound({ name, fileName: file.name, isLocal: true }))
        }
        // Reset input so the same file can be re-selected if needed
        e.target.value = ""
    }

    return (
        <div className="p-2">
            <label className="cursor-pointer text-sm underline">
                + Add local sounds
                <input
                    type="file"
                    accept="audio/*"
                    multiple
                    className="hidden"
                    onChange={handleFiles}
                />
            </label>
        </div>
    )
}
