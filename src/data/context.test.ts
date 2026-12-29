import { clamp } from 'es-toolkit'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Position } from 'geojson'
import { CONTEXT_LAYERS, decodeContext, type ContextCollection, type ContextLayer, type ContextMeta } from './context'
import { haversineM, type LonLat } from './geo'
import type { NetworkData } from './network-types'
import westernJson from './western.json'

const network = westernJson as NetworkData
const dir = join(__dirname, '..', '..', 'public', 'context')
const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as ContextMeta
const layers = Object.fromEntries(
  CONTEXT_LAYERS.map((l) => [l, decodeContext(readFileSync(join(dir, `${l}.pbf`)))]),
) as Record<ContextLayer, ContextCollection>

/** Every line a feature is drawn with: LineStrings, and Polygon rings. */
function linesOf(geometry: ContextCollection['features'][number]['geometry']): Position[][] {
  switch (geometry.type) {
    case 'LineString':
      return [geometry.coordinates]
    case 'MultiLineString':
    case 'Polygon':
      return geometry.coordinates
    case 'MultiPolygon':
      return geometry.coordinates.flat()
    default:
      return []
  }
}
function lengthM(line: Position[]): number {
  let m = 0
  for (let i = 1; i < line.length; i++) m += haversineM(line[i - 1] as LonLat, line[i] as LonLat)
  return m
}
/** Distance from a point to a polyline, in metres (equirectangular, fine at this scale). */
function distanceToLineM(p: LonLat, line: Position[]): number {
  const k = Math.cos((p[1] * Math.PI) / 180) * 111_320
  const xy = (q: Position) => [(q[0] - p[0]) * k, (q[1] - p[1]) * 111_320]
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = xy(line[i - 1])
    const [bx, by] = xy(line[i])
    const dx = bx - ax
    const dy = by - ay
    const t = clamp(-(ax * dx + ay * dy) / (dx * dx + dy * dy || 1), 0, 1)
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

const rails = layers.railway.features.filter((f) => f.properties.railway === 'rail')
const platforms = layers.railway.features.filter(
  (f) => f.properties.railway === 'platform' || f.properties.public_transport === 'platform',
)
/** Long rail bridges as [mid latitude, length m]. */
const railBridges = rails
  .filter((f) => f.properties.bridge && f.properties.bridge !== 'no')
  .flatMap((f) => linesOf(f.geometry))
  .map((line) => ({ lat: (line[0][1] + line[line.length - 1][1]) / 2, m: lengthM(line) }))

describe('baked context (OSM surroundings)', () => {
  it('decodes every layer, with the feature counts meta.json declares', () => {
    for (const l of CONTEXT_LAYERS) expect(layers[l].features.length).toBe(meta.layers[l].features)
  })

  it('stays within the download budget the browser can afford', () => {
    const total = CONTEXT_LAYERS.reduce((n, l) => n + meta.layers[l].bytes, 0)
    expect(total).toBeLessThan(15 * 1024 * 1024)
  })

  it('gives every feature an OSM id and drops untagged keys', () => {
    // Collected, then asserted once: an expect per value over 30,000 features is slow enough to time out.
    const bad: string[] = []
    for (const l of CONTEXT_LAYERS) {
      // Buffer stops and level crossings are OSM nodes; everything else a way or a relation.
      const id = l === 'buffers' || l === 'crossings' ? /^node\/\d+$/ : /^(way|relation)\/\d+$/
      for (const f of layers[l].features) {
        if (!id.test(f.properties.id)) bad.push(`${l}: id ${f.properties.id}`)
        for (const [k, v] of Object.entries(f.properties)) if (v === '') bad.push(`${l}: ${f.properties.id} empty ${k}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('has the level crossings OSM maps along the corridor, as points', () => {
    expect(layers.crossings.features.length).toBeGreaterThan(100)
    for (const f of layers.crossings.features) {
      expect(f.geometry.type).toBe('Point')
      expect(f.properties.railway).toBe('level_crossing')
    }
  })

  it('has the buffer stops OSM maps along the corridor, as points', () => {
    expect(layers.buffers.features.length).toBeGreaterThan(100)
    for (const f of layers.buffers.features) {
      expect(f.geometry.type).toBe('Point')
      expect(f.properties.railway).toBe('buffer_stop')
    }
  })

  it('has real track under the whole corridor', () => {
    const railLines = rails.flatMap((f) => linesOf(f.geometry))
    // Sample the corridor every ~500 m: some physical track lies within 60 m of the centreline.
    const gaps: number[] = []
    let since = Infinity
    for (let i = 0; i < network.corridor.length; i++) {
      const p = network.corridor[i]
      since += i ? haversineM(network.corridor[i - 1], p) : 0
      if (since < 500) continue
      since = 0
      const near = railLines.some((line) => distanceToLineM(p, line) < 60)
      if (!near) gaps.push(i)
    }
    expect(gaps).toEqual([])
  })

  /**
   * Stations OSM has no platform mapped at (checked within 800 m, 2026-12-17):
   * the drawn platform there falls back to the derived one (#51). Exact, so a
   * platform mapped later fails this and the exception comes out.
   */
  const NO_OSM_PLATFORM = ['dahanuroad']

  it('has a platform at every Station OSM maps one at', () => {
    const missing = network.stations
      .filter(
        (s) =>
          !platforms.some((f) =>
            linesOf(f.geometry).some((line) => distanceToLineM([s.lon, s.lat], line) < 400),
          ),
      )
      .map((s) => s.id)
    expect(missing).toEqual(NO_OSM_PLATFORM)
  })

  it('crosses Vasai Creek twice: the long main channel, then the Ulhas channel before Naigaon', () => {
    const creek = railBridges.filter((b) => b.lat > 19.31 && b.lat < 19.35)
    expect(creek.some((b) => b.m > 1000)).toBe(true)
    expect(creek.some((b) => b.m > 350 && b.m < 900)).toBe(true)
  })

  it('crosses the Vaitarna twice north of Vaitarna station (Tansa and Vaitarna bridges)', () => {
    const lats = railBridges.filter((b) => b.lat > 19.52 && b.lat < 19.545 && b.m > 300).map((b) => b.lat)
    // The two crossings are ~1.5 km apart; each has several parallel tracks.
    expect(Math.max(...lats) - Math.min(...lats)).toBeGreaterThan(0.008)
  })

  it('crosses the Valpu creek between Vangaon and Dahanu Road', () => {
    expect(railBridges.some((b) => b.lat > 19.95 && b.lat < 19.98 && b.m > 100)).toBe(true)
  })

  it('carries the city: tens of thousands of buildings, and the sea along Marine Drive', () => {
    expect(layers.buildings.features.length).toBeGreaterThan(20_000)
    expect(layers.water.features.some((f) => f.properties.natural === 'coastline')).toBe(true)
    expect(layers.roads.features.length).toBeGreaterThan(5_000)
  })
})
