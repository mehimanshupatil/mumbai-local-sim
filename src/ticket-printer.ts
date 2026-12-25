/**
 * Prints the follow ticket (FollowTicket.tsx) the way a UTS counter does: an
 * Epson EX-1000 class 80-column impact dot-matrix printer, used for its first
 * 40 columns, a black fabric ribbon, on pre-printed roll stationery torn off
 * against a manual cutting edge.
 *
 * Each line is drawn as ink dots on a canvas: Latin from the ROM font
 * (dot-font.ts), Devanagari rasterised from the system font onto the same grid.
 * Then the print runs as the machine's does: the pre-printed band feeds out,
 * each line is struck at the slot by a head crossing it at 300 characters a
 * second (both ways, as the EX-1000 prints draft), the paper jerks up a line,
 * and at the end the ticket is fed past the cutting edge and torn off.
 */
import { CELL_COLS, rasterizeLatin, type DotRaster } from './dot-font'

/** UTS prints in the first 40 columns of the 80-column carriage. */
export const COLUMNS = 40
/** The EX-1000's draft speed, characters a second. */
const CPS = 300
/** One dot, in CSS px: 40 columns fill the ticket's print width. */
const PITCH = 1.38
/** Black fabric ribbon. */
const INK = '26, 26, 29'
const DEVA_FONT = '600 12px "Kohinoor Devanagari", "Noto Sans Devanagari", "Mangal", sans-serif'

export interface TicketLine {
  text: string
  /** Devanagari, rasterised from the system font rather than the ROM font. */
  deva?: boolean
  /** Epson's double-width mode (ESC W): each column struck twice as wide, the same height. */
  wide?: boolean
  /** A little space above, between the ticket's blocks. */
  gap?: boolean
}

/** Left and right fields padded to the 40-column line, as the ticket lays them out. */
export function padLine(left: string, right: string, width = COLUMNS): string {
  return (left + ' '.repeat(Math.max(1, width - left.length - right.length)) + right).slice(0, width)
}

function rasterizeDeva(text: string): DotRaster {
  const c = document.createElement('canvas')
  const x = c.getContext('2d', { willReadFrequently: true })!
  const rows = 15
  x.font = DEVA_FONT
  c.width = Math.max(1, Math.ceil(x.measureText(text).width) + 1)
  c.height = rows
  x.font = DEVA_FONT
  x.fillText(text, 0, 12)
  const d = x.getImageData(0, 0, c.width, rows).data
  const lit: [number, number][] = []
  for (let y = 0; y < rows; y++) for (let i = 0; i < c.width; i++) if (d[(y * c.width + i) * 4 + 3] > 110) lit.push([i, y])
  return { cols: c.width, rows, lit }
}

const DPR = Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, 2)

