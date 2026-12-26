/**
 * The faces of the station equipment's signs (#129), drawn as SVG in our own
 * lettering and rendered by Chromium (playwright-core), Devanagari shaped by
 * the system's Kohinoor Devanagari, as the platform kit's faces are:
 *
 *   stalls.png     a stall's board, a tile per made-up name: Marathi over English
 *   office.png     the booking office's board: its name in Marathi, Hindi and English
 *   entrance.png   the entrance indicator, idle: a heading over dark LED rows
 *   faces.json     each atlas's tile grid, and the stalls' names (stallNames)
 *
 * Usage: tsx scripts/station/faces.ts <out dir>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const out = path.resolve(process.argv[2] ?? path.join(root, 'public/models/station'))
mkdirSync(out, { recursive: true })
const L = JSON.parse(readFileSync(path.join(here, 'layout.json'), 'utf8'))

const LATIN = `font-family="Arial, Helvetica, sans-serif" font-weight="bold"`
const DEVA = `font-family="Kohinoor Devanagari, Devanagari Sangam MN, sans-serif" font-weight="600"`
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const fit = (x: number, y: number, size: number, maxW: number, s: string, font: string, fill: string) =>
  `<text x="${x}" y="${y}" font-size="${size}" ${font} fill="${fill}" text-anchor="middle" dominant-baseline="central" ` +
  `textLength="${maxW}" lengthAdjust="spacingAndGlyphs" data-fit="1">${esc(s)}</text>`

/** Made-up stalls: none is a real business. Marathi, English, and the board's colours. */
const STALLS: [string, string, string, string][] = [
  ['केसर चहा', 'KESAR TEA POINT', '#c8261e', '#ffffff'],
  ['सागर स्नॅक्स', 'SAGAR SNACKS', '#f2c200', '#1a1a1a'],
  ['अमृत अल्पोपहार', 'AMRUT REFRESHMENTS', '#1f5fae', '#ffffff'],
  ['मोरया वडापाव', 'MORYA VADA PAV', '#e86a10', '#ffffff'],
  ['गुलमोहर स्टॉल', 'GULMOHAR STALL', '#2e7d3c', '#ffffff'],
  ['नीलकमल चहा', 'NEELKAMAL CHAI', '#14365e', '#f2c200'],
  ['चंदन फूड्स', 'CHANDAN FOODS', '#7a3328', '#ffe9a8'],
  ['प्रभात स्नॅक्स', 'PRABHAT SNACKS', '#ffffff', '#c8261e'],
]

interface Atlas { name: string; tileW: number; tileH: number; cols: number; tiles: string[] }

