/**
 * The live station boards' faces (#171), drawn at runtime on canvases in the
 * look scripts/platform/faces.ts bakes for the idle ones: the platform clock's
 * red seven-segment digits, the train indicator's cream plate over a window of
 * white LEDs, the multiline display board's black panels in khaki rims on blue,
 * and the entrance indicator's rows. Each lit text is kept only where an LED
 * dot is, as coach-displays.ts does for the cab's destination screens.
 *
 * A LiveAtlas is one canvas holding a tile per board, which an atlas material
 * (PlatformKit's atlasMaterial) shows per instance; PlatformKit decides what
 * each tile says (board-rows.ts) and when to redraw.
 */
import { CanvasTexture, SRGBColorSpace, MathUtils } from 'three'
import platformLayout from '../../scripts/platform/layout.json'

const I = platformLayout.INDICATOR
const T = platformLayout.TRAIN_BOARD
const K = platformLayout.CLOCK

const SANS = 'Helvetica, Arial, sans-serif'
const BOLD = `bold ${SANS}`
const MONO = 'bold Menlo, "Courier New", monospace'
const DEVA = '"Kohinoor Devanagari", "Noto Sans Devanagari", Mangal, sans-serif'

/** One canvas, a tile per board, `cols` across; the texture an atlas material shows. */
export class LiveAtlas {
  readonly canvas: HTMLCanvasElement
  readonly ctx: CanvasRenderingContext2D
  readonly texture: CanvasTexture
  readonly cols: number
  readonly rows: number

  constructor(
    readonly tileW: number,
    readonly tileH: number,
    count: number,
  ) {
    this.cols = MathUtils.clamp(count, 1, 4)
    this.rows = Math.max(1, Math.ceil(count / this.cols))
    this.canvas = document.createElement('canvas')
    this.canvas.width = tileW * this.cols
    this.canvas.height = tileH * this.rows
    this.ctx = this.canvas.getContext('2d')!
    this.texture = new CanvasTexture(this.canvas)
    this.texture.flipY = false // glTF's UVs: v down the image, as the baked atlases
    this.texture.colorSpace = SRGBColorSpace
    this.texture.anisotropy = 4
  }

  /** Tile i's top-left corner, in canvas pixels. */
  at(i: number): [number, number] {
    return [(i % this.cols) * this.tileW, Math.floor(i / this.cols) * this.tileH]
  }

  dispose(): void {
    this.texture.dispose()
  }
}

/** A repeating cell of one round dot, `pitch` px (rounded to whole pixels, so it tiles), cached by look. */
const patterns = new Map<string, CanvasPattern>()
function dots(ctx: CanvasRenderingContext2D, pitch: number, color: string, size: number): CanvasPattern {
  const cell = Math.max(2, Math.round(pitch))
  const key = `${cell}|${color}|${size}`
  let p = patterns.get(key)
  if (!p) {
    const c = document.createElement('canvas')
    c.width = c.height = cell
    const g = c.getContext('2d')!
    g.fillStyle = color
    g.beginPath()
    g.arc(cell / 2, cell / 2, cell * size, 0, Math.PI * 2)
    g.fill()
    p = ctx.createPattern(c, 'repeat')!
    patterns.set(key, p)
  }
  return p
}

/** One scratch canvas for lit text, reused: making one per board per redraw stalls a frame. */
let scratch: HTMLCanvasElement | null = null

/** Lit text kept only where a round LED dot is, `pitch` apart, drawn onto ctx at (x, y). */
function leds(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, pitch: number, draw: (c: CanvasRenderingContext2D) => void) {
  scratch ??= document.createElement('canvas')
  const W = Math.max(1, Math.ceil(w))
  const H = Math.max(1, Math.ceil(h))
  if (scratch.width < W) scratch.width = W
  if (scratch.height < H) scratch.height = H
  const c = scratch.getContext('2d')!
  c.globalCompositeOperation = 'source-over'
  c.clearRect(0, 0, W, H)
  draw(c)
  c.globalCompositeOperation = 'destination-in'
  c.fillStyle = dots(c, pitch, '#fff', 0.38)
  c.fillRect(0, 0, W, H)
  c.globalCompositeOperation = 'source-over'
  ctx.drawImage(scratch, 0, 0, W, H, x, y, W, H)
}

/** The unlit dots of an LED panel, faint. */
function darkDots(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, pitch: number, color: string) {
  ctx.save()
  ctx.translate(x, y) // the pattern starts at the panel's corner
  ctx.fillStyle = dots(ctx, pitch, color, 0.36)
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
}

