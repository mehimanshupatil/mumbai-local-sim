/**
 * Bake the Western line's surroundings from OpenStreetMap: everything within
 * BAND_M of the corridor that the sim draws around the railway — each physical
 * track, platforms, bridges, water and coastline, green areas, roads and
 * buildings.
 *
 * One-time offline script, like `pnpm bake`: Overpass responses are cached under
 * scripts/.cache/ (`--refresh` refetches). Writes one geobuf file per layer to
 * public/context/ plus meta.json. geobuf is GeoJSON in a compact protobuf
 * encoding, so the browser reads it back as ordinary GeoJSON in WGS84,
 * like src/data/western.json; projection to scene space stays at render time.
 *
 * Deterministic: features are sorted by OSM id and keep only whitelisted tags,
 * so the same cache bakes byte-identical files. `--check` re-bakes in memory
 * and fails if the committed files differ.
 *
 * Usage: pnpm bake:context [--refresh] [--check]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as geobuf from 'geobuf'
import osmtogeojson from 'osmtogeojson'
import { PbfWriter } from 'pbf'
import type { Feature, FeatureCollection } from 'geojson'
import type { NetworkData } from '../src/data/network-types'
import { CONTEXT_LAYERS, type ContextLayer, type ContextMeta } from '../src/data/context'
import { overpassResponse, type OsmElement } from './lib/overpass'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'public', 'context')
const CHECK = process.argv.includes('--check')

/** How far either side of the corridor centreline to keep. */
const BAND_M = 1000
/** Length of corridor per Overpass request: small enough not to time out the public servers. */
const SLICE_M = 15_000
/** Slices overlap so nothing on a slice boundary falls between two requests. */
const SLICE_OVERLAP_M = 500
/** Corridor sampling for the band polygon. */
const BAND_STEP_M = 500

/**
 * Per layer: what to ask Overpass for (`{poly}` is the slice's band), and the
 * tags each feature keeps. Everything else is dropped, which is what keeps the
 * files small and the bake deterministic.
 */
const LAYERS: Record<ContextLayer, { query: string; tags: string[] }> = {
  railway: {
    query:
      'way["railway"~"^(rail|platform)$"]({poly});' +
      'way["public_transport"="platform"]["train"="yes"]({poly});' +
      'relation["railway"="platform"]({poly});',
    tags: ['railway', 'service', 'usage', 'bridge', 'tunnel', 'layer', 'name', 'ref', 'bridge:name', 'bridge:ref', 'public_transport', 'train'],
  },
  // Buffer stops as OSM maps them: points, so pnpm bake:rails can stand one
  // where the map has one, not only at the dead ends of sidings.
  buffers: {
    query: 'node["railway"="buffer_stop"]({poly});',
    tags: ['railway'],
  },
  water: {
    query:
      'way["natural"~"^(water|coastline|wetland|beach)$"]({poly});' +
      'way["waterway"~"^(river|stream|canal|riverbank|tidal_channel)$"]({poly});' +
      'relation["natural"~"^(water|wetland)$"]({poly});' +
      'relation["waterway"="riverbank"]({poly});',
    tags: ['natural', 'waterway', 'water', 'wetland', 'tidal', 'name'],
  },
  green: {
    query:
      'way["leisure"~"^(park|garden|pitch|playground|golf_course|stadium|nature_reserve)$"]({poly});' +
      'way["landuse"~"^(grass|forest|recreation_ground|meadow|village_green|cemetery|orchard)$"]({poly});' +
      'way["natural"~"^(wood|scrub|grassland)$"]({poly});' +
      'relation["leisure"~"^(park|garden|nature_reserve)$"]({poly});' +
      'relation["landuse"~"^(forest|recreation_ground)$"]({poly});',
    tags: ['leisure', 'landuse', 'natural', 'name'],
  },
  roads: {
    query:
      'way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]({poly});',
    tags: ['highway', 'name', 'lanes', 'oneway', 'bridge', 'tunnel', 'layer'],
  },
  buildings: {
    query: 'way["building"]({poly});relation["building"]({poly});',
    tags: ['building', 'height', 'min_height', 'building:levels', 'building:min_level', 'roof:shape', 'name'],
  },
}

/** Local equirectangular metres around a reference latitude: plenty at a few km. */
const M_PER_DEG_LAT = 111_320
const toXY = ([lon, lat]: [number, number], refLat: number): [number, number] => [
  lon * M_PER_DEG_LAT * Math.cos((refLat * Math.PI) / 180),
  lat * M_PER_DEG_LAT,
]
const toLonLat = ([x, y]: [number, number], refLat: number): [number, number] => [
  x / (M_PER_DEG_LAT * Math.cos((refLat * Math.PI) / 180)),
  y / M_PER_DEG_LAT,
]

/** The corridor resampled every BAND_STEP_M, as metres around its mid latitude, with chainage. */
function sampleCorridor(corridor: [number, number][]) {
  const refLat = (Math.min(...corridor.map((p) => p[1])) + Math.max(...corridor.map((p) => p[1]))) / 2
  const xy = corridor.map((p) => toXY(p, refLat))
  const samples: { p: [number, number]; m: number }[] = [{ p: xy[0], m: 0 }]
  let m = 0
  let sinceLast = 0
  for (let i = 1; i < xy.length; i++) {
    const d = Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1])
    m += d
    sinceLast += d
    if (sinceLast >= BAND_STEP_M || i === xy.length - 1) {
      samples.push({ p: xy[i], m })
      sinceLast = 0
    }
  }
  return { refLat, samples, lengthM: m }
}

