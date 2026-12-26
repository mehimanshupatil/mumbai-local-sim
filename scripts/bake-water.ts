/**
 * Bake where the land ends: public/terrain/water.png, a mask of sea, creeks,
 * rivers and lakes over exactly the heightfield's bounds (public/terrain/meta.json).
 *
 * The terrain once decided sea from elevation (ground at 0 m joined to the map
 * border), on a ~290 m mesh grid with heights in whole metres: shores came out
 * as staircases, low islands such as Panju in Vasai creek sank, and creeks
 * stored at 1 m stayed land (#121). OSM knows where the water is, so this asks it:
 *
 *   1. The coastline (natural=coastline) is drawn into a fine grid as a wall,
 *      and the sea floods in from the map's west edge, the open Arabian Sea.
 *      The flood follows the coastline up every tidal creek mapped with it, and
 *      stops at every island it rings.
 *   2. Water areas (natural=water, waterway=riverbank) are filled in as water,
 *      their holes left land, so islands mapped as holes in a creek stay land.
 *   3. Mangroves (wetland=mangrove) are filled in as land: they stand above the
 *      water and read as shore, not creek.
 *
 * The grid is drawn at twice the output resolution and averaged down, so the
 * PNG's grey levels carry the shore between pixels; the shaders cut at 0.5.
 *
 * One-time offline script, like `pnpm bake:context`: Overpass responses are
 * cached under scripts/.cache/ (`--refresh` refetches). `--check` re-bakes in
 * memory and fails if the committed files differ.
 *
 * Usage: pnpm bake:water [--refresh] [--check]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import osmtogeojson from 'osmtogeojson'
import { PNG } from 'pngjs'
import type { FeatureCollection, Position } from 'geojson'
import { overpassResponse, type OsmWay } from './lib/overpass'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TERRAIN_DIR = join(ROOT, 'public', 'terrain')
const CHECK = process.argv.includes('--check')

/**
 * Output rows. 4096 is the largest texture side every WebGL2 device takes; over
 * the plate's ~138 km that is ~34 m a pixel, and the averaged grey levels put
 * the shore well inside a pixel.
 */
const OUT_H = 4096
/** The grid is drawn this many times finer each way, then averaged down. */
const SUPER = 2
const M_PER_DEG_LAT = 111_320

interface Bounds {
  west: number
  east: number
  north: number
  south: number
}

/** A grid over the bounds: cell (x, y) covers [x, x+1) × [y, y+1), row 0 at the north edge. */
class Grid {
  readonly cells: Uint8Array
  constructor(
    readonly w: number,
    readonly h: number,
    readonly b: Bounds,
  ) {
    this.cells = new Uint8Array(w * h)
  }
  fx(lon: number) {
    return ((lon - this.b.west) / (this.b.east - this.b.west)) * this.w
  }
  fy(lat: number) {
    return ((this.b.north - lat) / (this.b.north - this.b.south)) * this.h
  }
}

const LAND = 0
const WATER = 1
const WALL = 2

/** Mark every cell a segment passes through (a supercover line), so a 4-connected flood cannot slip past it. */
function wallSegment(g: Grid, x0: number, y0: number, x1: number, y1: number) {
  let cx = Math.floor(x0)
  let cy = Math.floor(y0)
  const ex = Math.floor(x1)
  const ey = Math.floor(y1)
  const dx = x1 - x0
  const dy = y1 - y0
  const sx = dx > 0 ? 1 : -1
  const sy = dy > 0 ? 1 : -1
  const tdx = dx === 0 ? Infinity : Math.abs(1 / dx)
  const tdy = dy === 0 ? Infinity : Math.abs(1 / dy)
  let tx = dx === 0 ? Infinity : (dx > 0 ? cx + 1 - x0 : x0 - cx) * tdx
  let ty = dy === 0 ? Infinity : (dy > 0 ? cy + 1 - y0 : y0 - cy) * tdy
  const mark = () => {
    if (cx >= 0 && cx < g.w && cy >= 0 && cy < g.h) g.cells[cy * g.w + cx] = WALL
  }
  mark()
  for (let n = Math.abs(ex - cx) + Math.abs(ey - cy); n > 0; n--) {
    if (tx < ty) {
      tx += tdx
      cx += sx
    } else {
      ty += tdy
      cy += sy
    }
    mark()
  }
}

/** Flood WATER through LAND cells, 4-connected, from the given seeds. */
function flood(g: Grid, seeds: number[]) {
  const queue = new Int32Array(g.w * g.h)
  let head = 0
  let tail = 0
  const visit = (i: number) => {
    if (g.cells[i] !== LAND) return
    g.cells[i] = WATER
    queue[tail++] = i
  }
  for (const s of seeds) visit(s)
  while (head < tail) {
    const i = queue[head++]
    const x = i % g.w
    if (x > 0) visit(i - 1)
    if (x < g.w - 1) visit(i + 1)
    if (i >= g.w) visit(i - g.w)
    if (i < g.cells.length - g.w) visit(i + g.w)
  }
}

/** Set every cell whose centre lies inside the polygon (outer ring and holes, even-odd) to `value`. */
function fillPolygon(g: Grid, rings: Position[][], value: number) {
  const pts = rings.map((r) => r.map(([lon, lat]) => [g.fx(lon), g.fy(lat)] as const))
  let minY = Infinity
  let maxY = -Infinity
  for (const r of pts) for (const [, y] of r) {
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const y0 = Math.max(0, Math.floor(minY))
  const y1 = Math.min(g.h - 1, Math.ceil(maxY))
  const xs: number[] = []
  for (let row = y0; row <= y1; row++) {
    const cy = row + 0.5
    xs.length = 0
    for (const r of pts) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i]
        const [xj, yj] = r[j]
        if (yi > cy !== yj > cy) xs.push(xi + ((cy - yi) / (yj - yi)) * (xj - xi))
      }
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      // Cells whose centre x + 0.5 lies in [xs[k], xs[k+1]).
      const from = Math.max(0, Math.ceil(xs[k] - 0.5))
      const to = Math.min(g.w - 1, Math.ceil(xs[k + 1] - 0.5) - 1)
      g.cells.fill(value, row * g.w + from, row * g.w + to + 1)
    }
  }
}

