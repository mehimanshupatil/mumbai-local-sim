/**
 * Bake every rail of the railway from OSM's centrelines (`src/data/rail-build.ts`),
 * joined at every turnout, diamond and scissors as the real ones are, into
 * `public/context/rails/`: one file per 2 km block, which the sim loads as the
 * camera comes near (src/scene/TrackKit.tsx), and `index.json` (the blocks,
 * every turnout and buffer stop, each route's long-sleeper zones).
 *
 * Reads only committed files. `--check` fails if the committed blocks differ
 * from a fresh bake. It also fails loudly if any rail stops short anywhere but
 * at a crossing, a switch toe or the end of its track: a gap.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeContext } from '../src/data/context'
import type { NetworkData } from '../src/data/network-types'
import { ADDED_RAILS, CUT_RAILS } from '../src/data/added-rails'
import { buildRails, cumulative, withAddedRails, withCuts, type P } from '../src/data/rail-build'
import { encodeBlock, BLOCK_M, CHUNK_M, type RailsIndex, type Block } from '../src/data/rails-blocks'
import { createProjection } from '../src/scene/projection'
import { corridorLocator, osmRailWays, platformOutlines } from '../src/scene/railway-context'
import { buildTrainTrack } from '../src/scene/track-geometry'

const ROOT = resolve(fileURLToPath(import.meta.url), '../..')
const OUT = resolve(ROOT, 'public/context/rails')
const check = process.argv.includes('--check')

const kit = JSON.parse(readFileSync(resolve(ROOT, 'public/models/track/kit.json'), 'utf8'))
const headHalf = Math.max(...(kit.rail.profile as [number, number][]).filter(([, h]) => h > 0.13).map(([w]) => w))
const network = JSON.parse(readFileSync(resolve(ROOT, 'src/data/western.json'), 'utf8')) as NetworkData
const projection = createProjection(network)
const railway = decodeContext(readFileSync(resolve(ROOT, 'public/context/railway.pbf')))
// OSM's rails, and the few of our own (src/data/added-rails.ts) laid in among them.
const cut = withCuts(
  withAddedRails(
    osmRailWays(railway, projection),
    ADDED_RAILS.map((r) => ({ service: r.service, ontoSidings: r.ontoSidings, points: r.points.map((q) => projection.toScene(q) as P) })),
  ),
  CUT_RAILS.map((c) => projection.toScene(c.at) as P),
)
const ways = cut.ways
// Where the railway ends besides its sidings: OSM's buffer stops, and the platforms a terminal road runs into.
const stops = [
  ...decodeContext(readFileSync(resolve(ROOT, 'public/context/buffers.pbf'))).features.flatMap((f) =>
    f.geometry.type === 'Point' ? [projection.toScene(f.geometry.coordinates as [number, number]) as P] : [],
  ),
  ...cut.stops,
]
const platforms = platformOutlines(railway, projection, corridorLocator(buildTrainTrack(network, projection, 0)), network).map((p) => p.ring as P[])

const t0 = performance.now()
const built = buildRails(ways, { gauge: kit.gauge, headHalf, flangeway: 0.044 }, { stops, platforms })
console.log(
  `${ways.length} ways → ${built.routes.length} routes, ${built.rails.length} rail pieces, ${built.turnouts.length} turnouts, ` +
    `${built.crossings.length} crossings (${built.crossings.filter((c) => c.acute).length} acute), ${built.buffers.length} buffer stops ` +
    `in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
)

// Gaps: a rail end with no crossing, toe or track end beside it.
const ends: P[] = built.routes.flatMap((r) => [r.points[0], r.points[r.points.length - 1]])
const near = (a: P, x: number, z: number, m: number) => Math.hypot(a[0] - x, a[1] - z) < m
const gaps: P[] = []
for (const r of built.rails) {
  const len = cumulative(r).at(-1)!
  if (len < 6) continue
  for (const e of [r[0], r[r.length - 1]]) {
    if (built.crossings.some((c) => near(e, c.x, c.z, 8))) continue
    if (built.turnouts.some((t) => near(e, t.x, t.z, 1.5))) continue
    if (ends.some((p) => near(e, p[0], p[1], 1.2))) continue
    gaps.push(e)
  }
}
if (gaps.length) {
  console.error(`${gaps.length} rail ends with no reason to stop, e.g.`, gaps.slice(0, 5))
  process.exit(1)
}

// Cut into chunks and file them by block, by where each chunk starts.
const blocks = new Map<string, Block>()
const blockOf = ([x, z]: P) => `${Math.floor(x / BLOCK_M)},${Math.floor(z / BLOCK_M)}`
const file = (p: P) => {
  const k = blockOf(p)
  let b = blocks.get(k)
  if (!b) blocks.set(k, (b = { rails: [], routes: [] }))
  return b
}
const chunks = (path: P[]) => {
  const cum = cumulative(path)
  const out: { points: P[]; s0: number }[] = []
  let from = 0
  for (let i = 1; i < path.length; i++)
    if (cum[i] - cum[from] >= CHUNK_M || i === path.length - 1) {
      out.push({ points: path.slice(from, i + 1), s0: cum[from] })
      from = i
    }
  return out
}
for (const r of built.rails) for (const c of chunks(r)) file(c.points[0]).rails.push(c.points)
built.routes.forEach((r, id) => {
  for (const c of chunks(r.points)) file(c.points[0]).routes.push({ id, s0: c.s0, points: c.points })
})

const index: RailsIndex = {
  blockM: BLOCK_M,
  blocks: [...blocks.keys()].sort(),
  turnouts: built.turnouts.map((t) => ({ ...t, x: +t.x.toFixed(2), z: +t.z.toFixed(2), heading: t.heading.map((v) => +v.toFixed(4)) as P })),
  buffers: built.buffers.map((b) => ({ x: +b.x.toFixed(2), z: +b.z.toFixed(2), heading: b.heading.map((v) => +v.toFixed(4)) as P })),
  crossings: built.crossings.map((c) => ({ x: +c.x.toFixed(2), z: +c.z.toFixed(2), acute: c.acute })),
  routes: built.routes.map((r) => ({ zones: r.zones.map((z) => ({ ...z, s0: +z.s0.toFixed(2) })), skip: r.skip.map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)]) })),
}
const files = new Map<string, string>([['index.json', JSON.stringify(index)]])
for (const [k, b] of blocks) files.set(`${k}.json`, encodeBlock(b))

if (check) {
  const stale = [...files].filter(([name, text]) => !existsSync(resolve(OUT, name)) || readFileSync(resolve(OUT, name), 'utf8') !== text)
  const extra = existsSync(OUT) ? readdirSync(OUT).filter((f) => !files.has(f)) : []
  if (stale.length || extra.length) {
    console.error(`rails are stale: ${stale.length} files differ, ${extra.length} extra; run pnpm bake:rails`)
    process.exit(1)
  }
  console.log('rails match a fresh bake')
} else {
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  let bytes = 0
  for (const [name, text] of files) {
    writeFileSync(resolve(OUT, name), text)
    bytes += text.length
  }
  console.log(`wrote ${files.size} files, ${(bytes / 1e6).toFixed(1)} MB`)
}
