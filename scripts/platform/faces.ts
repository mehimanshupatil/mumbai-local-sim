/**
 * The faces of the platform signs, drawn as SVG in our own lettering and
 * rendered by Chromium (playwright-core), which shapes the Devanagari with
 * the system's Kohinoor Devanagari (macOS), as the coach's signs are. One
 * atlas per kind of sign, a tile per Station (or per platform number):
 *
 *   board.png       the principal name board, the newer kind: Marathi on top,
 *                   Hindi and English side by side under it, black on yellow
 *   classic.png     the classic one: the three names one above another
 *   canopy.png      the board on a roof's end: Hindi and Marathi, English under
 *   secondary.png   the secondary board, the same three names smaller
 *   roundel.png     the tertiary board: white, Marathi over a red ring,
 *                   Hindi in white on the blue band through it, English
 *                   arched under it
 *   numbers.png     the platform-number boards: white figures on lit blue;
 *                   an island's two numbers either side of a rule, a tile for
 *                   each order (each face reads its own left and right)
 *   indicator1.png, indicator2.png  a sample of the train indicator's face,
 *                   one row and two, for the kit's preview (the sim writes the
 *                   real ones)
 *   clock.png       a sample of the platform clock's face (the sim sets the time)
 *   indicator1Idle.png, indicator2Idle.png, trainBoardIdle.png  the same,
 *                   idle, as the sim shows them until the timetable lights them:
 *                   each indicator's plate a tile a platform number
 *   trainBoard.png  a sample of the multiline display board: a train and its
 *                   halts, in Marathi and Hindi one side, English the other
 *   floor-edge.png  the floor in from a platform's edge (FLOOR), repeating along it
 *   faces.json      the tile grid, which tile is each Station's (stations), and each
 *                   number board's tile by its label (labels)
 *
 * Usage: tsx scripts/platform/faces.ts <out dir>
 * The layouts follow layout.json (the standards it names); the lettering is ours.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { decodeContext } from '../../src/data/context'
import type { NetworkData } from '../../src/data/network-types'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const out = path.resolve(process.argv[2] ?? path.join(root, 'public/models/platform'))
mkdirSync(out, { recursive: true })
const L = JSON.parse(readFileSync(path.join(here, 'layout.json'), 'utf8'))
const network: NetworkData = JSON.parse(readFileSync(path.join(root, 'src/data/western.json'), 'utf8'))
const stations = network.stations

const LATIN = `font-family="Arial, Helvetica, sans-serif" font-weight="bold"`
const DEVA = `font-family="Kohinoor Devanagari, Devanagari Sangam MN, sans-serif" font-weight="600"`
const YELLOW = '#ffe100'
const INK = '#111214'
const BLUE = '#0a3a9c' // the standard's CMYK 100-75-2-18, a little deeper as printed
const RED = '#e3141c'
const SIGN_BLUE = '#2459b8' // the number boards' lit blue, lighter than the roundel's band
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** Text that shrinks to fit a width, as a sign writer would condense it. */
const fit = (x: number, y: number, size: number, maxW: number, s: string, font: string, fill: string) =>
  `<text x="${x}" y="${y}" font-size="${size}" ${font} fill="${fill}" text-anchor="middle" dominant-baseline="central" ` +
  `textLength="${maxW}" lengthAdjust="spacingAndGlyphs" data-fit="1">${esc(s)}</text>`

// ---------------------------------------------------------------- the boards

interface Atlas { name: string; tileW: number; tileH: number; cols: number; tiles: string[] }

