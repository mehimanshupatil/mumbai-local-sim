/**
 * The kilometre posts' plates: one tile per kilometre of the Route, then the
 * half-kilometre tile, black figures on the plate's white paint in our own
 * lettering, drawn as SVG and rendered by Chromium (playwright-core).
 *
 * Usage: tsx scripts/signs/faces.ts <sim dir>
 *
 * Writes <sim dir>/km.png and faces.json (the tile grid, and how many
 * kilometres it holds).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.resolve(process.argv[2] ?? path.join(root, 'public/models/signs'))
const L = JSON.parse(readFileSync(path.join(root, 'scripts/signs/layout.json'), 'utf8'))
const network = JSON.parse(readFileSync(path.join(root, 'src/data/western.json'), 'utf8')) as {
  stations: { chainageM: number }[]
}

const { TILE_W: tw, TILE_H: th, COLS: cols } = L.FACE as { TILE_W: number; TILE_H: number; COLS: number }
/** Kilometres 0 … the last one the Route reaches. */
const kms = Math.floor(Math.max(...network.stations.map((s) => s.chainageM)) / 1000)
const labels = [...Array.from({ length: kms + 1 }, (_, k) => String(k)), '½']
const rows = Math.ceil(labels.length / cols)
const W = cols * tw
const H = rows * th