/** Text fitted into `room` px wide (condensed by the canvas when longer). */
function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, font: string, color: string, room: number, align: CanvasTextAlign = 'left') {
  c.font = `${size}px ${font}`
  c.fillStyle = color
  c.textAlign = align
  c.textBaseline = 'middle'
  c.fillText(s, x, y, Math.max(1, room))
}

/** The platform clock: HH:MM in red seven-segment digits on black. */
export function drawClock(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, time: string) {
  const red = `#${K.DIGIT}`
  const SEG: Record<string, string> = { '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg' }
  const dh = h * 0.72
  const dw = dh * 0.52
  const t = dw * 0.17
  const gap = dw * 0.32
  const colon = dw * 0.45
  const total = 4 * dw + 2 * gap + colon
  const y = y0 + (h - dh) / 2
  ctx.save()
  ctx.fillStyle = '#070707'
  ctx.fillRect(x0, y0, w, h)
  const bar = (x: number, yy: number, len: number, horiz: boolean, on: boolean) => {
    ctx.fillStyle = on ? red : '#1d0806'
    ctx.beginPath()
    if (horiz) ctx.roundRect(x + t / 2, yy - t / 2, len - t, t, t / 2)
    else ctx.roundRect(x - t / 2, yy + t / 2, t, len - t, t / 2)
    ctx.fill()
  }
  const digit = (ch: string, x: number) => {
    const half = dh / 2
    const lit = SEG[ch] ?? ''
    ctx.save()
    ctx.transform(1, 0, Math.tan((-6 * Math.PI) / 180), 1, 0, 0) // skewX(-6), as the baked face
    bar(x, y, dw, true, lit.includes('a'))
    bar(x + dw, y, half, false, lit.includes('b'))
    bar(x + dw, y + half, half, false, lit.includes('c'))
    bar(x, y + dh, dw, true, lit.includes('d'))
    bar(x, y + half, half, false, lit.includes('e'))
    bar(x, y, half, false, lit.includes('f'))
    bar(x, y + half, dw, true, lit.includes('g'))
    ctx.restore()
  }
  const [hh, mm] = time.split(':')
  let x = x0 + (w - total) / 2 + h * 0.05
  for (const [i, ch] of [...hh].entries()) digit(ch, x + i * (dw + gap))
  x += 2 * dw + gap
  ctx.fillStyle = red
  for (const f of [0.32, 0.68]) {
    ctx.beginPath()
    ctx.arc(x + colon / 2 - h * 0.05, y + dh * f, t * 0.6, 0, Math.PI * 2)
    ctx.fill()
  }
  x += colon
  for (const [i, ch] of [...mm].entries()) digit(ch, x + i * (dw + gap))
  ctx.restore()
}

/** A train indicator's face: the cream plate, PF and its number, the Hindi headings, a row of white LEDs a train (destination, time, S/F, minutes to go). */
export function drawIndicator(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, n: number, platform: string, rows: string[][]) {
  const plateH = I.HEADER + n * I.ROW + 2 * I.MARGIN
  const k = h / plateH
  const m = I.MARGIN * k
  const head = I.HEADER * k
  const blockW = w * 0.09
  const wx = m + blockW + m * 0.6
  const wy = m + head
  const ww = w - wx - m
  const wh = h - wy - m
  const rowH = wh / n
  const pitch = rowH / 15
  const field = [0.02, 0.27, 0.66, 0.82]
  const heading: [string, number, number][] = [['गंतव्य', 0.1, 0.14], ['समय', 0.42, 0.14], ['गति', 0.7, 0.14], ['मिनट में अपेक्षित', 0.9, 0.2]]
  const ink = `#${I.INK}`
  ctx.save()
  ctx.translate(x0, y0)
  ctx.fillStyle = `#${I.PLATE}`
  ctx.fillRect(0, 0, w, h)
  text(ctx, 'PF', m + blockW / 2, h * 0.36, Math.min(blockW * 0.42, h * 0.26), BOLD, ink, blockW, 'center')
  text(ctx, platform, m + blockW / 2, h * 0.7, Math.min(blockW * 0.5, h * 0.3), BOLD, ink, blockW, 'center')
  for (const [t, f, room] of heading) text(ctx, t, wx + f * ww, m + head * 0.52, head * 0.78, DEVA, ink, ww * room, 'center')
  ctx.fillStyle = '#060707'
  ctx.fillRect(wx, wy, ww, wh)
  darkDots(ctx, wx, wy, ww, wh, pitch, '#141617')
  leds(ctx, wx, wy, ww, wh, pitch, (c) => {
    rows.forEach((r, i) =>
      r.forEach((s, j) => {
        const room = ((field[j + 1] ?? 1) - field[j]) * ww * 0.94
        text(c, s, field[j] * ww, rowH * (i + 0.54), rowH * 0.86, MONO, `#${I.LED}`, room)
      }),
    )
  })
  ctx.restore()
}