function atlasSvg(a: Atlas) {
  const rows = Math.ceil(a.tiles.length / a.cols)
  const W = a.tileW * a.cols
  const H = a.tileH * rows
  const body = a.tiles.map((t, i) => `<g transform="translate(${(i % a.cols) * a.tileW},${Math.floor(i / a.cols) * a.tileH})">${t}</g>`).join('')
  return { W, H, rows, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>` }
}

/** The newer principal board: Marathi on the top line, Hindi and English side
 *  by side under it, black on the standard's yellow. */
function board(s: (typeof stations)[number], w: number, h: number) {
  const pad = w * 0.05
  const half = (w - 3 * pad) / 2
  return (
    `<rect width="${w}" height="${h}" fill="${YELLOW}"/>` +
    fit(w / 2, h * 0.3, h * 0.34, w - 2 * pad, s.nameMr, DEVA, INK) +
    fit(pad + half / 2, h * 0.7, h * 0.34, half, s.nameHi, DEVA, INK) +
    fit(w - pad - half / 2, h * 0.71, h * 0.3, half, s.name.toUpperCase(), LATIN, INK)
  )
}

/** The board on the roof's end: the tile is the outline's bounding box, the
 *  names in its rectangle under the eaves (the bottom RECT of it), the peak
 *  above left plain: Hindi and Marathi side by side, English under them, black
 *  on deep yellow. */
function canopyBoard(s: (typeof stations)[number], w: number, h: number) {
  const r = h * CANOPY_RECT
  const y0 = h - r
  const pad = w * 0.04
  const half = (w - 3 * pad) / 2
  return (
    `<rect width="${w}" height="${h}" fill="#f2b705"/>` +
    fit(pad + half / 2, y0 + r * 0.33, r * 0.5, half * 0.9, s.nameHi, DEVA, INK) +
    fit(w - pad - half / 2, y0 + r * 0.33, r * 0.5, half * 0.9, s.nameMr, DEVA, INK) +
    fit(w / 2, y0 + r * 0.76, r * 0.36, w * 0.7, s.name.toUpperCase(), LATIN, INK)
  )
}

/** The classic principal board (and the secondary): the three names one above another. */
function classic(s: (typeof stations)[number], w: number, h: number) {
  const pad = w * 0.05
  const line = h / 3
  return (
    `<rect width="${w}" height="${h}" fill="${YELLOW}"/>` +
    fit(w / 2, line * 0.55, line * 0.62, w - 2 * pad, s.nameMr, DEVA, INK) +
    fit(w / 2, line * 1.5, line * 0.62, w - 2 * pad, s.nameHi, DEVA, INK) +
    fit(w / 2, line * 2.45, line * 0.56, w - 2 * pad, s.name.toUpperCase(), LATIN, INK)
  )
}

/** The roundel: a square tile whose diamond is the board; drawn upright, the
 *  sim's UVs turn the square onto its corner. */
function roundel(s: (typeof stations)[number], n: number) {
  const R = L.ROUNDEL
  const diag = R.SIZE * Math.SQRT2 // the board's width across, corner to corner
  const k = n / diag // px per metre, across the diamond
  const c = n / 2
  const ro = (0.36 / 2) * k
  const ri = (0.24 / 2) * k
  const bw = 0.72 * k
  const bh = 0.12 * k
  const ring = ro - ri
  const arc = (r: number, up: boolean) =>
    up ? `M ${c - r} ${c} A ${r} ${r} 0 0 1 ${c + r} ${c}` : `M ${c - r} ${c} A ${r} ${r} 0 0 0 ${c + r} ${c}`
  const id = s.id
  // Under the ring, larger than the band's name and on a wider arc than the
  // ring's own, as painted: a long name condensed to about 120 degrees.
  const below = ro + 0.1 * k
  const arched = (pathId: string, d: string, text: string, size: number, font: string, r: number) =>
    `<path id="${pathId}" d="${d}" fill="none"/>` +
    `<text font-size="${size}" ${font} fill="${INK}" text-anchor="middle"><textPath href="#${pathId}" startOffset="50%" ` +
    `data-arc="${r * 2.1}">${esc(text)}</textPath></text>`
  // The square, turned 45 degrees about its middle, fills the tile corner to corner.
  return (
    `<g transform="rotate(-45 ${c} ${c}) translate(${c} ${c}) scale(${Math.SQRT1_2}) translate(${-c} ${-c})">` +
    `<rect width="${n}" height="${n}" fill="#f4f4f1"/><rect x="2" y="2" width="${n - 4}" height="${n - 4}" fill="none" stroke="#9a9a96" stroke-width="3"/></g>` +
    `<circle cx="${c}" cy="${c}" r="${(ro + ri) / 2}" fill="none" stroke="${RED}" stroke-width="${ring}"/>` +
    `<rect x="${c - bw / 2}" y="${c - bh / 2}" width="${bw}" height="${bh}" fill="${BLUE}"/>` +
    fit(c, c + bh * 0.04, bh * 0.66, bw * 0.8, s.nameHi, DEVA, '#ffffff') +
    // Straight: set on a curve, Devanagari's headline breaks between the glyphs.
    // Low over the ring, where the diamond is wide enough: its half-width at
    // height h over the middle is half the diagonal less h.
    fit(c, c - 0.225 * k, 0.088 * k, 0.32 * k, s.nameMr, DEVA, INK) +
    arched(`b${id}`, arc(below, false), s.name.toUpperCase(), 0.08 * k, LATIN, below)
  )
}

/** A platform-number board: one number, or an island's two either side of a rule. */
function number(label: string, n: number) {
  const parts = label.split('|')
  // A lit box, medium blue, a white rule inset round it with rounded corners.
  const bg = `<rect width="${n}" height="${n}" fill="${SIGN_BLUE}"/><rect x="${n * 0.08}" y="${n * 0.08}" width="${n * 0.84}" height="${n * 0.84}" rx="${n * 0.06}" fill="none" stroke="#ffffff" stroke-width="${n * 0.03}"/>`
  if (parts.length === 1) return bg + fit(n / 2, n * 0.52, n * 0.56, n * (label.length > 1 ? 0.62 : 0.34), label, LATIN, '#ffffff')
  return (
    bg +
    `<rect x="${n / 2 - n * 0.008}" y="${n * 0.18}" width="${n * 0.016}" height="${n * 0.64}" fill="#ffffff"/>` +
    fit(n * 0.27, n * 0.53, n * 0.44, n * (parts[0].length > 1 ? 0.36 : 0.2), parts[0], LATIN, '#ffffff') +
    fit(n * 0.73, n * 0.53, n * 0.44, n * (parts[1].length > 1 ? 0.36 : 0.2), parts[1], LATIN, '#ffffff')
  )
}

// The numbers OSM gives Western platforms ("2;3", "4,5", "4 - 5": an island's two).
const ctx = decodeContext(new Uint8Array(readFileSync(path.join(root, 'public/context/railway.pbf'))))
const labels = new Set<string>()
for (const f of ctx.features) {
  const p = f.properties
  if (!(p.railway === 'platform' || p.public_transport === 'platform') || !p.ref) continue
  const nums = String(p.ref).split(/\s*[;,/]\s*|\s+-\s+/).filter(Boolean).slice(0, 2)
  if (nums.length === 1) labels.add(nums[0])
  else {
    labels.add(`${nums[0]}|${nums[1]}`)
    labels.add(`${nums[1]}|${nums[0]}`)
  }
}
// Every single number up to the most any station has, for platforms OSM leaves unnumbered.
for (let i = 1; i <= 10; i++) labels.add(String(i))
const numberLabels = [...labels].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))

/** A sample of the train indicator's face, for the kit's preview only (the sim
 *  writes its own): the cream plate, the platform's number in a blue block at
 *  its left, the blue Hindi headings over each field, and the black window of
 *  white LEDs, a train a row, each lit dot a disc. w x h px for the plate. */
function indicator(platform: string, n: number, rows: string[][], w: number, h: number, id: string) {
  const I = L.INDICATOR
  const plateH = I.HEADER + n * I.ROW + 2 * I.MARGIN
  const k = h / plateH // px per metre
  const m = I.MARGIN * k
  const head = I.HEADER * k
  const blockW = w * 0.09
  const wx = m + blockW + m * 0.6 // the LED window
  const wy = m + head
  const ww = w - wx - m
  const wh = h - wy - m
  const rowH = wh / n
  const pitch = rowH / 15 // 15 dots a row, as the boards have
  const field = [0.02, 0.27, 0.66, 0.82] // where each field starts, of the window
  const heading = [['गंतव्य', 0.1], ['समय', 0.42], ['गति', 0.7], ['मिनट में अपेक्षित', 0.9]] as const
  const ink = `#${I.INK}`
  const led = rows
    .map((r, i) =>
      r
        .map((t, j) => `<text x="${wx + field[j] * ww}" y="${wy + rowH * (i + 0.54)}" font-size="${rowH * 0.86}" font-family="Menlo, Courier New, monospace" font-weight="bold" fill="#${I.LED}" dominant-baseline="central">${esc(t)}</text>`)
        .join(''),
    )
    .join('')
  return (
    `<defs><pattern id="d${id}" x="${wx}" y="${wy}" width="${pitch}" height="${pitch}" patternUnits="userSpaceOnUse"><circle cx="${pitch / 2}" cy="${pitch / 2}" r="${pitch * 0.38}" fill="#fff"/></pattern>` +
    `<mask id="m${id}"><rect width="${w}" height="${h}" fill="url(#d${id})"/></mask></defs>` +
    `<rect width="${w}" height="${h}" fill="#${I.PLATE}"/>` +
    `<text x="${m + blockW / 2}" y="${h * 0.36}" font-size="${Math.min(blockW * 0.42, h * 0.26)}" ${LATIN} fill="${ink}" text-anchor="middle" dominant-baseline="central">PF</text>` +
    `<text x="${m + blockW / 2}" y="${h * 0.7}" font-size="${Math.min(blockW * 0.5, h * 0.3)}" ${LATIN} fill="${ink}" text-anchor="middle" dominant-baseline="central">${esc(platform)}</text>` +
    heading.map(([t, f]) => fit(wx + f * ww, m + head * 0.52, head * 0.78, ww * (f === 0.9 ? 0.2 : 0.14), t, DEVA, ink)).join('') +
    `<rect x="${wx}" y="${wy}" width="${ww}" height="${wh}" fill="#060707"/>` +
    `<g mask="url(#m${id})">${led}</g>`
  )
}

/** A sample of the multiline display board's face, for the kit's preview only:
 *  bright blue bands round ROWS modules, each a khaki rim round a black dot
 *  panel; lit, a train in the first row and the stations it halts at under it. */
function trainBoard(lines: { text: string; at: number; font: string }[][], w: number, h: number, id: string) {
  const T = L.TRAIN_BOARD
  const k = h / (T.ROWS * T.ROW + (T.ROWS + 1) * T.BAND)
  const band = T.BAND * k
  const row = T.ROW * k
  const rim = row * 0.14
  const pitch = (row - 2 * rim) / 16 // 16 dots a row
  let out = `<defs><pattern id="t${id}" width="${pitch}" height="${pitch}" patternUnits="userSpaceOnUse"><circle cx="${pitch / 2}" cy="${pitch / 2}" r="${pitch * 0.36}" fill="#fff"/></pattern>` +
    `<mask id="n${id}"><rect width="${w}" height="${h}" fill="url(#t${id})"/></mask></defs>` +
    `<rect width="${w}" height="${h}" fill="#${T.FRAME}"/>`
  let lit = ''
  for (let r = 0; r < T.ROWS; r++) {
    const y = band + r * (row + band)
    out += `<rect x="${band}" y="${y}" width="${w - 2 * band}" height="${row}" fill="#${T.RIM}"/>` +
      `<rect x="${band + rim * 1.5}" y="${y + rim}" width="${w - 2 * band - 3 * rim}" height="${row - 2 * rim}" fill="#${T.PANEL}"/>` +
      // the dark dots of an unlit panel
      `<rect x="${band + rim * 1.5}" y="${y + rim}" width="${w - 2 * band - 3 * rim}" height="${row - 2 * rim}" fill="#24231f" mask="url(#n${id})"/>`
    // Each field from its start to the next one's (or the panel's end), condensed to fit.
    const pw = w - 2 * band - 4 * rim
    const fields = lines[r] ?? []
    fields.forEach((l, i) => {
      const room = ((fields[i + 1]?.at ?? 1) - l.at) * pw * 0.94
      lit += `<text x="${band + rim * 2 + l.at * pw}" y="${y + row * 0.53}" font-size="${(row - 2 * rim) * 0.86}" ${l.font} fill="#${T.LED}" dominant-baseline="central" textLength="${room}" lengthAdjust="spacingAndGlyphs" data-fit="1">${esc(l.text)}</text>`
    })
  }
  return out + `<g mask="url(#n${id})">${lit}</g>`
}

/** A sample of the platform clock's face, for the kit's preview only (the sim
 *  sets the time): red seven-segment digits, HH:MM, on black. */
function clockFace(time: string, w: number, h: number) {
  const K = L.CLOCK
  const red = `#${K.DIGIT}`
  // Which segments each figure lights: a top, b top right, c bottom right,
  // d bottom, e bottom left, f top left, g middle.
  const SEG: Record<string, string> = { '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg' }
  const dh = h * 0.72
  const dw = dh * 0.52
  const t = dw * 0.17 // a segment's thickness
  const gap = dw * 0.32
  const colon = dw * 0.45
  const total = 4 * dw + 2 * gap + colon
  let x = (w - total) / 2
  const y = (h - dh) / 2
  const slant = `skewX(-6)`
  let out = `<rect width="${w}" height="${h}" fill="#070707"/>`
  const digit = (ch: string, x0: number) => {
    const half = dh / 2
    const bar = (x1: number, y1: number, len: number, horiz: boolean) =>
      horiz ? `<rect x="${x1 + t / 2}" y="${y1 - t / 2}" width="${len - t}" height="${t}" rx="${t / 2}"/>` : `<rect x="${x1 - t / 2}" y="${y1 + t / 2}" width="${t}" height="${len - t}" rx="${t / 2}"/>`
    const segs: Record<string, string> = {
      a: bar(x0, y, dw, true), b: bar(x0 + dw, y, half, false), c: bar(x0 + dw, y + half, half, false),
      d: bar(x0, y + dh, dw, true), e: bar(x0, y + half, half, false), f: bar(x0, y, half, false), g: bar(x0, y + half, dw, true),
    }
    return Object.entries(segs).map(([k, v]) => v.replace('<rect', `<rect fill="${SEG[ch].includes(k) ? red : '#1d0806'}"`)).join('')
  }
  const [hh, mm] = time.split(':')
  for (const [i, ch] of [...hh].entries()) out += `<g transform="${slant}">${digit(ch, x + i * (dw + gap) + h * 0.05)}</g>`
  x += 2 * dw + gap
  out += `<circle cx="${x + colon / 2}" cy="${y + dh * 0.32}" r="${t * 0.6}" fill="${red}"/><circle cx="${x + colon / 2}" cy="${y + dh * 0.68}" r="${t * 0.6}" fill="${red}"/>`
  x += colon
  for (const [i, ch] of [...mm].entries()) out += `<g transform="${slant}">${digit(ch, x + i * (dw + gap) + h * 0.05)}</g>`
  return out
}

/** The floor in from a platform's edge, one REPEAT long: the edge at the left
 *  (x = 0), the platform's inside at the right, along the platform downward.
 *  Yellow edge line, anti-slip tiles with raised dots, plain concrete, the
 *  tactile strip (bars along the platform), plain concrete. Tiles seamlessly
 *  top to bottom. */
function floorEdge() {
  const F = L.FLOOR
  const k = F.PX_PER_M
  const w = Math.round(F.BAND * k)
  const h = Math.round(F.REPEAT * k)
  const x1 = F.EDGE_LINE * k
  const x2 = x1 + F.TILES * k
  const x3 = x2 + F.PLAIN * k
  const x4 = x3 + F.TACTILE * k
  const tile = F.TILE * k
  const dot = tile / 8
  let out = `<defs><pattern id="dots" width="${dot}" height="${dot}" patternUnits="userSpaceOnUse"><circle cx="${dot / 2}" cy="${dot / 2}" r="${dot * 0.22}" fill="#8f8d88"/></pattern>` +
    `<pattern id="bars" x="${x3}" width="${(F.TACTILE * k) / 4}" height="${tile / 2}" patternUnits="userSpaceOnUse"><rect x="${(F.TACTILE * k) / 16}" y="${tile * 0.06}" width="${(F.TACTILE * k) / 8}" height="${tile * 0.38}" rx="${(F.TACTILE * k) / 16}" fill="#c99d10"/><rect x="${(F.TACTILE * k) / 16}" y="${tile * 0.06}" width="${(F.TACTILE * k) / 16}" height="${tile * 0.38}" rx="${(F.TACTILE * k) / 32}" fill="#f0c83a"/></pattern>` +
    `<filter id="worn" filterUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="7" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.25"/></filter></defs>` +
    `<rect width="${w}" height="${h}" fill="#${F.CONCRETE}"/>` +
    `<rect x="${x1}" width="${x2 - x1}" height="${h}" fill="#${F.TILE_GREY}"/><rect x="${x1}" width="${x2 - x1}" height="${h}" fill="url(#dots)"/>`
  for (let x = x1; x <= x2 + 0.5; x += tile) out += `<rect x="${x - 1}" width="2" height="${h}" fill="#7d7b76"/>`
  for (let y = 0; y < h; y += tile) out += `<rect x="${x1}" y="${y - 1}" width="${x2 - x1}" height="2" fill="#7d7b76"/>`
  out += `<rect width="${x1}" height="${h}" fill="#${F.YELLOW}"/>` +
    `<rect x="${x3}" width="${x4 - x3}" height="${h}" fill="#${F.YELLOW}"/><rect x="${x3}" width="${x4 - x3}" height="${h}" fill="url(#bars)"/>`
  for (let y = 0; y < h; y += tile) out += `<rect x="${x3}" y="${y - 1}" width="${x4 - x3}" height="2" fill="#a98612"/>`
  // Wear: darker patches over the concrete and tiles, the same top and bottom.
  out += `<rect width="${w}" height="${h}" filter="url(#worn)" fill="#3d3a35" opacity="0.13"/>`
  return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${out}</svg>` }
}

// The roof-end board's face: the outline's bounding box, for the roof's nominal
// width (the sim stretches both), and the share of it under the eaves.
const CB = L.CANOPY_BOARD
const canopyRise = L.CANOPY.RIDGE + L.CANOPY.RIB_HEIGHT + CB.OVER_ROOF - (L.CANOPY.EAVES - CB.BELOW_EAVES)
const CANOPY_RECT = (CB.BELOW_EAVES + L.CANOPY.RIB_HEIGHT + CB.OVER_ROOF) / canopyRise
const CANOPY_H = Math.round((1024 * canopyRise) / Math.cos((CB.TILT * Math.PI) / 180) / L.CANOPY.WIDTH)
const BW = L.NAME_BOARD.WIDTH / L.NAME_BOARD.HEIGHT
const CW = L.NAME_BOARD_CLASSIC.WIDTH / L.NAME_BOARD_CLASSIC.HEIGHT
const SW = L.SECONDARY_BOARD.WIDTH / L.SECONDARY_BOARD.HEIGHT
const atlases: Atlas[] = [
  { name: 'board', tileW: 512, tileH: Math.round(512 / BW), cols: 4, tiles: stations.map((s) => board(s, 512, Math.round(512 / BW))) },
  { name: 'classic', tileW: 512, tileH: Math.round(512 / CW), cols: 4, tiles: stations.map((s) => classic(s, 512, Math.round(512 / CW))) },
  { name: 'canopy', tileW: 1024, tileH: CANOPY_H, cols: 2, tiles: stations.map((s) => canopyBoard(s, 1024, CANOPY_H)) },
  { name: 'secondary', tileW: 256, tileH: Math.round(256 / SW), cols: 8, tiles: stations.map((s) => classic(s, 256, Math.round(256 / SW))) },
  { name: 'roundel', tileW: 256, tileH: 256, cols: 8, tiles: stations.map((s) => roundel(s, 256)) },
  { name: 'numbers', tileW: 128, tileH: 128, cols: 8, tiles: numberLabels.map((l) => number(l, 128)) },
  { name: 'clock', tileW: 512, tileH: Math.round((512 * (L.CLOCK.HEIGHT - 0.06)) / (L.CLOCK.WIDTH - 0.06)), cols: 1, tiles: [clockFace('08:42', 512, Math.round((512 * (L.CLOCK.HEIGHT - 0.06)) / (L.CLOCK.WIDTH - 0.06)))] },
  // Idle, as the sim shows them until the timetable lights them: each
  // indicator's plate with its platform's number and a dark window, a tile a
  // number; the train board with every row dark.
  ...[1, 2].map((n) => {
    const I = L.INDICATOR
    const h = Math.round((512 * (I.HEADER + n * I.ROW + 2 * I.MARGIN)) / (I.WIDTH - 2 * I.EDGE))
    const singles = numberLabels.filter((l) => !l.includes('|'))
    return { name: `indicator${n}Idle`, tileW: 512, tileH: h, cols: 4, tiles: singles.map((l, i) => indicator(l, n, [], 512, h, `i${n}${i}`)) }
  }),
  ...(() => {
    const T = L.TRAIN_BOARD
    const h = Math.round((512 * (T.ROWS * T.ROW + (T.ROWS + 1) * T.BAND)) / T.WIDTH)
    return [{ name: 'trainBoardIdle', tileW: 512, tileH: h, cols: 1, tiles: [trainBoard([], 512, h, 'idle')] }]
  })(),
  // Made-up trains: the front in Marathi and Hindi, the back in English, as the
  // boards take turns.
  ...(() => {
    const T = L.TRAIN_BOARD
    const h = Math.round((1024 * (T.ROWS * T.ROW + (T.ROWS + 1) * T.BAND)) / T.WIDTH)
    const mono = `font-family="Menlo, Courier New, monospace" font-weight="bold"`
    const d = (text: string, at: number) => ({ text, at, font: DEVA })
    const e = (text: string, at: number) => ({ text, at, font: mono })
    const front = [[d('विरार', 0), e('08:42', 0.16), d('धीमी लोकल', 0.31), d('12 डब्बे', 0.5), d('सर्व स्थानकांवर थांबेल', 0.64)]]
    const back = [[e('VIRAR', 0), e('08:42', 0.18), e('FAST', 0.36), e('12 CAR', 0.5), e('WILL HALT AT', 0.68)], [e('BORIVALI', 0), e('BHAYANDAR', 0.36)], [e('VASAI ROAD', 0), e('VIRAR', 0.36)]]
    return [{ name: 'trainBoard', tileW: 1024, tileH: h, cols: 2, tiles: [trainBoard(front, 1024, h, 'f'), trainBoard(back, 1024, h, 'b')] }]
  })(),
  // Made-up trains, the same both sides.
  ...[1, 2].map((n) => {
    const I = L.INDICATOR
    const plateH = I.HEADER + n * I.ROW + 2 * I.MARGIN
    const h = Math.round((1024 * plateH) / (I.WIDTH - 2 * I.EDGE))
    const rows = [['VR', '08:42', 'F', '03'], ['BO', '08:47', 'S', '08']].slice(0, n)
    return { name: `indicator${n}`, tileW: 1024, tileH: h, cols: 2, tiles: [0, 1].map((i) => indicator('2', n, rows, 1024, h, `${n}${i}`)) }
  }),
]

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const page = await browser.newPage({ deviceScaleFactor: 1 })
const info: Record<string, unknown> = {
  _: 'Written by pnpm bake:platform (scripts/platform/faces.ts). Each atlas: its tile size in px, columns and rows; tile i sits at column i % cols, row floor(i / cols), from the top left.',
  stations: stations.map((s) => s.id),
  labels: numberLabels,
  // The idle indicators' tiles: one a single platform number, in this order.
  singles: numberLabels.filter((l) => !l.includes('|')),
}
for (const a of atlases) {
  const { W, H, rows, svg } = atlasSvg(a)
  await page.setViewportSize({ width: W, height: H })
  await page.setContent(`<html><body style="margin:0;background:#000">${svg}</body></html>`)
  await page.evaluate(() => document.fonts.ready)
  // Short names left at their own width: textLength only ever condenses.
  await page.evaluate(() => {
    for (const t of document.querySelectorAll<SVGTextElement>('text[data-fit]')) {
      const want = Number(t.getAttribute('textLength'))
      t.removeAttribute('textLength')
      if (t.getComputedTextLength() > want) t.setAttribute('textLength', String(want))
    }
    for (const t of document.querySelectorAll<SVGTextPathElement>('textPath[data-arc]')) {
      const want = Number(t.getAttribute('data-arc'))
      if (t.getComputedTextLength() > want) {
        t.setAttribute('textLength', String(want))
        t.setAttribute('lengthAdjust', 'spacingAndGlyphs')
      }
    }
  })
  await page.screenshot({ path: path.join(out, `${a.name}.png`), clip: { x: 0, y: 0, width: W, height: H } })
  info[a.name] = { tileW: a.tileW, tileH: a.tileH, cols: a.cols, rows }
  console.log('FACES', a.name, `${W}x${H}`, a.tiles.length)
}
{
  const { w, h, svg } = floorEdge()
  await page.setViewportSize({ width: w, height: h })
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`)
  await page.screenshot({ path: path.join(out, 'floor-edge.png'), clip: { x: 0, y: 0, width: w, height: h } })
  info.floorEdge = { w, h, band: L.FLOOR.BAND, repeat: L.FLOOR.REPEAT }
  console.log('FACES floor-edge', `${w}x${h}`)
}
await browser.close()
writeFileSync(path.join(out, 'faces.json'), JSON.stringify(info, null, 1) + '\n')
