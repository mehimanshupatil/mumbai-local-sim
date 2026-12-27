/**
 * The faces of the station equipment's signs (#129), drawn as SVG in our own
 * lettering and rendered by Chromium (playwright-core), Devanagari shaped by
 * the system's Kohinoor Devanagari, as the platform kit's faces are:
 *
 *   stalls.png     a stall's board, a tile per made-up name: Marathi over English
 *   office.png     the booking office's board: its name in Marathi, Hindi and English
 *   entrance.png   the entrance indicator, idle: a heading over dark LED rows
 *   osop.png       the One Station One Product kiosk's front banner, a tile per
 *                  product: our own design (no logo, no portrait), the product in
 *                  Marathi over English
 *   osop-side.png  its sides: a banner over a panel of our own Warli-style figures
 *   canteen.png    the canteen stall's signboard, a tile per made-up contractor:
 *                  red lettering on white, English over Marathi
 *   canteen-price.png  its price list down the post, yellow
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

/**
 * Made-up stalls: none is a real business. Marathi, English, the board's colours,
 * what the stall sells (its piece: stall-chai, -snack, -juice, -book) and the
 * colour its body is painted (a station kit material's: the sim paints it per stall).
 */
type StallKind = 'chai' | 'snack' | 'juice' | 'book'
const STALLS: [string, string, string, string, StallKind, string][] = [
  ['केसर चहा', 'KESAR TEA POINT', '#c8261e', '#ffffff', 'chai', 'st_wall'],
  ['सागर स्नॅक्स', 'SAGAR SNACKS', '#f2c200', '#1a1a1a', 'snack', 'st_atvm_blue'],
  ['अमृत अल्पोपहार', 'AMRUT REFRESHMENTS', '#1f5fae', '#ffffff', 'snack', 'st_steel'],
  ['मोरया वडापाव', 'MORYA VADA PAV', '#e86a10', '#ffffff', 'snack', 'st_dado'],
  ['गुलमोहर ज्यूस सेंटर', 'GULMOHAR JUICE CENTRE', '#2e7d3c', '#ffffff', 'juice', 'st_stall'],
  ['नीलकमल चहा', 'NEELKAMAL CHAI', '#14365e', '#f2c200', 'chai', 'st_steel'],
  ['चंदन फूड्स', 'CHANDAN FOODS', '#7a3328', '#ffe9a8', 'snack', 'st_wall'],
  ['प्रभात स्नॅक्स', 'PRABHAT SNACKS', '#ffffff', '#c8261e', 'snack', 'st_stall'],
  ['ज्ञानदीप बुक स्टॉल', 'GYANDEEP BOOK STALL', '#f4f1e8', '#14365e', 'book', 'st_atvm_blue'],
  ['ताजा फळांचा रस', 'TAAZA FRUIT JUICE', '#f2c200', '#2e7d3c', 'juice', 'st_wall'],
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

/**
 * Products a One Station One Product kiosk sells: kinds of Maharashtra's local
 * goods, not businesses. Marathi, English. The sim picks one per Station.
 */
const OSOP: [string, string][] = [
  ['वारली चित्रकला', 'WARLI PAINTINGS'],
  ['कोल्हापुरी चपला', 'KOLHAPURI CHAPPALS'],
  ['पैठणी साड्या', 'PAITHANI SAREES'],
  ['बांबू हस्तकला', 'BAMBOO CRAFTS'],
  ['मालवणी मसाले', 'MALVANI SPICES'],
  ['हातमाग वस्त्रे', 'HANDLOOM TEXTILES'],
  ['मातीची भांडी', 'CLAY POTTERY'],
  ['कोकणी काजू', 'KOKAN CASHEWS'],
]
const CREAM = '#efe6da'
const OSOP_INK = '#5a3423'
const OSOP_ACCENT = '#d4661c'

/** A rosette in the banner's corners: rings of petals, our own. */
function rosette(cx: number, cy: number, r: number) {
  let s = ''
  for (let k = 0; k < 16; k++) {
    const t = (k * Math.PI) / 8
    s += `<ellipse cx="${cx + Math.cos(t) * r * 0.62}" cy="${cy + Math.sin(t) * r * 0.62}" rx="${r * 0.32}" ry="${r * 0.12}" transform="rotate(${(t * 180) / Math.PI} ${cx + Math.cos(t) * r * 0.62} ${cy + Math.sin(t) * r * 0.62})" fill="none" stroke="#d9c7b0" stroke-width="2"/>`
  }
  return s + `<circle cx="${cx}" cy="${cy}" r="${r * 0.25}" fill="none" stroke="#d9c7b0" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e0d0bb" stroke-width="1.5"/>`
}

function osopFront([mr, en]: (typeof OSOP)[number], w: number, h: number) {
  return (
    `<rect width="${w}" height="${h}" fill="${CREAM}"/>` +
    rosette(0, h * 0.5, h * 0.55) + rosette(w, h * 0.5, h * 0.55) +
    `<rect x="${w * 0.1}" y="${h * 0.12}" width="${w * 0.8}" height="3" fill="${OSOP_ACCENT}"/>` +
    fit(w / 2, h * 0.24, h * 0.13, w * 0.42, 'ONE STATION ONE PRODUCT', LATIN, OSOP_ACCENT) +
    fit(w / 2, h * 0.52, h * 0.3, w * 0.5, mr, DEVA, OSOP_INK) +
    fit(w / 2, h * 0.8, h * 0.17, w * 0.46, en, LATIN, OSOP_INK)
  )
}

/** A Warli figure: two triangles for the body, a round head, stick arms and legs. */
function warli(x: number, y: number, s: number, ink: string, arms: number) {
  const tri = (y0: number, up: boolean) =>
    up ? `${x - s * 0.35},${y0 + s * 0.45} ${x + s * 0.35},${y0 + s * 0.45} ${x},${y0}` : `${x - s * 0.35},${y0} ${x + s * 0.35},${y0} ${x},${y0 + s * 0.45}`
  return (
    `<circle cx="${x}" cy="${y - s * 0.12}" r="${s * 0.12}" fill="${ink}"/>` +
    `<polygon points="${tri(y, false)}" fill="${ink}"/><polygon points="${tri(y + s * 0.45, true)}" fill="${ink}"/>` +
    `<polyline points="${x - s * 0.5},${y + s * 0.1 + arms * s * 0.2} ${x - s * 0.28},${y + s * 0.15} ${x + s * 0.28},${y + s * 0.15} ${x + s * 0.5},${y + s * 0.1 - arms * s * 0.2}" fill="none" stroke="${ink}" stroke-width="${s * 0.05}"/>` +
    `<polyline points="${x - s * 0.32},${y + s * 1.25} ${x - s * 0.18},${y + s * 0.9} ${x + s * 0.18},${y + s * 0.9} ${x + s * 0.32},${y + s * 1.25}" fill="none" stroke="${ink}" stroke-width="${s * 0.05}"/>`
  )
}

/** The kiosk's side: its banner (top 0.8 m) over the panel (2.1 m) of Warli figures on terracotta. */
function osopSide(w: number, banner: number, panel: number) {
  const bg = '#7a3b22'
  const ink = '#f3e9dc'
  let s = `<rect width="${w}" height="${banner}" fill="${CREAM}"/>` + rosette(w, banner * 0.5, banner * 0.5) + rosette(0, banner * 0.5, banner * 0.5)
  s += fit(w / 2, banner * 0.38, banner * 0.2, w * 0.6, 'एक स्थानक एक उत्पादन', DEVA, OSOP_INK)
  s += fit(w / 2, banner * 0.66, banner * 0.14, w * 0.6, 'ONE STATION ONE PRODUCT', LATIN, OSOP_ACCENT)
  s += `<g transform="translate(0,${banner})"><rect width="${w}" height="${panel}" fill="${bg}"/>`
  // Bands of zigzag between rows of dancers, a sun ring in the middle.
  const rows = 4
  const rh = panel / rows
  for (let r = 0; r < rows; r++) {
    const y = r * rh
    let zz = ''
    for (let x = 0; x <= w; x += 16) zz += `${x},${y + 8 + ((x / 16) % 2) * 10} `
    s += `<polyline points="${zz}" fill="none" stroke="${ink}" stroke-width="2.5"/>`
    if (r === 1 || r === 2) continue
    const n = 7
    for (let k = 0; k < n; k++) s += warli(((k + 0.5) * w) / n, y + rh * 0.32, rh * 0.42, ink, k % 2 ? 1 : -1)
  }
  const cx = w / 2
  const cy = rh * 2
  s += `<circle cx="${cx}" cy="${cy}" r="${rh * 0.85}" fill="none" stroke="${ink}" stroke-width="3"/>`
  for (let k = 0; k < 12; k++) {
    const t = (k * Math.PI) / 6
    s += warli(cx + Math.cos(t) * rh * 0.62, cy + Math.sin(t) * rh * 0.62 - rh * 0.12, rh * 0.22, ink, 1)
  }
  s += `<circle cx="${cx}" cy="${cy}" r="${rh * 0.18}" fill="${OSOP_ACCENT}"/>`
  for (const x of [w * 0.12, w * 0.88]) for (const y of [rh * 1.5, rh * 2.5]) s += `<polygon points="${x},${y - rh * 0.3} ${x - rh * 0.25},${y + rh * 0.25} ${x + rh * 0.25},${y + rh * 0.25}" fill="none" stroke="${ink}" stroke-width="2.5"/>`
  return s + '</g>'
}

/** Made-up canteen contractors (none is a real business): English, Marathi. */
const CANTEEN: [string, string][] = [
  ['CONT : R. K. SHETTY & SONS TEA STALL', 'आर. के. शेट्टी अँड सन्स टी स्टॉल'],
  ['CONT : M. D. PATIL REFRESHMENT STALL', 'एम. डी. पाटील रिफ्रेशमेंट स्टॉल'],
  ['CONT : S. N. KAMATH & CO. CANTEEN', 'एस. एन. कामत अँड कं. कॅन्टीन'],
  ['CONT : A. B. DESAI TEA STALL', 'ए. बी. देसाई टी स्टॉल'],
]
const SIGN_RED = '#a3201c'

function canteenSign([en, mr]: (typeof CANTEEN)[number], w: number, h: number) {
  return (
    `<rect width="${w}" height="${h}" fill="#ecebe6"/>` +
    `<rect y="${h - 6}" width="${w}" height="6" fill="#d8d6cf"/>` +
    fit(w / 2, h * 0.34, h * 0.26, w * 0.86, en, LATIN, SIGN_RED) +
    fit(w / 2, h * 0.7, h * 0.24, w * 0.7, mr, DEVA, SIGN_RED)
  )
}

/** The price list down the post: yellow, an item and its price a row, Marathi. */
function canteenPrice(w: number, h: number) {
  const items = ['चहा १० रु.', 'कॉफी १५ रु.', 'वडा पाव १५ रु.', 'समोसा १५ रु.', 'पोहे २० रु.', 'भजी २० रु.', 'पाणी १५ रु.', 'बिस्किट १० रु.']
  let s = `<rect width="${w}" height="${h}" fill="#f2d21c"/>`
  items.forEach((t, i) => (s += fit(w / 2, ((i + 0.5) * h) / items.length, w * 0.2, w * 0.86, t, DEVA, SIGN_RED)))
  return s
}

const S = L.STALL
const O = L.OFFICE
const E = L.ENTRANCE
const sh = Math.round((512 * S.SIGN_H) / S.L)
const oh = Math.round((1024 * O.SIGN_H) / O.L)
const eh = Math.round((512 * E.H) / E.W)
const K = L.OSOP
const C2 = L.CANTEEN
const ch = Math.round((1024 * C2.SIGN_H) / C2.SIGN_W)
const pw = 128
const ph = Math.round((pw * C2.PRICE_H) / C2.PRICE_W)
const kh = Math.round((1024 * K.BANNER) / K.L)
const sideW = 512
const sideB = Math.round((sideW * K.BANNER) / K.D)
const sideP = Math.round((sideW * (K.H - K.BANNER - K.PLINTH)) / K.D)
const atlases: Atlas[] = [
  { name: 'stalls', tileW: 512, tileH: sh, cols: 2, tiles: STALLS.map((t) => stall(t, 512, sh)) },
  { name: 'office', tileW: 1024, tileH: oh, cols: 1, tiles: [office(1024, oh)] },
  { name: 'entrance', tileW: 512, tileH: eh, cols: 1, tiles: [entrance(512, eh)] },
  { name: 'osop', tileW: 1024, tileH: kh, cols: 2, tiles: OSOP.map((t) => osopFront(t, 1024, kh)) },
  { name: 'canteen', tileW: 1024, tileH: ch, cols: 1, tiles: CANTEEN.map((t) => canteenSign(t, 1024, ch)) },
  { name: 'canteen-price', tileW: pw, tileH: ph, cols: 1, tiles: [canteenPrice(pw, ph)] },
  { name: 'osop-side', tileW: sideW, tileH: sideB + sideP, cols: 1, tiles: [osopSide(sideW, sideB, sideP)] },
]

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const page = await browser.newPage({ deviceScaleFactor: 1 })
const info: Record<string, unknown> = {
  _: 'Written by pnpm bake:station (scripts/station/faces.ts). Each atlas: its tile size in px, columns and rows; tile i sits at column i % cols, row floor(i / cols), from the top left.',
  stallNames: STALLS.map(([, en]) => en),
  stallKinds: STALLS.map((t) => t[4]),
  stallBodies: STALLS.map((t) => t[5]),
  osopProducts: OSOP.map(([, en]) => en),
  canteenNames: CANTEEN.map(([en]) => en),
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
