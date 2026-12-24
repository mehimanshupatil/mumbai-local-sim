/**
 * The railway as OSM maps it (`pnpm bake:context`, #51): every rail, the
 * platform outlines, and the bridges with the water they cross.
 * Pure geometry, no three.js or React.
 */
import type { Feature, Geometry, Position } from 'geojson'
import type { ContextCollection, ContextProperties } from '../data/context'
import type { NetworkData } from '../data/network-types'
import type { Projection } from './projection'
import type { TrainTrack } from './track-geometry'

type Point = [number, number]

/** Sample spacing along rails, so they follow the terrain rather than chord it. */
const RAIL_SAMPLE_M = 10
/**
 * A bridge shorter than this is a culvert, not a crossing to draw. Mahim
 * Creek's bridge is only 62 m.
 */
const MIN_BRIDGE_M = 50
/** A named river line this close to a bridge's middle is what it crosses. */
const RIVER_NAME_M = 200
/** Bridges whose spans come closer than this along the line are one crossing. */
const BRIDGE_JOIN_M = 60
/** How far from a Station an OSM platform counts as that Station's. */
const STATION_PLATFORM_M = 400
/** A platform mapped as a line is drawn this wide. */
const LINE_PLATFORM_W = 6

/** Lines of a geometry (a LineString, a MultiLineString) as position arrays. */
function lines(g: Geometry): Position[][] {
  if (g.type === 'LineString') return [g.coordinates]
  if (g.type === 'MultiLineString') return g.coordinates
  return []
}

/** A polyline resampled every `step` metres, keeping its own vertices. */
function densify(points: Point[], step: number): Point[] {
  const out: Point[] = []
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  if (points.length) out.push(points[points.length - 1])
  return out
}

/**
 * Where scene points land on the corridor, fast: a grid over the centreline's
 * segments, so each lookup checks the handful nearby instead of all of them.
 */
export function corridorLocator(track: TrainTrack, cellM = 400) {
  const { points, lengths } = track
  const grid = new Map<string, number[]>()
  const key = (x: number, z: number) => `${Math.floor(x / cellM)},${Math.floor(z / cellM)}`
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (cellM / 2)))
    const seen = new Set<string>()
    for (let k = 0; k <= n; k++) {
      const kk = key(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n)
      if (seen.has(kk)) continue
      seen.add(kk)
      const list = grid.get(kk)
      if (list) list.push(i)
      else grid.set(kk, [i])
    }
  }
  return (x: number, z: number): { chainageM: number; lateralM: number; distanceM: number } | null => {
    const cx = Math.floor(x / cellM)
    const cz = Math.floor(z / cellM)
    let best: { chainageM: number; lateralM: number; distanceM: number } | null = null
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (const i of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
          const [ax, az] = points[i - 1]
          const [bx, bz] = points[i]
          const sx = bx - ax
          const sz = bz - az
          const len2 = sx * sx + sz * sz || 1
          const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / len2))
          const px = ax + t * sx
          const pz = az + t * sz
          const d = Math.hypot(x - px, z - pz)
          if (best && d >= best.distanceM) continue
          const len = Math.sqrt(len2)
          best = {
            chainageM: (lengths[i - 1] + t * len) / track.scale,
            // Left of travel is +, as everywhere else.
            lateralM: ((x - px) * -sz + (z - pz) * sx) / len,
            distanceM: d,
          }
        }
      }
    }
    return best
  }
}

/**
 * Every OSM rail, as drawn: the Western running lines, the other Routes
 * alongside, sidings, yards, spurs and crossovers. These are the only rails
 * the scene draws; the Rakes run on the Tracks baked from them
 * (`pnpm bake:tracks`), which sit within 2 m of these on 97% of the Route.
 */
export function osmRails(railway: ContextCollection, projection: Projection): Point[][] {
  const out: Point[][] = []
  for (const f of railway.features) {
    if (f.properties.railway !== 'rail') continue
    for (const line of lines(f.geometry)) {
      const pts = densify(line.map((p) => projection.toScene(p as [number, number])), RAIL_SAMPLE_M)
      if (pts.length > 1) out.push(pts)
    }
  }
  return out
}

/**
 * Every OSM rail way with its own vertices, not resampled, so the ways that
 * share a node (a turnout, a diamond) still share a point; and its `service`,
 * which says a dead end is a siding's (a buffer stop) or the map's edge.
 */
export function osmRailWays(railway: ContextCollection, projection: Projection): { points: Point[]; service?: string }[] {
  const out: { points: Point[]; service?: string }[] = []
  for (const f of railway.features) {
    if (f.properties.railway !== 'rail') continue
    for (const line of lines(f.geometry)) {
      const points = line.map((p) => projection.toScene(p as [number, number]))
      if (points.length > 1) out.push({ points, service: f.properties.service })
    }
  }
  return out
}

export interface PlatformOutline {
  /** Outline in scene metres, without the closing repeat. */
  ring: Point[]
  /** The Station it belongs to, if one is near enough. */
  stationId: string | null
  /** OSM's platform number(s), "4" or an island's "4;5". */
  ref?: string
}

const isPlatform = (p: ContextProperties) => p.railway === 'platform' || p.public_transport === 'platform'