/** One printed line: a canvas of ink dots, still hidden until the head crosses it. */
function dotLine(line: TicketLine): HTMLCanvasElement {
  const r = line.deva ? rasterizeDeva(line.text) : rasterizeLatin(line.text)
  const pitch = PITCH * (line.deva ? 1.15 : 1)
  const px = pitch * (line.wide ? 2 : 1)
  const w = (r.cols + 1) * px
  const h = r.rows * pitch
  const cv = document.createElement('canvas')
  cv.width = Math.ceil(w * DPR)
  cv.height = Math.ceil(h * DPR)
  cv.style.width = `${w}px`
  cv.style.height = `${h}px`
  cv.className = line.gap ? 'ticket-line ticket-line-gap' : 'ticket-line'
  cv.setAttribute('aria-hidden', 'true')
  // What the head has to cross: characters, a double-width one counting twice.
  cv.dataset.chars = String((line.deva ? Math.ceil(r.cols / CELL_COLS) : line.text.length) * (line.wide ? 2 : 1))
  const g = cv.getContext('2d')!
  g.scale(DPR, DPR)
  g.filter = 'blur(0.3px)' // a fabric ribbon's dots are soft-edged, never crisp
  // Seeded from the text, so the same line always comes out the same.
  let seed = [...line.text].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7)
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  // Emphasised: each dot struck twice, half a dot apart. The ribbon inks
  // unevenly and the pins land a hair off true, so no two dots are alike.
  const strikes = line.wide ? [0, 0.5, 1, 1.5] : [0, 0.5]
  for (const [i, y] of r.lit) {
    for (const s of strikes) {
      g.fillStyle = `rgba(${INK}, ${(0.62 + rnd() * 0.3) * (s % 1 ? 0.75 : 1)})`
      const jx = (rnd() - 0.5) * 0.18 * pitch
      const jy = (rnd() - 0.5) * 0.18 * pitch
      g.beginPath()
      g.arc(i * px + s * pitch + pitch / 2 + jx, y * pitch + pitch / 2 + jy, pitch * 0.5, 0, Math.PI * 2)
      g.fill()
    }
  }
  return cv
}

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** The head crosses a line a character at a time at 300 cps; odd lines it crosses right to left. */
function strike(cv: HTMLCanvasElement, backwards: boolean): Promise<void> {
  if (reducedMotion()) {
    cv.classList.add('ticket-line-done')
    return Promise.resolve()
  }
  const chars = Math.max(1, Number(cv.dataset.chars))
  return cv
    .animate([{ clipPath: backwards ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], {
      duration: Math.max(16, (chars / CPS) * 1000),
      easing: `steps(${chars}, end)`,
      fill: 'forwards',
    })
    .finished.then(
      () => void cv.classList.add('ticket-line-done'),
      () => undefined,
    )
}

/** Torn against the cutting edge: a ragged foot, different every tear. */
function tornEdge(w: number, h: number): string {
  const pts = ['0 0', `${w}px 0`]
  for (let x = w; x >= 0; x -= 3 + Math.random() * 4) pts.push(`${x.toFixed(1)}px ${(h - Math.random() * 3.5).toFixed(1)}px`)
  return `polygon(${pts.join(', ')})`
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface Printer {
  /** Strike again any line whose text changed, once the ticket is out. */
  update(lines: TicketLine[]): void
  cancel(): void
}

/**
 * Print a ticket: `ticket` is the paper, its `head` (band, series box,
 * stock number) already on it as the roll's pre-printed stock, and the lines
 * are printed into `print` below it.
 */
export function printTicket(ticket: HTMLElement, band: HTMLElement, print: HTMLElement, lines: TicketLine[]): Printer {
  let cancelled = false
  let done = false
  ticket.getAnimations().forEach((a) => a.cancel())
  ticket.style.clipPath = ''
  ticket.classList.remove('ticket-feed', 'ticket-feed-slow')
  const texts = lines.map((l) => l.text)
  const canvases = lines.map(dotLine)
  print.replaceChildren(...canvases)

  const height = ticket.offsetHeight
  const shownTo = (el: Element) => el.getBoundingClientRect().bottom - ticket.getBoundingClientRect().top
  const feed = (shown: number, speed?: 'ticket-feed' | 'ticket-feed-slow') => {
    ticket.classList.remove('ticket-feed', 'ticket-feed-slow')
    if (speed) ticket.classList.add(speed)
    ticket.style.transform = `translateY(${Math.max(0, height - shown)}px)`
  }

  const run = async () => {
    if (reducedMotion()) {
      feed(height)
      canvases.forEach((c) => c.classList.add('ticket-line-done'))
      done = true
      return
    }
    feed(0)
    await wait(30)
    // The band is pre-printed: it comes out in one feed, then each line is struck at the slot.
    feed(shownTo(band) + 4, 'ticket-feed-slow')
    await wait(300)
    for (const [k, cv] of canvases.entries()) {
      if (cancelled) return
      feed(shownTo(cv) + 3, 'ticket-feed')
      await wait(70)
      await strike(cv, k % 2 === 1)
    }
    if (cancelled) return
    // Feed the foot past the cutting edge, then tear it off: a short pull up and aside.
    feed(height, 'ticket-feed-slow')
    await wait(300)
    if (cancelled) return
    ticket.style.clipPath = tornEdge(ticket.offsetWidth, ticket.offsetHeight)
    ticket.animate(
      [
        { transform: 'translate(0, 0) rotate(0)' },
        { transform: 'translate(-3px, -6px) rotate(-1.2deg)', offset: 0.35 },
        { transform: 'translate(0, -2px) rotate(-0.4deg)' },
      ],
      { duration: 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' },
    )
    done = true
  }
  void run()

  return {
    update(next) {
      if (!done || cancelled) return
      next.forEach((line, k) => {
        if (line.text === texts[k] || !canvases[k]) return
        texts[k] = line.text
        const cv = dotLine(line)
        canvases[k].replaceWith(cv)
        canvases[k] = cv
        void strike(cv, k % 2 === 1)
      })
    },
    cancel() {
      cancelled = true
    },
  }
}
