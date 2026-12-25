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
const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: W, height: H } })
await page.setContent(`<html><body style="margin:0;background:#000">${svg}</body></html>`)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: path.join(out, 'km.png'), clip: { x: 0, y: 0, width: W, height: H } })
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
    },
    null,
    1,
  ) + '\n',
)
console.log('FACES km', `${W}x${H}`, labels.length)