function polygons(fc: FeatureCollection): Position[][][] {
  const out: Position[][][] = []
  for (const f of fc.features) {
    const g = f.geometry
    if (g?.type === 'Polygon') out.push(g.coordinates)
    else if (g?.type === 'MultiPolygon') out.push(...g.coordinates)
  }
  return out
}

async function main() {
  const meta = JSON.parse(readFileSync(join(TERRAIN_DIR, 'meta.json'), 'utf8')) as Bounds & { width: number; height: number }
  const b: Bounds = { west: meta.west, east: meta.east, north: meta.north, south: meta.south }
  const midLat = (b.north + b.south) / 2
  const widthM = (b.east - b.west) * M_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180)
  const heightM = (b.north - b.south) * M_PER_DEG_LAT
  const outW = Math.round((OUT_H * widthM) / heightM)
  const g = new Grid(outW * SUPER, OUT_H * SUPER, b)

  const bbox = `${b.south},${b.west},${b.north},${b.east}`
  const coast = await overpassResponse('water-coastline', `way["natural"="coastline"](${bbox});out geom;`, 600)
  const areas = await overpassResponse(
    'water-areas',
    `(way["natural"="water"](${bbox});relation["natural"="water"](${bbox});` +
      `way["waterway"="riverbank"](${bbox});relation["waterway"="riverbank"](${bbox}););out geom;`,
    600,
  )
  const mangrove = await overpassResponse(
    'water-mangrove',
    `(way["wetland"="mangrove"](${bbox});relation["wetland"="mangrove"](${bbox}););out geom;`,
    600,
  )
  const osmBase = [coast, areas, mangrove].map((r) => r.osm3s?.timestamp_osm_base ?? '').sort().at(-1) ?? ''

  // 1. The coastline as a wall; the sea floods in from the west edge.
  let coastWays = 0
  for (const el of coast.elements) {
    if (el.type !== 'way') continue
    const pts = (el as OsmWay).geometry.map((p) => [g.fx(p.lon), g.fy(p.lat)] as const)
    for (let i = 1; i < pts.length; i++) wallSegment(g, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1])
    coastWays++
  }
  const seeds: number[] = []
  for (let y = 0; y < g.h; y++) seeds.push(y * g.w)
  flood(g, seeds)
  // The wall itself is the shore line: land.
  for (let i = 0; i < g.cells.length; i++) if (g.cells[i] === WALL) g.cells[i] = LAND

  // 2. Water areas in, their holes left as they were.
  const waterPolys = polygons(osmtogeojson(areas) as FeatureCollection)
  for (const p of waterPolys) fillPolygon(g, p, WATER)
  // 3. Mangroves out.
  const mangrovePolys = polygons(osmtogeojson(mangrove) as FeatureCollection)
  for (const p of mangrovePolys) fillPolygon(g, p, LAND)

  // Average SUPER×SUPER blocks down to grey: 255 = water.
  const png = new PNG({ width: outW, height: OUT_H, colorType: 0, inputColorType: 0, bitDepth: 8 })
  const grey = Buffer.alloc(outW * OUT_H)
  let water = 0
  for (let y = 0; y < OUT_H; y++) {
    for (let x = 0; x < outW; x++) {
      let n = 0
      for (let dy = 0; dy < SUPER; dy++) for (let dx = 0; dx < SUPER; dx++) n += g.cells[(y * SUPER + dy) * g.w + x * SUPER + dx]
      const v = Math.round((n * 255) / (SUPER * SUPER))
      grey[y * outW + x] = v
      water += v
    }
  }
  png.data = grey
  const pngBytes = PNG.sync.write(png, { colorType: 0, inputColorType: 0, bitDepth: 8 })
  const info = {
    width: outW,
    height: OUT_H,
    west: b.west,
    east: b.east,
    north: b.north,
    south: b.south,
    encoding: '8-bit grey, 255 = water, row 0 = north edge; the shore is where it crosses 128',
    source: 'OpenStreetMap contributors, ODbL: natural=coastline, natural=water, waterway=riverbank, wetland=mangrove',
    osmBase,
  }
  const outputs = [
    { file: 'water.png', bytes: pngBytes },
    { file: 'water.json', bytes: Buffer.from(JSON.stringify(info, null, 2) + '\n') },
  ]
  console.log(
    `${coastWays} coastline ways, ${waterPolys.length} water areas, ${mangrovePolys.length} mangrove areas; ` +
      `${outW}×${OUT_H} px, ${((water / 255 / (outW * OUT_H)) * 100).toFixed(1)}% water, ${(pngBytes.length / 1024).toFixed(0)} KB`,
  )

  if (CHECK) {
    const stale = outputs.filter(({ file, bytes }) => {
      const path = join(TERRAIN_DIR, file)
      return !existsSync(path) || !bytes.equals(readFileSync(path))
    })
    if (stale.length) {
      console.error(`public/terrain is stale: ${stale.map((o) => o.file).join(', ')}. Run pnpm bake:water.`)
      process.exit(1)
    }
    console.log('public/terrain/water.* match a fresh bake')
    return
  }
  for (const { file, bytes } of outputs) writeFileSync(join(TERRAIN_DIR, file), bytes)
  console.log(`wrote public/terrain/water.png and water.json, OSM data as of ${osmBase}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
