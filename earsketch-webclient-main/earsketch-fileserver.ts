import express from "express"
import cors from "cors"
import fs from "fs"
import path from "path"

const app = express()
app.use(cors()) // Allow the EarSketch localhost app to call this

// ── Configure these to point at your drives/folders ──────────────────────────
const WATCHED_ROOTS: string[] = [
    "/Users/yourname/Music",           // internal — change to your actual path
    "/Volumes/MyExternalDrive/Samples", // external drive — change as needed
    // add as many as you want
]
// ─────────────────────────────────────────────────────────────────────────────

const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".aiff", ".aif", ".ogg", ".flac", ".m4a"])

function isAudio(filename: string) {
    return AUDIO_EXTENSIONS.has(path.extname(filename).toLowerCase())
}

// Recursively build a Finder-like tree
function buildTree(dirPath: string): any {
    const name = path.basename(dirPath)
    try {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true })
        const children = entries
            .filter(e => !e.name.startsWith(".")) // skip hidden files
            .map(e => {
                const fullPath = path.join(dirPath, e.name)
                if (e.isDirectory()) return buildTree(fullPath)
                if (e.isFile() && isAudio(e.name)) {
                    return { type: "file", name: e.name, path: fullPath }
                }
                return null
            })
            .filter(Boolean)
        return { type: "folder", name, path: dirPath, children }
    } catch {
        return { type: "folder", name, path: dirPath, children: [] }
    }
}

// GET /tree — returns the full folder/file tree as JSON
app.get("/tree", (_req, res) => {
    const tree = WATCHED_ROOTS.map(buildTree)
    res.json(tree)
})

// GET /file?path=/absolute/path/to/sound.wav — streams the audio file
app.get("/file", (req, res) => {
    const filePath = req.query.path as string
    if (!filePath) return res.status(400).send("Missing path")

    // Security: only serve files that are under one of the watched roots
    const isAllowed = WATCHED_ROOTS.some(root => filePath.startsWith(root))
    if (!isAllowed) return res.status(403).send("Path not allowed")

    if (!fs.existsSync(filePath)) return res.status(404).send("Not found")

    res.sendFile(filePath)
})

app.listen(9876, () => {
    console.log("EarSketch file server running at http://localhost:9876")
    console.log("Watching:", WATCHED_ROOTS)
})
