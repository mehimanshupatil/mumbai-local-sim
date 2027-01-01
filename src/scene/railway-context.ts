/**
 * The railway as OSM maps it (`pnpm bake:context`, #51): every rail, the
 * platform outlines, and the bridges with the water they cross.
 * Pure geometry, no three.js or React.
 */
import { polygonContains } from 'd3-polygon'
import { clamp } from 'es-toolkit'
import type { Feature, Geometry, Position } from 'geojson'
import * as clipping from 'polygon-clipping'
import type { ContextCollection, ContextProperties } from '../data/context'
import type { NetworkData } from '../data/network-types'
import { areaRings, roadWidth } from './city-geometry'
import { AreaIndex, StripIndex } from './lineside-place'
import type { Projection } from './projection'
import { ROAD_KIT } from './road-kit'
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
/** Track centre to platform edge: 1,676 mm on broad gauge, as StationDressing's PLATFORM_EDGE_M. */
export const PLATFORM_CLEAR_M = 1.68
/** A piece of platform left smaller than this by the trim is a sliver, not a platform. */
const MIN_PLATFORM_M2 = 40

// The library's runtime export is its default; its types declare the functions by name.
const { difference } = ((clipping as unknown as { default?: typeof clipping }).default ?? clipping)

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
          const t = clamp(((x - ax) * sx + (z - az) * sz) / len2, 0, 1)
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
 * `keep` picks some of them by their tags.
 */
export function osmRails(
  railway: ContextCollection,
  projection: Projection,
  keep: (p: ContextCollection['features'][number]['properties']) => boolean = () => true,
): Point[][] {
  const out: Point[][] = []
  for (const f of railway.features) {
    if (f.properties.railway !== 'rail' || !keep(f.properties)) continue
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
export function osmRailWays(railway: ContextCollection, projection: Projection): { points: Point[]; service?: string; layer?: number }[] {
  const out: { points: Point[]; service?: string; layer?: number }[] = []
  for (const f of railway.features) {
    if (f.properties.railway !== 'rail') continue
    const layer = Number(f.properties.layer) || 0
    for (const line of lines(f.geometry)) {
      const points = line.map((p) => projection.toScene(p as [number, number]))
      if (points.length > 1) out.push({ points, service: f.properties.service, ...(layer ? { layer } : {}) })
    }
  }
  return out
}

/**
 * A platform's outline kept PLATFORM_CLEAR_M off every rail: OSM draws its
 * platforms and its tracks apart, and on 86 of 170 platforms the outline
 * comes within that of a track, 24 reaching right under a rail. Each rail
 * near it is cut out as a strip that wide either side; what is left is the
 * platform, in more than one piece where a rail runs right through it.
 */
export function clearOfRails(ring: Point[], rails: RailSegments): Point[][] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
  for (const [x, z] of ring) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z)
  }
  const r = PLATFORM_CLEAR_M
  // Worked about the platform's own corner, to the millimetre: the clipper
  // loses its way at tens of kilometres out with full-precision coordinates.
  const ox = Math.round(x0), oz = Math.round(z0)
  const mm = (x: number, z: number): clipping.Pair => [Math.round((x - ox) * 1000) / 1000, Math.round((z - oz) * 1000) / 1000]
  const strips: clipping.Polygon[] = []
  let near = false
  for (const [a, b] of rails.near(x0 - r - 1, z0 - r - 1, x1 + r + 1, z1 + r + 1)) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 1e-6) continue
    near = true
    // A strip that never reaches the platform takes nothing from it: most in its box don't.
    // (Every point of a strip, run r past the ends and r each side, is within √2·r of its rail.)
    if (!reaches(ring, a, b, 1.5 * r)) continue
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len
    // Run the clearance past each end too: the strips of a sharply bending
    // rail still overlap, and a terminus's concourse stands clear of its rails' ends.
    const ax = a[0] - ux * r, az = a[1] - uz * r, bx = b[0] + ux * r, bz = b[1] + uz * r
    const nx = -uz * r, nz = ux * r
    strips.push([[mm(ax + nx, az + nz), mm(bx + nx, bz + nz), mm(bx - nx, bz - nz), mm(ax - nx, az - nz), mm(ax + nx, az + nz)]])
  }
  if (!near) return [ring]
  const local = ring.map(([x, z]) => mm(x, z))
  // Through the clipper even with nothing to take away: it rounds and winds the ring as it does the rest.
  const left = difference([[...local, local[0]]], ...strips)
  return left
    .map((poly) => poly[0].slice(0, -1).map(([x, z]): Point => [x + ox, z + oz]))
    .filter((piece) => piece.length >= 3 && Math.abs(areaOf(piece)) >= MIN_PLATFORM_M2)
}

/** Whether segment a–b comes within `reach` of the ring: inside it, or near an edge. */
function reaches(ring: Point[], a: Point, b: Point, reach: number): boolean {
  if (polygonContains(ring, a) || polygonContains(ring, b)) return true
  for (let i = 0; i < ring.length; i++)
    if (segmentsApart(a, b, ring[i], ring[(i + 1) % ring.length]) < reach) return true
  return false
}

/** The least distance between segments p–q and u–v. */
function segmentsApart(p: Point, q: Point, u: Point, v: Point): number {
  const side = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const d1 = side(p, q, u), d2 = side(p, q, v), d3 = side(u, v, p), d4 = side(u, v, q)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0
  return Math.min(toSegment(p, u, v), toSegment(q, u, v), toSegment(u, p, q), toSegment(v, p, q))
}

function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1])
}

function areaOf(ring: Point[]): number {
  let a = 0
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}