const tile = (label: string, i: number) => {
  const x = (i % cols) * tw
  const y = Math.floor(i / cols) * th
  // Narrower figures for three digits, so 100 and up fill the plate as 12 does.
  const size = label.length >= 3 ? th * 0.62 : th * 0.74
  return `<g transform="translate(${x} ${y})">
    <rect width="${tw}" height="${th}" fill="#eeebe3"/>
    <rect x="5" y="5" width="${tw - 10}" height="${th - 10}" fill="none" stroke="#1a1a1a" stroke-width="5"/>
    <text x="${tw / 2}" y="${th / 2}" dy="0.36em" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial, sans-serif"
      font-weight="700" font-size="${size}" fill="#1a1a1a" ${label.length >= 3 ? `textLength="${tw * 0.8}" lengthAdjust="spacingAndGlyphs"` : ''}>${label}</text>
  </g>`
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${labels.map(tile).join('')}</svg>`
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const shoot = async (body: string, w: number, h: number, file: string) => {
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: w, height: h } })
  await page.setContent(`<html><body style="margin:0;background:#000">${body}</body></html>`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(out, file), clip: { x: 0, y: 0, width: w, height: h } })
  await page.close()
}
await shoot(svg, W, H, 'km.png')

// The notice boards: a tile per notice, our own wording, Marathi and Hindi over English.
const N = L.NOTICE_FACE as { TILE_W: number; TILE_H: number; COLS: number }
const DEVA = 'Kohinoor Devanagari, Devanagari Sangam MN, sans-serif'
const LATIN = 'Helvetica Neue, Helvetica, Arial, sans-serif'
const NOTICES: { title: [string, string, string]; body: [string, string, string] }[] = [
  {
    title: ['रूळ ओलांडू नका', 'पटरी पार न करें', 'DO NOT CROSS THE LINE'],
    body: ['पादचारी पुलाचा वापर करा', 'पैदल पुल का उपयोग करें', 'Use the foot over bridge'],
  },
  {
    title: ['धोका! वरच्या तारांमध्ये वीज', 'खतरा! ऊपर के तारों में बिजली', 'DANGER: 25,000 VOLTS'],
    body: ['खांबांवर चढू नका', 'खंभों पर न चढ़ें', 'Keep off the masts and wires'],
  },
  {
    title: ['रुळांवरून चालू नका', 'पटरी पर न चलें', 'DO NOT WALK ON THE LINE'],
    body: ['गाड्या दोन्ही दिशेने धावतात', 'गाड़ियाँ दोनों ओर से आती हैं', 'Trains run both ways on every track'],
  },
]
const notice = (n: (typeof NOTICES)[number], i: number) => {
  const x = (i % N.COLS) * N.TILE_W
  const y = Math.floor(i / N.COLS) * N.TILE_H
  const w = N.TILE_W
  const line = (t: string, yy: number, size: number, fill: string, font: string, weight = 700) =>
    `<text x="${w / 2}" y="${yy}" text-anchor="middle" font-family="${font}" font-weight="${weight}" font-size="${size}" fill="${fill}" textLength="${Math.min(w - 60, t.length * size * 0.62)}" lengthAdjust="spacingAndGlyphs">${t}</text>`
  return `<g transform="translate(${x} ${y})">
    <rect width="${w}" height="${N.TILE_H}" fill="#f1efe8"/>
    <rect x="10" y="10" width="${w - 20}" height="${N.TILE_H - 20}" fill="none" stroke="#1a1a1a" stroke-width="6"/>
    ${line(n.title[0], 92, 54, '#b3261e', DEVA)}
    ${line(n.title[1], 162, 50, '#b3261e', DEVA)}
    ${line(n.title[2], 226, 44, '#1a1a1a', LATIN)}
    <rect x="60" y="256" width="${w - 120}" height="4" fill="#1a1a1a"/>
    ${line(n.body[0], 318, 38, '#1a1a1a', DEVA, 600)}
    ${line(n.body[1], 374, 36, '#1a1a1a', DEVA, 600)}
    ${line(n.body[2], 428, 32, '#1a1a1a', LATIN, 500)}
  </g>`
}
const nRows = Math.ceil(NOTICES.length / N.COLS)
await shoot(`<svg xmlns="http://www.w3.org/2000/svg" width="${N.COLS * N.TILE_W}" height="${nRows * N.TILE_H}">${NOTICES.map(notice).join('')}</svg>`, N.COLS * N.TILE_W, nRows * N.TILE_H, 'notice.png')

// The track boards: the speeds, T/P, the whistle board and the stop board.
const B = L.BOARD_FACE as { TILE: number; COLS: number }
const SPEEDS = [20, 30, 40, 50, 60, 70, 80, 90]
const board = (i: number, bg: string, ink: string, lines: { t: string; size: number; font: string; y: number }[]) => {
  const t = B.TILE
  const x = (i % B.COLS) * t
  const y = Math.floor(i / B.COLS) * t
  return `<g transform="translate(${x} ${y})">
    <rect width="${t}" height="${t}" fill="${bg}"/>
    <rect x="10" y="10" width="${t - 20}" height="${t - 20}" fill="none" stroke="${ink}" stroke-width="10"/>
    ${lines.map((l) => `<text x="${t / 2}" y="${l.y}" text-anchor="middle" font-family="${l.font}" font-weight="700" font-size="${l.size}" fill="${ink}">${l.t}</text>`).join('')}
  </g>`
}
const YELLOW = '#f0c419'
const tiles = [
  ...SPEEDS.map((v, i) => board(i, YELLOW, '#141414', [{ t: String(v), size: 150, font: LATIN, y: 180 }])),
  board(SPEEDS.length, YELLOW, '#141414', [{ t: 'T/P', size: 104, font: LATIN, y: 166 }]),
  board(SPEEDS.length + 1, YELLOW, '#141414', [
    { t: 'W/L', size: 92, font: LATIN, y: 120 },
    { t: 'सी/फा', size: 80, font: DEVA, y: 214 },
  ]),
  board(SPEEDS.length + 2, '#c62a22', '#f4f1ea', [
    { t: 'STOP', size: 76, font: LATIN, y: 118 },
    { t: 'थांबा', size: 76, font: DEVA, y: 210 },
  ]),
]
const bRows = Math.ceil(tiles.length / B.COLS)
await shoot(`<svg xmlns="http://www.w3.org/2000/svg" width="${B.COLS * B.TILE}" height="${bRows * B.TILE}">${tiles.join('')}</svg>`, B.COLS * B.TILE, bRows * B.TILE, 'boards.png')
await browser.close()
writeFileSync(
  path.join(out, 'faces.json'),
  JSON.stringify(
    {
      _: 'Written by pnpm bake:signs (scripts/signs/faces.ts). Tile k is kilometre k; the last tile is the half-kilometre plate. Tile i sits at column i % cols, row floor(i / cols), from the top left.',
      tileW: tw,
      tileH: th,
      cols,
      rows,
      kms,
      half: labels.length - 1,
      notices: { tileW: N.TILE_W, tileH: N.TILE_H, cols: N.COLS, rows: nRows, count: NOTICES.length },
      boards: { tileW: B.TILE, tileH: B.TILE, cols: B.COLS, rows: bRows, speeds: SPEEDS, tp: SPEEDS.length, whistle: SPEEDS.length + 1, stop: SPEEDS.length + 2 },
    },
    null,
    1,
  ) + '\n',
)
console.log('FACES km', `${W}x${H}`, labels.length)
