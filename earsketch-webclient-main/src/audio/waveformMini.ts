// Tiny canvas waveform painter used by the editor hover card.
//
// Draws a min/max envelope of an AudioBuffer onto an existing canvas. No
// dependencies, no DOM allocation — safe to call on every hover.

export function drawMiniWaveform(
    canvas: HTMLCanvasElement,
    buffer: AudioBuffer,
    color = "#d97706" /* yellow-600 */,
    bg = "transparent"
): void {
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const cssW = canvas.clientWidth || canvas.width
    const cssH = canvas.clientHeight || canvas.height
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
        canvas.width = cssW * dpr
        canvas.height = cssH * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssW, cssH)
    if (bg !== "transparent") {
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, cssW, cssH)
    }

    const data = buffer.getChannelData(0)
    const samples = data.length
    const step = Math.max(1, Math.floor(samples / cssW))
    const mid = cssH / 2

    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = 0; x < cssW; x++) {
        const start = x * step
        const end = Math.min(samples, start + step)
        let min = 1.0
        let max = -1.0
        for (let i = start; i < end; i++) {
            const v = data[i]
            if (v < min) min = v
            if (v > max) max = v
        }
        const y1 = mid - max * (cssH / 2 - 1)
        const y2 = mid - min * (cssH / 2 - 1)
        ctx.moveTo(x + 0.5, y1)
        ctx.lineTo(x + 0.5, y2)
    }
    ctx.stroke()

    // Centre line for clarity
    ctx.strokeStyle = "rgba(0,0,0,0.18)"
    ctx.lineWidth = 0.5
    ctx.beginPath()
    ctx.moveTo(0, mid)
    ctx.lineTo(cssW, mid)
    ctx.stroke()
}