/** Rail segments in square cells, to find those near a box. */
export class RailSegments {
  private cells = new Map<string, [Point, Point][]>()
  constructor(rails: Point[][], private cell = 100) {
    for (const line of rails)
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i], b = line[i + 1]
        for (let kx = Math.floor(Math.min(a[0], b[0]) / cell); kx <= Math.floor(Math.max(a[0], b[0]) / cell); kx++)
          for (let kz = Math.floor(Math.min(a[1], b[1]) / cell); kz <= Math.floor(Math.max(a[1], b[1]) / cell); kz++) {
            const key = `${kx},${kz}`
            const list = this.cells.get(key)
            if (list) list.push([a, b])
            else this.cells.set(key, [[a, b]])
          }
      }
  }
  near(x0: number, z0: number, x1: number, z1: number): [Point, Point][] {
    const out = new Set<[Point, Point]>()
    for (let kx = Math.floor(x0 / this.cell); kx <= Math.floor(x1 / this.cell); kx++)
      for (let kz = Math.floor(z0 / this.cell); kz <= Math.floor(z1 / this.cell); kz++)
        for (const s of this.cells.get(`${kx},${kz}`) ?? []) out.add(s)
    return [...out]
  }
}

/** OSM's footbridges as lines in scene metres (pnpm bake:context's footbridges layer): footways and paths on bridges, steps left out, since they come down onto the platforms. */
/**
 * Whether a point is on a street as the city lays it (a road on the ground,
 * its footpaths and their verges), which stands above the bare ground: what
 * stands on the ground there would sink into it or float over it; or (given
 * them) inside a building.
 */
export function streetCover(roads: ContextCollection, projection: Projection, buildings?: ContextCollection): (p: Point) => boolean {
  const index = new StripIndex(
    roads.features.flatMap((f) =>
      f.geometry.type === 'LineString' && f.properties.bridge !== 'yes'
        ? [{ points: f.geometry.coordinates.map((q) => projection.toScene([q[0], q[1]]) as Point), pad: roadWidth(f.properties) / 2 + ROAD_KIT.walkMain + ROAD_KIT.verge + 0.3 }]
        : [],
    ),
  )
  const inBuilding = buildings ? new AreaIndex(buildings.features.flatMap((f) => areaRings(f.geometry, projection).map((r) => r[0] as Point[]))) : null
  return (p) => index.covers(p) || !!inBuilding?.contains(p)
}

export function footbridgeWays(footbridges: ContextCollection, projection: Projection): Point[][] {
  const out: Point[][] = []
  for (const f of footbridges.features)
    if (f.properties.highway !== 'steps') for (const line of lines(f.geometry)) out.push(line.map((p) => projection.toScene(p as [number, number])))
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
  const rails = new RailSegments(osmRails(railway, projection))
  for (const f of railway.features as Feature<Geometry, ContextProperties>[]) {
    if (!isPlatform(f.properties)) continue
    const g = f.geometry
    const rings: Point[][] =
      g.type === 'Polygon'
        ? [g.coordinates[0].slice(0, -1).map((p) => projection.toScene(p as [number, number]))]
        : g.type === 'MultiPolygon'
          ? g.coordinates.map((poly) => poly[0].slice(0, -1).map((p) => projection.toScene(p as [number, number])))
          : lines(g).map((l) => stripAround(l.map((p) => projection.toScene(p as [number, number])), LINE_PLATFORM_W))
    for (const ring of rings.flatMap((r) => (r.length < 3 ? [] : clearOfRails(r, rails)))) {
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
  /** Each track's own bridge way over it, as OSM maps them, in scene metres (#122). */
  ways: Point[][]
  /** Every way is the Harbour line's (OSM names them "… (Harbour Line)"), #205. */
  harbour?: boolean
}

/** An OSM rail way carried on a bridge. */
export const isBridge = (t: ContextCollection['features'][number]['properties']): boolean => !!t.bridge && t.bridge !== 'no'

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const sx = b[0] - a[0]
  const sz = b[1] - a[1]
  const t = clamp(((p[0] - a[0]) * sx + (p[1] - a[1]) * sz) / (sx * sx + sz * sz || 1), 0, 1)
  return Math.hypot(p[0] - (a[0] + t * sx), p[1] - (a[1] + t * sz))
}

/** Even-odd point in polygon (d3-polygon). */
const inside = (p: Point, ring: Point[]): boolean => polygonContains(ring, p)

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
  const spans: { fromM: number; toM: number; mid: Point; name: string | null; pts: Point[]; harbour: boolean }[] = []
  for (const f of railway.features) {
    const t = f.properties
    if (t.railway !== 'rail' || !isBridge(t) || t.service) continue
    for (const line of lines(f.geometry)) {
      const pts = line.map((p) => projection.toScene(p as [number, number]))
      const ends = [pts[0], pts[pts.length - 1]].map((p) => locate(p[0], p[1]))
      if (!ends[0] || !ends[1]) continue
      const fromM = Math.min(ends[0].chainageM, ends[1].chainageM)
      const toM = Math.max(ends[0].chainageM, ends[1].chainageM)
      if (toM - fromM < MIN_BRIDGE_M) continue
      const name = typeof t['bridge:name'] === 'string' ? (t['bridge:name'] as string) : null
      const harbour = typeof t.name === 'string' && /harbour/i.test(t.name)
      spans.push({ fromM, toM, mid: pts[Math.floor(pts.length / 2)], name, pts, harbour })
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
    return { id: `bridge-${Math.round(fromM)}`, name: over, fromM, toM, ways: group.map((s) => s.pts), harbour: group.every((s) => s.harbour) }
  })
}
