/**
 * Tiny self-contained BMP painter for the showcase seeder.
 *
 * The EDAN H60 transmits histograms and scattergrams as small BMP images in
 * ED-type OBX segments; this module produces the same shape of image from
 * synthetic counts so a showcased sample has something to show on the Graphs
 * tab. Everything here is pure Node: no canvas or image dependency.
 */

/** 24-bit BGR top-down pixel buffer. */
export class Canvas {
  readonly data: Uint8Array
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8Array(width * height * 3)
  }

  fill(r: number, g: number, b: number): void {
    for (let i = 0; i < this.data.length; i += 3) {
      this.data[i] = b
      this.data[i + 1] = g
      this.data[i + 2] = r
    }
  }

  set(x: number, y: number, r: number, g: number, b: number): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return
    const i = (y * this.width + x) * 3
    this.data[i] = b
    this.data[i + 1] = g
    this.data[i + 2] = r
  }

  blend(x: number, y: number, r: number, g: number, b: number, a: number): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return
    const i = (y * this.width + x) * 3
    this.data[i] = Math.round(this.data[i] * (1 - a) + b * a)
    this.data[i + 1] = Math.round(this.data[i + 1] * (1 - a) + g * a)
    this.data[i + 2] = Math.round(this.data[i + 2] * (1 - a) + r * a)
  }

  hline(y: number, x0: number, x1: number, r: number, g: number, b: number): void {
    const a = Math.max(0, Math.min(this.width - 1, Math.min(x0, x1)))
    const z = Math.max(0, Math.min(this.width - 1, Math.max(x0, x1)))
    for (let x = a; x <= z; x++) this.set(x, y, r, g, b)
  }

  vline(x: number, y0: number, y1: number, r: number, g: number, b: number): void {
    const a = Math.max(0, Math.min(this.height - 1, Math.min(y0, y1)))
    const z = Math.max(0, Math.min(this.height - 1, Math.max(y0, y1)))
    for (let y = a; y <= z; y++) this.set(x, y, r, g, b)
  }

  rect(x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) this.set(x + dx, y + dy, r, g, b)
  }

  disc(cx: number, cy: number, radius: number, r: number, g: number, b: number): void {
    const r2 = radius * radius
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const d2 = dx * dx + dy * dy
        if (d2 <= r2) {
          const a = d2 > (radius - 1) * (radius - 1) ? 0.5 : 1
          this.blend(cx + dx, cy + dy, r, g, b, a)
        }
      }
    }
  }
}

/** Encode a Canvas as a 24-bit, uncompressed BMP. */
export function encodeBmp(canvas: Canvas): Buffer {
  const { width, height, data } = canvas
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const imageSize = rowSize * height
  const fileSize = 54 + imageSize
  const buf = Buffer.alloc(fileSize)
  buf[0] = 0x42
  buf[1] = 0x4d
  buf.writeUInt32LE(fileSize, 2)
  buf.writeUInt32LE(54, 10)
  buf.writeUInt32LE(40, 14)
  buf.writeInt32LE(width, 18)
  buf.writeInt32LE(height, 22)
  buf.writeUInt16LE(1, 26)
  buf.writeUInt16LE(24, 28)
  buf.writeUInt32LE(0, 30)
  buf.writeUInt32LE(imageSize, 34)
  buf.writeUInt32LE(2835, 38)
  buf.writeUInt32LE(2835, 42)
  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 3
    const dstRow = 54 + y * rowSize
    for (let x = 0; x < width * 3; x++) buf[dstRow + x] = data[srcRow + x]
  }
  return buf
}

/** Reproducible pseudo-random generator so a given seed always paints the same graphs. */
export function makeRng(seed: number): () => number {
  let s = (seed | 0) || 1
  return (): number => {
    s = (s * 1664525 + 1013904223) | 0
    return ((s >>> 0) % 1000000) / 1000000
  }
}