/** A line buffered to a strip, as a closed outline. */
function stripAround(points: Point[], widthM: number): Point[] {
  const left: Point[] = []
  const right: Point[] = []
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)]
    const b = points[Math.min(points.length - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const nx = (-(b[1] - a[1]) / len) * (widthM / 2)
    const nz = ((b[0] - a[0]) / len) * (widthM / 2)
    left.push([p[0] + nx, p[1] + nz])
    right.push([p[0] - nx, p[1] - nz])
  })
  return [...left, ...right.reverse()]
}

/** Every OSM platform, as an outline, with the Station it serves. */
export function platformOutlines(
  railway: ContextCollection,
  projection: Projection,
  locate: ReturnType<typeof corridorLocator>,
  network: NetworkData,
): PlatformOutline[] {
  const out: PlatformOutline[] = []
  for (const f of railway.features as Feature<Geometry, ContextProperties>[]) {
    if (!isPlatform(f.properties)) continue
    const g = f.geometry
    const rings: Point[][] =
      g.type === 'Polygon'
        ? [g.coordinates[0].slice(0, -1).map((p) => projection.toScene(p as [number, number]))]
        : g.type === 'MultiPolygon'
          ? g.coordinates.map((poly) => poly[0].slice(0, -1).map((p) => projection.toScene(p as [number, number])))
          : lines(g).map((l) => stripAround(l.map((p) => projection.toScene(p as [number, number])), LINE_PLATFORM_W))
    for (const ring of rings) {
      if (ring.length < 3) continue
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length
      const cz = ring.reduce((s, p) => s + p[1], 0) / ring.length
      const at = locate(cx, cz)
      let stationId: string | null = null
      if (at) {
        let bestM = STATION_PLATFORM_M
        for (const s of network.stations) {
          const d = Math.abs(s.chainageM - at.chainageM)
          if (d < bestM) {
            bestM = d
            stationId = s.id
          }
        }
      }
      out.push({ ring, stationId, ref: f.properties.ref })
    }
  }
  return out
}

export interface Crossing {
  id: string
  /** What it crosses, from OSM: the bridge's own name, else the water under it. */
  name: string | null
  fromM: number
  toM: number
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const sx = b[0] - a[0]
  const sz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * sx + (p[1] - a[1]) * sz) / (sx * sx + sz * sz || 1)))
  return Math.hypot(p[0] - (a[0] + t * sx), p[1] - (a[1] + t * sz))
}

/** Even-odd point in polygon. */
function inside(p: Point, ring: Point[]): boolean {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

/**
 * The line's real bridges: every OSM rail bridge over MIN_BRIDGE_M, placed
 * by where it lies along the corridor, with bridges side by side (Vasai
 * Creek's two) joined into one crossing. Named from the bridge if OSM names
 * it, else from the named water its middle stands over.
 */
export function crossings(
  railway: ContextCollection,
  water: ContextCollection | null,
  projection: Projection,
  locate: ReturnType<typeof corridorLocator>,
): Crossing[] {
  const spans: { fromM: number; toM: number; mid: Point; name: string | null }[] = []
  for (const f of railway.features) {
    const t = f.properties
    if (t.railway !== 'rail' || !t.bridge || t.bridge === 'no' || t.service) continue
    for (const line of lines(f.geometry)) {
      const pts = line.map((p) => projection.toScene(p as [number, number]))
      const ends = [pts[0], pts[pts.length - 1]].map((p) => locate(p[0], p[1]))
      if (!ends[0] || !ends[1]) continue
      const fromM = Math.min(ends[0].chainageM, ends[1].chainageM)
      const toM = Math.max(ends[0].chainageM, ends[1].chainageM)
      if (toM - fromM < MIN_BRIDGE_M) continue
      const name = typeof t['bridge:name'] === 'string' ? (t['bridge:name'] as string) : null
      spans.push({ fromM, toM, mid: pts[Math.floor(pts.length / 2)], name })
    }
  }
  spans.sort((a, b) => a.fromM - b.fromM)
  const joined: (typeof spans)[] = []
  for (const s of spans) {
    const last = joined[joined.length - 1]
    if (last && s.fromM <= Math.max(...last.map((x) => x.toM)) + BRIDGE_JOIN_M) last.push(s)
    else joined.push([s])
  }
  const named = (water?.features ?? []).filter((f) => typeof f.properties.name === 'string')
  const waters = named.flatMap((f) => {
    const g = f.geometry
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
    return polys.map((poly) => ({ name: f.properties.name, ring: poly[0].map((p) => projection.toScene(p as [number, number])) }))
  })
  // Rivers are mapped as their centre lines, named; the water areas mostly are not.
  const rivers = named.flatMap((f) =>
    lines(f.geometry).map((l) => ({ name: f.properties.name, points: l.map((p) => projection.toScene(p as [number, number])) })),
  )
  const riverNear = (p: Point): string | undefined => {
    let best: { name: string; d: number } | undefined
    for (const r of rivers) {
      for (let i = 1; i < r.points.length; i++) {
        const d = distanceToSegment(p, r.points[i - 1], r.points[i])
        if (d < RIVER_NAME_M && (!best || d < best.d)) best = { name: r.name, d }
      }
    }
    return best?.name
  }
  return joined.map((group) => {
    const fromM = Math.min(...group.map((s) => s.fromM))
    const toM = Math.max(...group.map((s) => s.toM))
    const own = group.find((s) => s.name)?.name ?? null
    const over =
      own ??
      group.map((s) => waters.find((w) => inside(s.mid, w.ring))?.name ?? riverNear(s.mid)).find(Boolean) ??
      null
    return { id: `bridge-${Math.round(fromM)}`, name: over, fromM, toM }
  })
}