/**
 * The band around one stretch of corridor as an Overpass `poly:` string: the
 * samples offset BAND_M to the left going out and to the right coming back.
 */
function bandPoly(samples: { p: [number, number]; m: number }[], refLat: number, fromM: number, toM: number): string {
  const stretch = samples.filter((s) => s.m >= fromM && s.m <= toM)
  const side = (sign: 1 | -1) =>
    stretch.map((s, i) => {
      const a = stretch[Math.max(0, i - 1)].p
      const b = stretch[Math.min(stretch.length - 1, i + 1)].p
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const nx = -(b[1] - a[1]) / len
      const ny = (b[0] - a[0]) / len
      return toLonLat([s.p[0] + sign * BAND_M * nx, s.p[1] + sign * BAND_M * ny], refLat)
    })
  const ring = [...side(1), ...side(-1).reverse()]
  return ring.map(([lon, lat]) => `${lat.toFixed(5)} ${lon.toFixed(5)}`).join(' ')
}

/** Keep only whitelisted tags, in sorted key order, plus the OSM id. */
function slim(feature: Feature, tags: string[]): Feature {
  const src = (feature.properties ?? {}) as Record<string, unknown>
  // osmtogeojson puts tags under `tags` (and also flattens them, depending on version).
  const all = { ...src, ...((src.tags as Record<string, string> | undefined) ?? {}) }
  const properties: Record<string, string> = { id: String(feature.id ?? src.id) }
  for (const key of [...tags].sort()) {
    const v = all[key]
    if (typeof v === 'string' && v !== '') properties[key] = v
  }
  return { type: 'Feature', properties, geometry: feature.geometry }
}

/** Sort key: "way/123" → type then numeric id, so order never depends on the slice a feature came from. */
function idKey(id: string): [string, number] {
  const [type, num] = id.split('/')
  return [type, Number(num)]
}

async function main() {
  const network = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'western.json'), 'utf8')) as NetworkData
  const { refLat, samples, lengthM } = sampleCorridor(network.corridor as [number, number][])
  const slices: [number, number][] = []
  for (let from = 0; from < lengthM; from += SLICE_M) {
    slices.push([Math.max(0, from - SLICE_OVERLAP_M), Math.min(lengthM, from + SLICE_M + SLICE_OVERLAP_M)])
  }

  const meta: ContextMeta = {
    source: 'OpenStreetMap contributors, ODbL',
    bandM: BAND_M,
    osmBase: '',
    layers: {} as ContextMeta['layers'],
  }
  const outputs: { file: string; bytes: Uint8Array }[] = []
  let osmBase = ''

  for (const layer of CONTEXT_LAYERS) {
    const { query, tags } = LAYERS[layer]
    // One Overpass request per slice; elements deduplicated by type and id across slices.
    const elements = new Map<string, OsmElement>()
    for (let i = 0; i < slices.length; i++) {
      const [from, to] = slices[i]
      const poly = `poly:"${bandPoly(samples, refLat, from, to)}"`
      const res = await overpassResponse(`context-${layer}-${i}`, `(${query.replaceAll('{poly}', poly)});out geom;`, 600)
      const base = res.osm3s?.timestamp_osm_base ?? ''
      if (base > osmBase) osmBase = base
      for (const el of res.elements) elements.set(`${el.type}/${el.id}`, el)
    }
    const geojson = osmtogeojson({ elements: [...elements.values()] }) as FeatureCollection
    const features = geojson.features
      // Tagged nodes of a way are not features here, except in the one layer of points.
      .filter((f) => f.geometry && (layer === 'buffers' ? f.geometry.type === 'Point' : f.geometry.type !== 'Point'))
      .map((f) => slim(f, tags))
      .sort((a, b) => {
        const [ta, na] = idKey(String(a.properties!.id))
        const [tb, nb] = idKey(String(b.properties!.id))
        return ta === tb ? na - nb : ta < tb ? -1 : 1
      })
    const bytes = geobuf.encode({ type: 'FeatureCollection', features }, new PbfWriter())
    outputs.push({ file: `${layer}.pbf`, bytes })
    meta.layers[layer] = { features: features.length, bytes: bytes.length }
    console.log(`${layer}: ${features.length} features, ${(bytes.length / 1024).toFixed(0)} KB`)
  }
  meta.osmBase = osmBase
  outputs.push({ file: 'meta.json', bytes: new TextEncoder().encode(JSON.stringify(meta, null, 2) + '\n') })

  if (CHECK) {
    const stale = outputs.filter(({ file, bytes }) => {
      const path = join(OUT_DIR, file)
      return !existsSync(path) || !Buffer.from(bytes).equals(readFileSync(path))
    })
    if (stale.length) {
      console.error(`public/context is stale: ${stale.map((o) => o.file).join(', ')}. Run pnpm bake:context.`)
      process.exit(1)
    }
    console.log('public/context matches a fresh bake')
    return
  }
  mkdirSync(OUT_DIR, { recursive: true })
  for (const { file, bytes } of outputs) writeFileSync(join(OUT_DIR, file), bytes)
  const total = outputs.reduce((n, o) => n + o.bytes.length, 0)
  console.log(`wrote public/context: ${(total / 1048576).toFixed(1)} MB, OSM data as of ${osmBase}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