/** One field of a train board's row: its text, where it starts (of the panel), and its font. */
export interface BoardField {
  text: string
  at: number
  font?: 'deva'
}

/** The multiline display board: blue bands round ROWS black panels in khaki rims, lit rows of white LEDs. */
export function drawTrainBoard(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, lines: BoardField[][]) {
  const k = h / (T.ROWS * T.ROW + (T.ROWS + 1) * T.BAND)
  const band = T.BAND * k
  const row = T.ROW * k
  const rim = row * 0.14
  const pitch = (row - 2 * rim) / 16
  ctx.save()
  ctx.translate(x0, y0)
  ctx.fillStyle = `#${T.FRAME}`
  ctx.fillRect(0, 0, w, h)
  for (let r = 0; r < T.ROWS; r++) {
    const y = band + r * (row + band)
    const px = band + rim * 1.5
    const pw = w - 2 * band - 3 * rim
    ctx.fillStyle = `#${T.RIM}`
    ctx.fillRect(band, y, w - 2 * band, row)
    ctx.fillStyle = `#${T.PANEL}`
    ctx.fillRect(px, y + rim, pw, row - 2 * rim)
    darkDots(ctx, px, y + rim, pw, row - 2 * rim, pitch, '#24231f')
    const fields = lines[r] ?? []
    if (!fields.length) continue
    leds(ctx, px, y + rim, pw, row - 2 * rim, pitch, (c) => {
      fields.forEach((f, i) => {
        const room = ((fields[i + 1]?.at ?? 1) - f.at) * pw * 0.94
        text(c, f.text, rim * 0.5 + f.at * pw, (row - 2 * rim) * 0.53, (row - 2 * rim) * 0.86, f.font === 'deva' ? DEVA : BOLD, `#${T.LED}`, room)
      })
    })
  }
  ctx.restore()
}

/** The entrance indicator: a blue heading, the columns' labels, a row of amber LEDs a train (platform, time, destination, S/F, coaches). */
export function drawEntrance(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, rows: string[][]) {
  const head = h * 0.16
  const labels = h * 0.09
  const n = 6
  const rowH = (h - head - labels - 8) / n
  const cols: [string, number, CanvasTextAlign][] = [['PF', 0.07, 'center'], ['TIME', 0.22, 'center'], ['DESTINATION', 0.5, 'center'], ['F/S', 0.8, 'center'], ['CARS', 0.93, 'center']]
  const starts = [0.02, 0.13, 0.32, 0.74, 0.87]
  ctx.save()
  ctx.translate(x0, y0)
  ctx.fillStyle = '#0b0c0d'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#1f4fa0'
  ctx.fillRect(0, 0, w, head)
  text(ctx, 'गाड्यांची माहिती', w * 0.3, head / 2, head * 0.6, DEVA, '#ffffff', w * 0.5, 'center')
  text(ctx, 'TRAIN INFORMATION', w * 0.76, head / 2, head * 0.5, BOLD, '#ffffff', w * 0.4, 'center')
  for (const [t, x, a] of cols) text(ctx, t, w * x, head + labels / 2 + 2, labels * 0.7, BOLD, '#e0b020', w * 0.2, a)
  for (let r = 0; r < n; r++) {
    const y = head + labels + 6 + r * rowH
    ctx.fillStyle = '#161819'
    ctx.fillRect(6, y, w - 12, rowH - 4)
    darkDots(ctx, 6, y, w - 12, rowH - 4, 6, '#2a2d2f')
    const cells = rows[r]
    if (!cells) continue
    leds(ctx, 6, y, w - 12, rowH - 4, 6, (c) => {
      cells.forEach((s, j) => {
        const room = ((starts[j + 1] ?? 1) - starts[j]) * (w - 12) * 0.94
        text(c, s, starts[j] * (w - 12), (rowH - 4) * 0.55, (rowH - 4) * 0.82, BOLD, '#ffb326', room)
      })
    })
  }
  ctx.restore()
}