export function gauss(rng: () => number): number {
  // Box–Muller.
  const u = Math.max(1e-9, rng())
  const v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

type Peak = { center: number; width: number; weight: number }

/** Sum of Gaussian bumps sampled across `channels` steps, max-normalised to 1. */
function curve(channels: number, peaks: Peak[]): number[] {
  const out = new Array(channels).fill(0)
  for (let i = 0; i < channels; i++) {
    let v = 0
    for (const p of peaks) {
      const d = (i - p.center) / p.width
      v += p.weight * Math.exp(-0.5 * d * d)
    }
    out[i] = v
  }
  const max = Math.max(...out, 1e-9)
  return out.map((v) => v / max)
}

const BG: [number, number, number] = [15, 20, 32]
const GRID: [number, number, number] = [34, 44, 64]
const AXIS: [number, number, number] = [90, 108, 140]

function frame(c: Canvas, title: string): void {
  c.fill(BG[0], BG[1], BG[2])
  // Grid
  for (let x = 40; x < c.width; x += 40) c.vline(x, 8, c.height - 20, GRID[0], GRID[1], GRID[2])
  for (let y = 20; y < c.height - 20; y += 20) c.hline(y, 20, c.width - 4, GRID[0], GRID[1], GRID[2])
  // Axis lines
  c.hline(c.height - 20, 20, c.width - 4, AXIS[0], AXIS[1], AXIS[2])
  c.vline(20, 8, c.height - 20, AXIS[0], AXIS[1], AXIS[2])
  // Title ticks (little dashes left of the plot area)
  for (let i = 0; i < title.length; i++) {
    c.hline(4 + i * 2, 3, 3, 170, 180, 210)
  }
}

function fillUnder(c: Canvas, curveY: number[], top: number, bottom: number, left: number, right: number, r: number, g: number, b: number): void {
  const plotW = right - left
  const plotH = bottom - top
  for (let i = 0; i < curveY.length; i++) {
    const x = left + Math.round((i / (curveY.length - 1)) * plotW)
    const h = Math.round(curveY[i] * plotH)
    for (let dy = 0; dy < h; dy++) {
      const y = bottom - 1 - dy
      // Gradient: darker near baseline, brighter near curve top.
      const t = dy / Math.max(1, h)
      const rr = Math.round(r * (0.25 + 0.75 * t))
      const gg = Math.round(g * (0.25 + 0.75 * t))
      const bb = Math.round(b * (0.25 + 0.75 * t))
      c.set(x, y, rr, gg, bb)
    }
    // Stroke along the top.
    c.set(x, bottom - h, Math.min(255, r + 50), Math.min(255, g + 50), Math.min(255, b + 50))
    if (bottom - h - 1 >= top) c.set(x, bottom - h - 1, Math.min(255, r + 30), Math.min(255, g + 30), Math.min(255, b + 30))
  }
}

export interface HistogramInput {
  /** Analyser cells: NEU, LYM, MON, EOS, BAS absolute counts (10^9/L). */
  wbc: { neu: number; lym: number; mon: number; eos: number; bas: number }
  rbc: { mcv: number; rdwCv: number; count: number }
  plt: { mpv: number; pdw: number; count: number }
  seed: number
}

/** WBC three-part histogram: lymphocytes left, mono valley, neutrophils right. */
export function paintWbcHistogram(input: HistogramInput): Buffer {
  const W = 240
  const H = 140
  const c = new Canvas(W, H)
  frame(c, 'WBC')
  const left = 22
  const right = W - 6
  const top = 10
  const bottom = H - 22
  // Position peaks along the channel axis (0 .. W-1). Real H60 lymph/mono/gran
  // bins fall roughly at these channels; we match the shape, not the voltage.
  const total = input.wbc.neu + input.wbc.lym + input.wbc.mon + input.wbc.eos + input.wbc.bas || 1
  const peaks: Peak[] = [
    { center: 55, width: 14, weight: (input.wbc.lym + input.wbc.bas * 0.3) / total },
    { center: 110, width: 16, weight: (input.wbc.mon + input.wbc.lym * 0.08) / total },
    { center: 185, width: 26, weight: (input.wbc.neu + input.wbc.eos * 0.4) / total }
  ]
  const y = curve(right - left, peaks)
  fillUnder(c, y, top, bottom, left, right, 230, 180, 120)
  // Vertical dashed separators at the H60's lymph/mono and mono/gran cursors.
  for (let dy = 0; dy < bottom - top; dy += 4) {
    c.set(left + 80, top + dy, 110, 130, 170)
    c.set(left + 140, top + dy, 110, 130, 170)
  }
  return encodeBmp(c)
}

/** RBC histogram: a single bell shape centred near the MCV. */
export function paintRbcHistogram(input: HistogramInput): Buffer {
  const W = 240
  const H = 140
  const c = new Canvas(W, H)
  frame(c, 'RBC')
  const left = 22
  const right = W - 6
  const top = 10
  const bottom = H - 22
  // X-axis spans ~50 fL to 150 fL; map MCV + RDW_SD into channel space.
  const plotW = right - left
  const centerCh = Math.max(20, Math.min(plotW - 20, Math.round(((input.rbc.mcv - 50) / 100) * plotW)))
  const widthCh = Math.max(6, Math.min(40, (input.rbc.rdwCv / 100) * input.rbc.mcv * 0.6))
  const y = curve(plotW, [{ center: centerCh, width: widthCh, weight: 1 }])
  fillUnder(c, y, top, bottom, left, right, 220, 120, 130)
  // Reference window 80-100 fL.
  const refLo = left + Math.round(((80 - 50) / 100) * plotW)
  const refHi = left + Math.round(((100 - 50) / 100) * plotW)
  for (let dy = 0; dy < bottom - top; dy += 4) {
    c.set(refLo, top + dy, 120, 150, 180)
    c.set(refHi, top + dy, 120, 150, 180)
  }
  return encodeBmp(c)
}

/** PLT histogram: skewed curve biased towards the smaller platelet sizes. */
export function paintPltHistogram(input: HistogramInput): Buffer {
  const W = 240
  const H = 140
  const c = new Canvas(W, H)
  frame(c, 'PLT')
  const left = 22
  const right = W - 6
  const top = 10
  const bottom = H - 22
  const plotW = right - left
  // X-axis spans 0–30 fL; MPV around 7–12 is typical.
  const centerCh = Math.max(14, Math.min(plotW - 14, Math.round(((input.plt.mpv - 0) / 30) * plotW)))
  const widthCh = Math.max(10, Math.min(40, (input.plt.pdw / 30) * plotW * 0.55))
  const y = curve(plotW, [
    { center: centerCh - 4, width: widthCh * 0.6, weight: 1 },
    { center: centerCh + widthCh * 0.6, width: widthCh * 1.4, weight: 0.45 }
  ])
  // Fade the tail: typical PLT histograms drop off quickly past ~20 fL.
  for (let i = 0; i < plotW; i++) {
    const t = i / plotW
    y[i] *= Math.max(0, 1 - Math.max(0, t - 0.65) * 1.7)
  }
  fillUnder(c, y, top, bottom, left, right, 150, 210, 180)
  return encodeBmp(c)
}

type Dot = { x: number; y: number; jitterX: number; jitterY: number; count: number; color: [number, number, number] }

/**
 * DIFF scattergram: forward scatter (size) vertical, side scatter
 * (complexity/granularity) horizontal. Each cell line is a soft cluster whose
 * population scales with the sample's own absolute count.
 */
export function paintScattergram(input: HistogramInput): Buffer {
  const W = 240
  const H = 180
  const c = new Canvas(W, H)
  c.fill(10, 14, 24)
  // Faint grid.
  for (let x = 30; x < W; x += 30) c.vline(x, 8, H - 10, 26, 32, 48)
  for (let y = 20; y < H - 10; y += 20) c.hline(y, 10, W - 4, 26, 32, 48)
  c.hline(H - 10, 10, W - 4, 90, 108, 140)
  c.vline(10, 8, H - 10, 90, 108, 140)

  const plotLeft = 14
  const plotRight = W - 6
  const plotTop = 12
  const plotBottom = H - 14
  const toX = (xn: number): number => Math.round(plotLeft + xn * (plotRight - plotLeft))
  const toY = (yn: number): number => Math.round(plotBottom - yn * (plotBottom - plotTop))

  // Normalise cluster weights relative to the differential total; a few sparse
  // dots per 1e9/L of cells, so the picture stays readable at very high counts.
  const scale = (abs: number, cap: number): number => Math.max(6, Math.min(cap, Math.round(abs * 180)))
  const dots: Dot[] = [
    { x: 0.22, y: 0.18, jitterX: 0.07, jitterY: 0.07, count: scale(input.wbc.lym, 420), color: [70, 190, 230] },
    { x: 0.46, y: 0.48, jitterX: 0.07, jitterY: 0.08, count: scale(input.wbc.mon, 180), color: [210, 110, 220] },
    { x: 0.70, y: 0.62, jitterX: 0.11, jitterY: 0.12, count: scale(input.wbc.neu, 620), color: [240, 200, 90] },
    { x: 0.82, y: 0.42, jitterX: 0.05, jitterY: 0.08, count: scale(input.wbc.eos, 120), color: [120, 230, 120] },
    { x: 0.12, y: 0.52, jitterX: 0.04, jitterY: 0.05, count: scale(input.wbc.bas, 60), color: [240, 100, 110] }
  ]

  const rng = makeRng(input.seed)
  for (const d of dots) {
    for (let i = 0; i < d.count; i++) {
      const xn = d.x + gauss(rng) * d.jitterX
      const yn = d.y + gauss(rng) * d.jitterY
      const px = toX(Math.max(0, Math.min(1, xn)))
      const py = toY(Math.max(0, Math.min(1, yn)))
      c.blend(px, py, d.color[0], d.color[1], d.color[2], 0.9)
      c.blend(px + 1, py, d.color[0], d.color[1], d.color[2], 0.3)
      c.blend(px, py + 1, d.color[0], d.color[1], d.color[2], 0.3)
    }
  }
  return encodeBmp(c)
}