function atlasSvg(a: Atlas) {
  const rows = Math.ceil(a.tiles.length / a.cols)
  const W = a.tileW * a.cols
  const H = a.tileH * rows
  const body = a.tiles.map((t, i) => `<g transform="translate(${(i % a.cols) * a.tileW},${Math.floor(i / a.cols) * a.tileH})">${t}</g>`).join('')
  return { W, H, rows, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>` }
}

function stall([mr, en, bg, ink]: (typeof STALLS)[number], w: number, h: number) {
  return (
    `<rect width="${w}" height="${h}" fill="${bg}"/>` +
    `<rect x="3" y="3" width="${w - 6}" height="${h - 6}" fill="none" stroke="${ink}" stroke-width="2" opacity="0.6"/>` +
    fit(w / 2, h * 0.36, h * 0.4, w * 0.8, mr, DEVA, ink) +
    fit(w / 2, h * 0.76, h * 0.26, w * 0.86, en, LATIN, ink)
  )
}

function office(w: number, h: number) {
  const parts = [
    ['तिकीट घर', DEVA],
    ['टिकट घर', DEVA],
    ['BOOKING OFFICE', LATIN],
  ] as const
  return (
    `<rect width="${w}" height="${h}" fill="#1f4fa0"/>` +
    parts.map(([s, f], i) => fit((w * (i + 0.5)) / 3, h * 0.54, h * 0.52, (w / 3) * 0.82, s, f, '#ffffff')).join('') +
    [1, 2].map((i) => `<rect x="${(w * i) / 3 - 1.5}" y="${h * 0.18}" width="3" height="${h * 0.64}" fill="#ffffff" opacity="0.7"/>`).join('')
  )
}

/** The entrance indicator, idle: a blue heading, the columns' labels, dark rows of unlit LEDs. */
function entrance(w: number, h: number) {
  const head = h * 0.16
  const labels = h * 0.09
  const rows = 6
  const rowH = (h - head - labels - 8) / rows
  let s = `<rect width="${w}" height="${h}" fill="#0b0c0d"/>`
  s += `<rect width="${w}" height="${head}" fill="#1f4fa0"/>`
  s += fit(w * 0.3, head / 2, head * 0.6, w * 0.5, 'गाड्यांची माहिती', DEVA, '#ffffff')
  s += fit(w * 0.76, head / 2, head * 0.5, w * 0.4, 'TRAIN INFORMATION', LATIN, '#ffffff')
  const cols: [string, number][] = [['PF', 0.07], ['TIME', 0.22], ['DESTINATION', 0.5], ['F/S', 0.8], ['CARS', 0.93]]
  for (const [t, x] of cols) s += fit(w * x, head + labels / 2 + 2, labels * 0.7, w * 0.2, t, LATIN, '#e0b020')
  for (let r = 0; r < rows; r++) {
    const y = head + labels + 6 + r * rowH
    s += `<rect x="6" y="${y}" width="${w - 12}" height="${rowH - 4}" fill="#161819"/>`
    // The unlit LEDs, a faint dot grid.
    for (let x = 10; x < w - 10; x += 6) for (let yy = y + 3; yy < y + rowH - 6; yy += 6) s += `<rect x="${x}" y="${yy}" width="2" height="2" fill="#2a2d2f"/>`
  }
  return s
}

const S = L.STALL
const O = L.OFFICE
const E = L.ENTRANCE
const sh = Math.round((512 * S.SIGN_H) / S.L)
const oh = Math.round((1024 * O.SIGN_H) / O.L)
const eh = Math.round((512 * E.H) / E.W)
const atlases: Atlas[] = [
  { name: 'stalls', tileW: 512, tileH: sh, cols: 2, tiles: STALLS.map((t) => stall(t, 512, sh)) },
  { name: 'office', tileW: 1024, tileH: oh, cols: 1, tiles: [office(1024, oh)] },
  { name: 'entrance', tileW: 512, tileH: eh, cols: 1, tiles: [entrance(512, eh)] },
]

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const page = await browser.newPage({ deviceScaleFactor: 1 })
const info: Record<string, unknown> = {
  _: 'Written by pnpm bake:station (scripts/station/faces.ts). Each atlas: its tile size in px, columns and rows; tile i sits at column i % cols, row floor(i / cols), from the top left.',
  stallNames: STALLS.map(([, en]) => en),
}
for (const a of atlases) {
  const { W, H, rows, svg } = atlasSvg(a)
  await page.setViewportSize({ width: W, height: H })
  await page.setContent(`<html><body style="margin:0;background:#000">${svg}</body></html>`)
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(() => {
    for (const t of document.querySelectorAll<SVGTextElement>('text[data-fit]')) {
      const want = Number(t.getAttribute('textLength'))
      t.removeAttribute('textLength')
      if (t.getComputedTextLength() > want) t.setAttribute('textLength', String(want))
    }
  })
  await page.screenshot({ path: path.join(out, `${a.name}.png`), clip: { x: 0, y: 0, width: W, height: H } })
  info[a.name] = { tileW: a.tileW, tileH: a.tileH, cols: a.cols, rows }
  console.log('FACES', a.name, `${W}x${H}`, a.tiles.length)
}
await browser.close()
writeFileSync(path.join(out, 'faces.json'), JSON.stringify(info, null, 1) + '\n')
