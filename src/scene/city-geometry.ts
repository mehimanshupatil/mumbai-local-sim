/**
 * The city round the railway (#80): OSM's buildings, roads and green areas,
 * from the layers `pnpm bake:context` commits (public/context/), turned into
 * geometry a CITY_TILE_M square at a time. Pure: arrays the component
 * (City.tsx) turns into meshes; three.js only for its triangulation.
 *
 * Every building is its real footprint, extruded to its mapped height, or its
 * storeys, or else a plausible height for its kind (most of Mumbai's are
 * mapped `building=yes` and nothing more). Roads are ribbons as wide as their
 * class, lying on the ground as Terrain.tsx draws it; a bridge is a deck,
 * over the rails high enough to clear the wires, with the roads joining it
 * ramped up to it. Green areas lie on the ground under both.
 */
import { fnv1a } from './hash'
import { ShapeUtils, Vector2, MathUtils } from 'three'
import type { Geometry, Position } from 'geojson'
import type { ContextCollection, ContextProperties } from '../data/context'
import type { Projection } from './projection'
import { subwayFloor, underDeck, type Subway } from './subway-layout'
import { ROAD_CODE, ROAD_KIT, roadCode } from './road-kit'

/** Side of the square the city is built and drawn a piece at a time. */
export const CITY_TILE_M = 500
/** A storey, floor to floor, where OSM gives storeys and no height. */
export const LEVEL_M = 3.2
/** Roads are resampled to this, so they follow the ground. */
const ROAD_STEP_M = 10
/**
 * Green areas are cut into triangles no longer than this, so they follow the
 * ground: the terrain's own triangles are about 290 m across (Terrain.tsx).
 */
const GREEN_EDGE_M = 120
/**
 * Green areas bigger than this are left out: OSM hands over a national park or
 * a forest whole, tens of km² reaching far past the city, and the terrain's
 * own colours already green the hills they cover.
 */
const GREEN_MAX_M2 = 3_000_000
/** Over the rails a bridge's deck clears the overhead wires: this above rail top. */
const ROB_CLEARANCE_M = 7.5
/** A flyover's deck, where OSM gives one (a bridge of a main road a layer up) and no rails pass under. */
const FLYOVER_M = 7
/** Any other bridge (over a nala or a creek): this above the highest ground under it. */
const LOW_BRIDGE_M = 1.5
/** The road joining a bridge climbs to its deck over this, about 1 in 16 for a road over the rails. */
const RAMP_M = 140
/** A bridge deck's depth, under its road. */
const DECK_DEPTH_M = 1.2
/**
 * Over the rails a road bridge is one steel span on piers beyond the outermost
 * tracks, as the rebuilt Gokhale (Andheri) and Delisle (Lower Parel) bridges
 * are: its piers this far along the road past the first and last rail it crosses.
 */
const ROB_PIER_PAST_M = 6
/** A road under a subway's deck is drawn this much darker, as its floor is (Subways.tsx). */
const UNDER_DECK_SHADE = 0.4
/** The span's half-through plate girders along both edges: their top over the road, and their foot under the deck. */
const GIRDER_UP_M = 1.5
const GIRDER_DOWN_M = 0.5
/** The web, and its flanges top and bottom: wider than the web, this thick. */
const GIRDER_THICK_M = 0.25
const FLANGE_M = [0.7, 0.14] as const
/** Their web stiffeners, this far apart. */
const STIFFENER_M = 2.5
/** Elsewhere on a bridge, a concrete crash barrier along each edge. */
const BARRIER_UP_M = 1.0
const BARRIER_THICK_M = 0.3
/** Off the span, a pier every this many road points (ROAD_STEP_M apart) where the deck stands this high. */
const PIER_EVERY = 3
const PIER_MIN_M = 2
/** A pier: a cap across under the deck, on one column, or two under a road wider than this. */
const PIER_CAP_M = [1.4, 1.0] as const
const PIER_COLUMN_M = 1.2
const PIER_TWIN_WIDTH_M = 9
const STEEL: [number, number, number] = [0.36, 0.42, 0.48]
const CONCRETE: [number, number, number] = [0.74, 0.72, 0.67]
const PIER: [number, number, number] = [0.66, 0.64, 0.6]
/** Station buildings and canopies this near a rail are the platforms' own, drawn by the platform kit. */
const STATION_NEAR_RAIL_M = 30
/** No building stands on the rails: one whose middle is this near a rail is left out. */
const ON_RAIL_M = 4
/** A façade's bay along the wall, near enough: each wall takes the whole number of bays nearest. */
export const FACADE_BAY_M = 3
/** Footprints are sunk this far into the ground, so none floats on a slope. */
const FOOTING_M = 1
/** Lifts over the ground, against the terrain showing through. */
const GREEN_LIFT_M = 0.15
const ROAD_LIFT_M = 0.3
/** Each road class over the next one down, so the bigger road shows where they meet. */
const ROAD_RANK_LIFT_M = 0.04

type XZ = [number, number]

/**
 * The façade kit's families (#116, `pnpm bake:facades`), in the atlas's row order;
 * its last row, the shop fronts, is laid on a road's ground storey.
 */
export const FACADE_FAMILIES = ['chawl', 'lowrise', 'society', 'tower', 'industrial'] as const
const INDUSTRIAL = new Set(['industrial', 'warehouse', 'shed', 'garage', 'garages', 'factory', 'service', 'hangar', 'manufacture', 'storage_tank', 'depot'])
/** Kinds whose walls the kit has no bay for: temples, huts, sheds on posts. They keep their plain colour. */
const PLAIN = new Set(['temple', 'church', 'mosque', 'religious', 'cathedral', 'chapel', 'shrine', 'hut', 'cabin', 'ruins', 'construction', 'stadium', 'grandstand', 'bridge', 'greenhouse', 'tent', 'container', 'kiosk', 'toilets'])
const OFFICES = new Set(['commercial', 'office', 'hotel', 'retail'])
/** A wall this near a road (past its half width) has shops on its ground storey. */
const SHOP_REACH_M = 9
/** Families with shops under them: the tower's ground storey is its own lobby, the shed's its shutters. */
const SHOP_FAMILIES = new Set([0, 1, 2])

/** Which family of the façade kit a building wears (an index into FACADE_FAMILIES), or -1 for none. */
export function facadeFamily(p: ContextProperties, height: number): number {
  const b = p.building ?? 'yes'
  if (PLAIN.has(b) || CANOPIES.has(b)) return -1
  if (INDUSTRIAL.has(b)) return 4
  if (height >= 45 || (OFFICES.has(b) && height >= 24)) return 3
  if (height >= 15) return 2
  return hash01(p.id + 'f') < 0.4 ? 0 : 1
}

/** A stable number in [0, 1) from a string. */
const hash01 = (id: string): number => fnv1a(id) / 4294967296

/** Heights by `building=`, where OSM gives neither a height nor storeys. */
const DEFAULT_HEIGHT_M: Record<string, number> = {
  yes: 9,
  apartments: 21,
  residential: 12,
  house: 6,
  detached: 6,
  bungalow: 6,
  semidetached_house: 6,
  terrace: 7,
  commercial: 12,
  retail: 6,
  office: 18,
  hotel: 18,
  industrial: 9,
  warehouse: 9,
  school: 12,
  college: 15,
  university: 15,
  hospital: 15,
  train_station: 9,
  transportation: 9,
  temple: 10,
  church: 12,
  mosque: 12,
  construction: 6,
  roof: 4,
  hut: 3,
  shed: 3,
  garage: 3,
  garages: 3,
  kiosk: 3,
  service: 4,
}
/** Kinds of building that are a roof on posts: drawn as a slab this deep at their top. */
const CANOPIES = new Set(['roof', 'carport'])
/** Kinds of building that are the station's own, near the rails (STATION_NEAR_RAIL_M). */
const STATION_KINDS = new Set(['train_station', 'transportation', 'roof'])

/** Width by `highway=`, both ways (`lanes=` wins where OSM maps it). */
const ROAD_WIDTH_M: Record<string, number> = {
  motorway: 22,
  trunk: 18,
  primary: 13,
  secondary: 10,
  tertiary: 8,
  unclassified: 6,
  residential: 5.5,
  living_street: 4.5,
  pedestrian: 5,
  motorway_link: 7,
  trunk_link: 7,
  primary_link: 6.5,
  secondary_link: 6,
  tertiary_link: 6,
}
const LANE_M = 3.3
/** A one-way road mapped as one of a pair (a dual carriageway): this much of the both-ways width. */
const ONE_WAY_SHARE = 0.55
/** Which road shows where two meet: the bigger. */
const ROAD_RANK: Record<string, number> = {
  motorway: 7,
  trunk: 6,
  primary: 5,
  secondary: 4,
  tertiary: 3,
  motorway_link: 6,
  trunk_link: 5,
  primary_link: 4,
  secondary_link: 3,
  tertiary_link: 3,
  unclassified: 2,
  residential: 1,
  living_street: 1,
  pedestrian: 0,
}
const MAIN_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link'])

// Colours, as linear-ish 0–1 RGB triples the meshes carry per vertex.
const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
/** Mumbai's walls: weathered concrete, whitewash and faded paint. */
const WALLS = ['#d9d4c7', '#cfc8b8', '#bdb6a6', '#e4ded1', '#c9c2b4', '#d8ccb3', '#b8b3a9', '#e0d5bd', '#c6cdcc', '#d9c6b5', '#cfd2c4', '#a9a49a'].map(rgb)
/** Flat roofs: grey concrete, and here and there a blue tarpaulin. */
const ROOFS = ['#8f8b84', '#9a958b', '#7f7c76', '#a39d92', '#88857f', '#8d8a80', '#4f6f8f', '#999287'].map(rgb)
/** Mumbai's roads are mostly cement concrete now (#116): pale grey, the smaller ones older and dirtier. */
const ROAD_COLOURS = { main: rgb('#96928a'), minor: rgb('#8a8780'), foot: rgb('#857d70') }
const GREEN_COLOURS: Record<string, [number, number, number]> = {
  park: rgb('#6c8a47'),
  garden: rgb('#6c8a47'),
  playground: rgb('#7a8f52'),
  recreation_ground: rgb('#78944f'),
  village_green: rgb('#78944f'),
  pitch: rgb('#7fa155'),
  stadium: rgb('#7fa155'),
  golf_course: rgb('#7fa155'),
  wood: rgb('#4d6934'),
  forest: rgb('#4d6934'),
  nature_reserve: rgb('#4d6934'),
  orchard: rgb('#5e7a3d'),
  grass: rgb('#819a58'),
  meadow: rgb('#819a58'),
  grassland: rgb('#819a58'),
  scrub: rgb('#737e4c'),
  cemetery: rgb('#77885c'),
}
const GREEN_DEFAULT = rgb('#76904e')

export interface CityBuilding {
  /** Outer ring first, then its holes; each open (no repeated first point). */
  rings: XZ[][]
  /** Its foot, sunk into the lowest ground under it, and its top. */
  baseY: number
  topY: number
  /** A slab on posts (a canopy): no walls reach the ground, and it has an underside. */
  raised: boolean
  wall: [number, number, number]
  roof: [number, number, number]
  /** Its façade (#116): the family (FACADE_FAMILIES), a seed for its bays, and per edge of the outer ring whether shops line it; absent for none. */
  facade?: { family: number; seed: number; shop?: boolean[] }
}

export interface CityRoad {
  /** Resampled every ROAD_STEP_M, with each point's height. */
  points: XZ[]
  ys: number[]
  width: number
  colour: [number, number, number]
  /** A bridge: drawn with a deck under it. */
  bridge: boolean
  /** On a bridge over the rails, each point within its steel span (ROB_PIER_PAST_M past the rails); absent elsewhere. */
  span?: boolean[]
  /** The index of its first point along its whole way, so piers keep their spacing across tiles. */
  start?: number
  /** Each point's shade, 1 in the open, darker under a subway's deck; absent where it is all open. */
  shade?: number[]
  /** Its class, bigger the more important (ROAD_RANK): 0 a footway, 1 a lane, up to 7 a motorway. */
  rank: number
  /** One way (`oneway=yes`): its lanes all run with it, and on a main road its right side is a dual carriageway's median. */
  oneway?: boolean
  /** A dual carriageway's half: how far its side median reaches out from its right edge, halfway to the other half's (pairCarriageways). */
  medianGap?: number
  /** How far along its whole way its first point is, metres, so its dashes carry on across tiles. */
  along0?: number
  /** Where other roads meet it, along its whole way: how far, the half width of the widest that meets it there, and its rank. */
  junctions?: { at: number; reach: number; rank: number }[]
}

export interface CityGreen {
  rings: XZ[][]
  colour: [number, number, number]
  /** Its kind: OSM's `leisure`, `landuse` or `natural` (park, wood, scrub…), for what grows on it. */
  kind?: string
}

export interface CityTile {
  buildings: CityBuilding[]
  roads: CityRoad[]
  green: CityGreen[]
}

/** A building's height and how far up it starts, from its tags. */
export function buildingHeight(p: ContextProperties): { height: number; minHeight: number } {
  const num = (v: string | undefined) => {
    const n = v === undefined ? NaN : parseFloat(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const levels = num(p['building:levels'])
  const height = Math.min(320, num(p.height) ?? (levels !== null ? levels * LEVEL_M + 1 : (DEFAULT_HEIGHT_M[p.building] ?? DEFAULT_HEIGHT_M.yes)))
  const minLevel = num(p['building:min_level'])
  let minHeight = num(p.min_height) ?? (minLevel !== null ? minLevel * LEVEL_M : 0)
  if (CANOPIES.has(p.building) && minHeight === 0) minHeight = Math.max(0, height - 0.6)
  if (minHeight >= height) minHeight = 0
  return { height, minHeight }
}

/** A road's width across, from its tags. */
export function roadWidth(p: ContextProperties): number {
  const lanes = parseFloat(p.lanes ?? '')
  if (Number.isFinite(lanes) && lanes > 0) return lanes * LANE_M + 1
  const width = ROAD_WIDTH_M[p.highway] ?? ROAD_WIDTH_M.residential
  return p.oneway === 'yes' && !p.highway.endsWith('_link') ? width * ONE_WAY_SHARE : width
}

/** A stable pick from a list, by an OSM id. */
function pick<T>(list: T[], id: string): T {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return list[(h >>> 0) % list.length]
}

const tileKey = ([x, z]: XZ) => `${Math.floor(x / CITY_TILE_M)},${Math.floor(z / CITY_TILE_M)}`

/** Line segments on a grid, each with its own reach, to ask whether a point is within any one's reach. */
class SegmentGrid {
  private cells = new Map<string, [XZ, XZ, number][]>()
  private static CELL = 50
  add(a: XZ, b: XZ, reach: number) {
    const C = SegmentGrid.CELL
    const x0 = Math.floor((Math.min(a[0], b[0]) - reach) / C)
    const x1 = Math.floor((Math.max(a[0], b[0]) + reach) / C)
    const z0 = Math.floor((Math.min(a[1], b[1]) - reach) / C)
    const z1 = Math.floor((Math.max(a[1], b[1]) + reach) / C)
    for (let i = x0; i <= x1; i++)
      for (let k = z0; k <= z1; k++) {
        const key = `${i},${k}`
        let c = this.cells.get(key)
        if (!c) this.cells.set(key, (c = []))
        c.push([a, b, reach])
      }
  }
  near(p: XZ): boolean {
    const C = SegmentGrid.CELL
    for (const [a, b, reach] of this.cells.get(`${Math.floor(p[0] / C)},${Math.floor(p[1] / C)}`) ?? []) {
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const t = MathUtils.clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1)
      if (Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t) < reach) return true
    }
    return false
  }
}

/** The rails, on a grid, to ask what is near them and what crosses them. */
/** A rail segment: its ends, and the rail top at each. */
type RailSeg = [XZ, XZ, number, number]
/** One number per 100 m cell: the city spans well under 2^20 cells either way. */
const railCell = (kx: number, kz: number) => (kx + 0x80000) * 0x100000 + (kz + 0x80000)

export class RailGrid {
  private cells = new Map<number, RailSeg[]>()
  /** Per cell, whether any of the 3 × 3 round it holds a rail, once asked: most points have none near. */
  private railsAround = new Map<number, boolean>()
  private static CELL = 100
  constructor(rails: XZ[][], railY: (x: number, z: number) => number) {
    for (const run of rails)
      for (let i = 1; i < run.length; i++) {
        const a = run[i - 1]
        const b = run[i]
        const seg: RailSeg = [a, b, railY(a[0], a[1]), railY(b[0], b[1])]
        const keys = new Set([this.key(a), this.key(b), this.key([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])])
        for (const k of keys) {
          const list = this.cells.get(k)
          if (list) list.push(seg)
          else this.cells.set(k, [seg])
        }
      }
  }
  private key([x, z]: XZ) {
    return railCell(Math.floor(x / RailGrid.CELL), Math.floor(z / RailGrid.CELL))
  }
  /** Each segment filed in the 3 × 3 cells round p, cell by cell, as `around` lists them. */
  private each([x, z]: XZ, f: (s: RailSeg) => void) {
    const cx = Math.floor(x / RailGrid.CELL)
    const cz = Math.floor(z / RailGrid.CELL)
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.cells.get(railCell(cx + dx, cz + dz))
        if (list) for (let i = 0; i < list.length; i++) f(list[i])
      }
  }
  /** How near the nearest rail passes, up to a cell's width. */
  distance(p: XZ): number {
    let best = Infinity
    this.each(p, ([a, b]) => {
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const t = MathUtils.clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1)
      best = Math.min(best, Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1]))
    })
    return best
  }
  /**
   * Whether any rail is filed in the cells `within` reads for a point in the box
   * (minX, minZ, maxX, maxZ): where none is, `within` is false all over it.
   */
  anyAround([minX, minZ, maxX, maxZ]: readonly [number, number, number, number]): boolean {
    const x1 = Math.floor(maxX / RailGrid.CELL) + 1
    const z1 = Math.floor(maxZ / RailGrid.CELL) + 1
    for (let cx = Math.floor(minX / RailGrid.CELL) - 1; cx <= x1; cx++)
      for (let cz = Math.floor(minZ / RailGrid.CELL) - 1; cz <= z1; cz++) if (this.cells.has(railCell(cx, cz))) return true
    return false
  }
  /** Whether a rail passes nearer than r (under a cell's width): `distance(p) < r`, stopping at the first. */
  within(p: XZ, r: number): boolean {
    const cx = Math.floor(p[0] / RailGrid.CELL)
    const cz = Math.floor(p[1] / RailGrid.CELL)
    const here = railCell(cx, cz)
    let any = this.railsAround.get(here)
    if (any === undefined) this.railsAround.set(here, (any = this.anyAround([p[0], p[1], p[0], p[1]])))
    if (!any) return false
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.cells.get(railCell(cx + dx, cz + dz))
        if (!list) continue
        for (let i = 0; i < list.length; i++) {
          const [a, b] = list[i]
          const ex = b[0] - a[0]
          const ez = b[1] - a[1]
          const t = MathUtils.clamp(((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (ex * ex + ez * ez || 1), 0, 1)
          if (Math.hypot(a[0] + ex * t - p[0], a[1] + ez * t - p[1]) < r) return true
        }
      }
    return false
  }
  /** The highest rail top where rails cross the segment p–q, or null where none does. */
  crossing(p: XZ, q: XZ): number | null {
    let top: number | null = null
    for (const c of this.crossings(p, q)) top = top === null ? c.y : Math.max(top, c.y)
    return top
  }
  /** Every rail crossing the segment p–q: how far along it (0 at p, 1 at q), and the rail top there. */
  crossings(p: XZ, q: XZ): { t: number; y: number }[] {
    const out: { t: number; y: number }[] = []
    const seen = new Set<RailSeg>()
    const test = (s: RailSeg) => {
      if (seen.has(s)) return
      seen.add(s)
      const [a, b, ya, yb] = s
      const d = (q[0] - p[0]) * (b[1] - a[1]) - (q[1] - p[1]) * (b[0] - a[0])
      if (!d) return
      const t = ((a[0] - p[0]) * (b[1] - a[1]) - (a[1] - p[1]) * (b[0] - a[0])) / d
      const u = ((a[0] - p[0]) * (q[1] - p[1]) - (a[1] - p[1]) * (q[0] - p[0])) / d
      if (t < 0 || t > 1 || u < 0 || u > 1) return
      out.push({ t, y: ya + (yb - ya) * u })
    }
    this.each(p, test)
    this.each(q, test)
    return out
  }
}

function resample(points: XZ[], step: number): XZ[] {
  const out: XZ[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  return out
}

/** A GeoJSON area's rings in scene metres: outer ring first, open; null if it is no area. */
export function areaRings(geometry: Geometry, projection: Projection): XZ[][][] {
  const ring = (r: Position[]) => {
    const pts = r.map((q) => projection.toScene([q[0], q[1]]))
    const [f, l] = [pts[0], pts[pts.length - 1]]
    if (pts.length > 1 && f[0] === l[0] && f[1] === l[1]) pts.pop()
    return pts
  }
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : []
  return polys.map((poly) => poly.map(ring)).filter((rings) => rings[0].length >= 3)
}

const centroid = (ring: XZ[]): XZ => {
  let x = 0
  let z = 0
  for (const p of ring) {
    x += p[0]
    z += p[1]
  }
  return [x / ring.length, z / ring.length]
}

/** Twice the signed area of a ring in x/z. */
const signedArea2 = (ring: XZ[]) => {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i]
    const [bx, bz] = ring[(i + 1) % ring.length]
    s += ax * bz - bx * az
  }
  return s
}

export interface CityInput {
  buildings: ContextCollection
  roads: ContextCollection
  green: ContextCollection
  /** The railway's rails in scene metres (RailwayContextData.rails). */
  rails: XZ[][]
  /** OSM ids of buildings drawn by something else (the car sheds, #128). */
  skip?: ReadonlySet<string>
  /** The subways under the rails (subway-layout.ts): their roads are drawn, and every road in a cut lies on its floor. */
  subways?: Subway[]
}

/** Features handled between two pauses of prepareCity, about a frame's worth. */
const PREPARE_BATCH = 1500

/** The whole city at once (prepareCitySteps, run to the end). */
export function prepareCity(...args: Parameters<typeof prepareCitySteps>): Map<string, CityTile> {
  const steps = prepareCitySteps(...args)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/**
 * The whole city, filed by tile: every footprint, road and green area in
 * scene metres, with the heights the tiles are built at. It pauses every
 * PREPARE_BATCH features, so the scene can spread the work over frames.
 */
export function* prepareCitySteps(
  input: CityInput,
  projection: Projection,
  ground: (x: number, z: number) => number,
  railY: (x: number, z: number) => number,
): Generator<void, Map<string, CityTile>> {
  let done = 0
  const step = () => ++done % PREPARE_BATCH === 0
  const tiles = new Map<string, CityTile>()
  const subways = input.subways ?? []
  const subwayRoads = new Set(subways.flatMap((s) => s.ids))
  const tile = (p: XZ) => {
    const k = tileKey(p)
    let t = tiles.get(k)
    if (!t) tiles.set(k, (t = { buildings: [], roads: [], green: [] }))
    return t
  }
  const rails = new RailGrid(input.rails, railY)
  /** Buildings that may have shops along a road, sorted out once the roads are in. */
  const shopping: CityBuilding[] = []
  const shopRoads = new SegmentGrid()

  for (const f of input.buildings.features) {
    if (step()) yield
    const p = f.properties
    if (input.skip?.has(String(p.id))) continue
    for (const rings of areaRings(f.geometry, projection)) {
      const mid = centroid(rings[0])
      const nearRail = rails.distance(mid)
      if (nearRail < ON_RAIL_M || (STATION_KINDS.has(p.building) && nearRail < STATION_NEAR_RAIL_M)) continue
      const { height, minHeight } = buildingHeight(p)
      let low = Infinity
      let sum = 0
      for (const [x, z] of rings[0]) {
        const y = ground(x, z)
        low = Math.min(low, y)
        sum += y
      }
      const mean = sum / rings[0].length
      const family = minHeight > 0 ? -1 : facadeFamily(p, height)
      const b: CityBuilding = {
        rings,
        baseY: minHeight > 0 ? mean + minHeight : low - FOOTING_M,
        topY: mean + height,
        raised: minHeight > 0,
        wall: pick(WALLS, p.id),
        roof: pick(ROOFS, p.id + 'r'),
        ...(family >= 0 && { facade: { family, seed: hash01(p.id) } }),
      }
      tile(mid).buildings.push(b)
      if (b.facade && SHOP_FAMILIES.has(family)) shopping.push(b)
    }
  }

  // Bridges first: each deck's height, and its ends, for the roads joining it to ramp to.
  type Way = { p: ContextProperties; points: XZ[] }
  const ways: Way[] = []
  for (const f of input.roads.features) {
    if (step()) yield
    const p = f.properties
    if (f.geometry.type !== 'LineString' || ((p.tunnel === 'yes' || Number(p.layer) < 0) && !subwayRoads.has(p.id))) continue
    ways.push({ p, points: f.geometry.coordinates.map((q) => projection.toScene([q[0], q[1]])) })
  }
  const endKey = ([x, z]: XZ) => `${Math.round(x * 10)},${Math.round(z * 10)}`
  const deckOf = new Map<Way, number>()
  for (const w of ways) {
    if (step()) yield
    if (w.p.bridge !== 'yes') continue
    let groundTop = -Infinity
    for (const [x, z] of w.points) groundTop = Math.max(groundTop, ground(x, z))
    let railTop: number | null = null
    for (let i = 1; i < w.points.length; i++) {
      const y = rails.crossing(w.points[i - 1], w.points[i])
      if (y !== null) railTop = railTop === null ? y : Math.max(railTop, y)
    }
    const flyover = Number(w.p.layer) >= 1 && MAIN_ROADS.has(w.p.highway)
    deckOf.set(w, Math.max(groundTop + (flyover ? FLYOVER_M : LOW_BRIDGE_M), railTop === null ? -Infinity : railTop + ROB_CLEARANCE_M))
  }
  // A bridge mapped as several ways is one deck: the highest of them, twice round to carry it along.
  const ends = new Map<string, number>()
  for (let pass = 0; pass < 2; pass++)
    for (const [w, deck] of deckOf) {
      const keys = [endKey(w.points[0]), endKey(w.points[w.points.length - 1])]
      const top = Math.max(deck, ...keys.map((k) => ends.get(k) ?? -Infinity))
      deckOf.set(w, top)
      for (const k of keys) ends.set(k, Math.max(ends.get(k) ?? -Infinity, top))
    }

  // Where ways meet: each node, with the ways through it, their half widths and ranks.
  const meets = new Map<string, { w: Way; half: number; rank: number; i: number }[]>()
  const rankOf = (p: ContextProperties) => (p.highway === 'pedestrian' ? 0 : (ROAD_RANK[p.highway] ?? 1))
  for (const w of ways) {
    if (step()) yield
    const seen = new Set<string>()
    w.points.forEach((q, i) => {
      const k = endKey(q)
      if (seen.has(k)) return
      seen.add(k)
      let list = meets.get(k)
      if (!list) meets.set(k, (list = []))
      list.push({ w, half: roadWidth(w.p) / 2, rank: rankOf(w.p), i })
    })
  }

  for (const w of ways) {
    if (step()) yield
    const junctions: { at: number; reach: number; rank: number }[] = []
    {
      let at = 0
      for (let i = 0; i < w.points.length; i++) {
        if (i) at += Math.hypot(w.points[i][0] - w.points[i - 1][0], w.points[i][1] - w.points[i - 1][1])
        let reach = 0
        let rank = -1
        // How far along this way the other's edge (and footpath) reaches, at this way's own edge: further the shallower they meet.
        const dir = (pts: XZ[], k: number): XZ => {
          const a = pts[Math.max(0, k - 1)]
          const b = pts[Math.min(pts.length - 1, k + 1)]
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
          return [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
        }
        const d = dir(w.points, i)
        const own = roadWidth(w.p) / 2 + walkOf(rankOf(w.p))
        for (const o of meets.get(endKey(w.points[i])) ?? [])
          if (o.w !== w) {
            const e = dir(o.w.points, o.i)
            // The same road carrying on as another way, nearly straight: no junction.
            const cross = Math.abs(d[0] * e[1] - d[1] * e[0])
            if (cross < ROAD_KIT.straightSin) continue
            const sin = Math.max(ROAD_KIT.minSin, cross)
            const cos = Math.abs(d[0] * e[0] + d[1] * e[1])
            reach = Math.max(reach, (o.half + walkOf(o.rank)) / sin + (own * cos) / sin)
            rank = Math.max(rank, o.rank)
          }
        if (rank >= 0) junctions.push({ at, reach, rank })
      }
    }
    const pts = resample(w.points, ROAD_STEP_M)
    const lift = ROAD_LIFT_M + (ROAD_RANK[w.p.highway] ?? 1) * ROAD_RANK_LIFT_M
    const deck = deckOf.get(w)
    // Over the rails: the points between the first and last rail it crosses, and a pier's distance on.
    let span: boolean[] | undefined
    if (deck !== undefined) {
      const along = [0]
      for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
      let from = Infinity
      let to = -Infinity
      for (let i = 1; i < pts.length; i++)
        if (rails.crossing(pts[i - 1], pts[i]) !== null) {
          from = Math.min(from, along[i - 1])
          to = Math.max(to, along[i])
        }
      if (from <= to) span = along.map((a) => a >= from - ROB_PIER_PAST_M && a <= to + ROB_PIER_PAST_M)
    }
    let ys: number[]
    if (deck !== undefined) ys = pts.map(() => deck + lift)
    else {
      ys = pts.map(([x, z]) => ground(x, z) + lift)
      // Ramped up to a bridge it joins, at either end.
      const along = [0]
      for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
      const total = along[along.length - 1]
      for (const [end, from] of [
        [ends.get(endKey(w.points[0])), (i: number) => along[i]],
        [ends.get(endKey(w.points[w.points.length - 1])), (i: number) => total - along[i]],
      ] as const) {
        if (end === undefined) continue
        for (let i = 0; i < pts.length; i++) {
          const t = from(i) / RAMP_M
          if (t >= 1) continue
          const y = end + lift + (ys[i] - end - lift) * (t * t * (3 - 2 * t))
          ys[i] = Math.max(ys[i], y)
        }
      }
    }
    // Down into a subway's cut, on its floor, and dark under its deck.
    let shade: number[] | undefined
    if (deck === undefined && subways.length)
      for (let i = 0; i < pts.length; i++) {
        const floor = subwayFloor(subways, pts[i][0], pts[i][1], ground(pts[i][0], pts[i][1]))
        if (floor === null) continue
        ys[i] = Math.min(ys[i], floor + lift)
        if (underDeck(subways, pts[i][0], pts[i][1])) (shade ??= pts.map(() => 1))[i] = UNDER_DECK_SHADE
      }
    const highway = w.p.highway
    const colour = highway === 'pedestrian' ? ROAD_COLOURS.foot : MAIN_ROADS.has(highway) ? ROAD_COLOURS.main : ROAD_COLOURS.minor
    const width = roadWidth(w.p)
    const rank = rankOf(w.p)
    const cum = [0]
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    if (rank > 0 && deck === undefined) for (let i = 0; i + 1 < pts.length; i++) shopRoads.add(pts[i], pts[i + 1], width / 2 + SHOP_REACH_M)
    // Cut long roads at about a tile, overlapping a point so the pieces meet.
    const piece = Math.round(CITY_TILE_M / ROAD_STEP_M)
    for (let a = 0; a < pts.length - 1; a += piece) {
      const b = Math.min(pts.length, a + piece + 1)
      tile(pts[a]).roads.push({
        points: pts.slice(a, b),
        ys: ys.slice(a, b),
        width,
        colour,
        bridge: deck !== undefined,
        rank,
        along0: cum[a],
        ...(w.p.oneway === 'yes' && { oneway: true }),
        ...(junctions.length && { junctions: junctions.filter((j) => j.at + j.reach + ROAD_KIT.zebraReach >= cum[a] && j.at - j.reach - ROAD_KIT.zebraReach <= cum[b - 1]) }),
        ...(deck !== undefined && { start: a, ...(span && { span: span.slice(a, b) }) }),
        ...(shade && { shade: shade.slice(a, b) }),
      })
    }
  }

  pairCarriageways([...tiles.values()].flatMap((t) => t.roads))

  // Shops along every wall of a building facing a road close by.
  for (const b of shopping) {
    if (step()) yield
    const ring = b.rings[0]
    const shop = ring.map((a, i) => {
      const c = ring[(i + 1) % ring.length]
      return Math.hypot(c[0] - a[0], c[1] - a[1]) >= 2.5 && shopRoads.near([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2])
    })
    if (shop.some(Boolean)) b.facade!.shop = shop
  }

  for (const f of input.green.features) {
    const p = f.properties
    const colour = GREEN_COLOURS[p.leisure ?? ''] ?? GREEN_COLOURS[p.landuse ?? ''] ?? GREEN_COLOURS[p.natural ?? ''] ?? GREEN_DEFAULT
    for (const rings of areaRings(f.geometry, projection))
      if (Math.abs(signedArea2(rings[0])) / 2 <= GREEN_MAX_M2) tile(centroid(rings[0])).green.push({ rings, colour, kind: p.leisure ?? p.landuse ?? p.natural })
  }
  return tiles
}

/** Geometry arrays for one mesh: per-vertex position, normal and colour, and triangles. */
export interface CityStrip {
  positions: number[]
  normals: number[]
  colours: number[]
  indices: number[]
  /**
   * The buildings' only (#116): per vertex, where on its façade it is: bays along the
   * wall (whole bays to each wall, counted on round the building), storeys up from the
   * street, the family (FACADE_FAMILIES; -1 none, a roof; +8 where shops line the wall),
   * and its storeys to the top whole, plus the building's seed (0–1).
   */
  facade?: number[]
  /** The buildings' only: per vertex, the bays where its wall starts and ends (0, 0 on a roof), so the façade's relief is read on its own wall. */
  facadeWall?: number[]
  /**
   * The roads' only (#116): per vertex, across the carriageway from its middle
   * (metres, + to the right), along its way (metres), its half width, and what the
   * surface is (ROAD_CODE, or roadCode for a carriageway's markings).
   */
  road?: number[]
}
const strip = (): CityStrip => ({ positions: [], normals: [], colours: [], indices: [] })

export interface CityTileGeometry {
  buildings: CityStrip
  roads: CityStrip
  /** The roads' footpaths, kerbs and medians: drawn only near the camera (City.tsx). */
  kerbs: CityStrip
  green: CityStrip
}

/** Triangles of a polygon (outer ring and holes), each wound to face up (+y), as index triples into the rings in order. */
function triangulate(rings: XZ[][]): [number, number, number][] {
  const all = rings.flat()
  const faces = ShapeUtils.triangulateShape(
    rings[0].map(([x, z]) => new Vector2(x, z)),
    rings.slice(1).map((r) => r.map(([x, z]) => new Vector2(x, z))),
  )
  return faces.map(([a, b, c]) => {
    const cross = (all[b][0] - all[a][0]) * (all[c][1] - all[a][1]) - (all[b][1] - all[a][1]) * (all[c][0] - all[a][0])
    return cross < 0 ? [a, b, c] : [a, c, b]
  })
}

function addBuilding(out: CityStrip, b: CityBuilding) {
  const { positions: P, normals: N, colours: C, indices: I } = out
  const F = (out.facade ??= [])
  const FW = (out.facadeWall ??= [])
  let w0 = 0
  let w1 = 0
  let fu = 0
  let fv = 0
  let fam = -1
  const street = b.baseY + FOOTING_M
  const storeys = b.facade ? Math.max(1, Math.floor((b.topY - street) / LEVEL_M + 0.15)) : 0
  const fw = storeys + (b.facade?.seed ?? 0) * 0.999
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, c: [number, number, number], shade = 1) => {
    P.push(x, y, z)
    N.push(nx, ny, nz)
    C.push(c[0] * shade, c[1] * shade, c[2] * shade)
    F.push(fu, fv, fam, fw)
    FW.push(w0, w1)
    return P.length / 3 - 1
  }
  // Walls: every edge of every ring, its own four corners, facing out of the building.
  let bays = 0
  b.rings.forEach((ring, r) => {
    const out = (signedArea2(ring) > 0) === (r === 0) ? 1 : -1
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i]
      const [bx, bz] = ring[(i + 1) % ring.length]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 0.05) continue
      const nx = (out * (bz - az)) / len
      const nz = (out * -(bx - ax)) / len
      // Whole bays to the wall, near BAY_M each; an inner courtyard's walls, none.
      const n = Math.max(1, Math.round(len / FACADE_BAY_M))
      fam = b.facade && r === 0 ? b.facade.family + (b.facade.shop?.[i] ? 8 : 0) : -1
      const low = (b.baseY - street) / LEVEL_M
      const high = (b.topY - street) / LEVEL_M
      // A little darker low down, as the dirt is on the real ones.
      w0 = bays
      w1 = bays + n
      fu = bays
      fv = low
      const ab = push(ax, b.baseY, az, nx, 0, nz, b.wall, 0.86)
      fu = bays + n
      const bb = push(bx, b.baseY, bz, nx, 0, nz, b.wall, 0.86)
      fv = high
      const bt = push(bx, b.topY, bz, nx, 0, nz, b.wall)
      fu = bays
      const at = push(ax, b.topY, az, nx, 0, nz, b.wall)
      bays += n
      if (out > 0) I.push(ab, bt, bb, ab, at, bt)
      else I.push(ab, bb, bt, ab, bt, at)
    }
  })
  // The roof, and under a canopy its underside.
  fam = -1
  w0 = w1 = 0
  const all = b.rings.flat()
  const faces = triangulate(b.rings)
  const roof = all.map(([x, z]) => push(x, b.topY, z, 0, 1, 0, b.roof))
  for (const [a, c, d] of faces) I.push(roof[a], roof[c], roof[d])
  if (b.raised) {
    const under = all.map(([x, z]) => push(x, b.baseY, z, 0, -1, 0, b.roof, 0.7))
    for (const [a, c, d] of faces) I.push(under[a], under[d], under[c])
  }
}

/** A box standing on the ground plan: centred at (x, z), its length along (dx, dz), from y0 up to y1. Its four sides and its underside. */
function addBox(out: CityStrip, x: number, z: number, dx: number, dz: number, along: number, across: number, y0: number, y1: number, c: [number, number, number], top = false) {
  const { positions: P, normals: N, colours: C, indices: I } = out
  const ax = (dx * along) / 2
  const az = (dz * along) / 2
  const cx = (-dz * across) / 2
  const cz = (dx * across) / 2
  const corners: XZ[] = [
    [x - ax - cx, z - az - cz],
    [x + ax - cx, z + az - cz],
    [x + ax + cx, z + az + cz],
    [x - ax + cx, z - az + cz],
  ]
  const quad = (q: [number, number, number][], n: [number, number, number], shade: number) => {
    const o = P.length / 3
    for (const v of q) {
      P.push(...v)
      N.push(...n)
      C.push(c[0] * shade, c[1] * shade, c[2] * shade)
    }
    I.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }
  for (let i = 0; i < 4; i++) {
    const [px, pz] = corners[i]
    const [qx, qz] = corners[(i + 1) % 4]
    const len = Math.hypot(qx - px, qz - pz) || 1
    quad(
      [
        [px, y0, pz],
        [qx, y0, qz],
        [qx, y1, qz],
        [px, y1, pz],
      ],
      [(qz - pz) / len, 0, -(qx - px) / len],
      0.92,
    )
  }
  quad(
    corners.map(([px, pz]) => [px, y0, pz]),
    [0, -1, 0],
    0.7,
  )
  if (top)
    quad(
      corners.map(([px, pz]) => [px, y1, pz]),
      [0, 1, 0],
      1,
    )
}

/** A bridge's furniture: plate girders along its span over the rails, crash barriers elsewhere, and piers. */
function addBridgeParts(out: CityStrip, r: CityRoad, ground: (x: number, z: number) => number) {
  const n = r.points.length
  const half = r.width / 2
  const onSpan = (i: number) => r.span?.[i] ?? false
  for (let i = 0; i < n - 1; i++) {
    const [ax, az] = r.points[i]
    const [bx, bz] = r.points[i + 1]
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 0.01) continue
    const dx = (bx - ax) / len
    const dz = (bz - az) / len
    const y = (r.ys[i] + r.ys[i + 1]) / 2
    const girder = onSpan(i) && onSpan(i + 1)
    for (const side of [-1, 1]) {
      const thick = girder ? GIRDER_THICK_M : BARRIER_THICK_M
      const off = half + thick / 2 - (girder ? 0 : thick)
      const mx = (ax + bx) / 2 - dz * side * off
      const mz = (az + bz) / 2 + dx * side * off
      if (girder) {
        const foot = y - DECK_DEPTH_M - GIRDER_DOWN_M
        const top = y + GIRDER_UP_M
        addBox(out, mx, mz, dx, dz, len, thick, foot, top, STEEL)
        for (const [y0, y1] of [
          [top - FLANGE_M[1], top],
          [foot, foot + FLANGE_M[1]],
        ])
          addBox(out, mx, mz, dx, dz, len, FLANGE_M[0], y0, y1, STEEL, true)
        // Stiffeners on the web's outer face.
        const ribs = Math.max(1, Math.round(len / STIFFENER_M))
        for (let k = 0; k < ribs; k++) {
          const t = (k + 0.5) / ribs - 0.5
          addBox(out, mx + dx * len * t - dz * side * (thick / 2 + 0.1), mz + dz * len * t + dx * side * (thick / 2 + 0.1), dx, dz, 0.14, 0.2, foot + FLANGE_M[1], top - FLANGE_M[1], STEEL)
        }
      } else addBox(out, mx, mz, dx, dz, len, thick, y - 0.05, y + BARRIER_UP_M, CONCRETE, true)
    }
  }
  // Piers: at each end of the span, and every few points off it where the deck stands clear of the ground.
  const start = r.start ?? 0
  for (let i = 0; i < n; i++) {
    const end = r.span !== undefined && ((i > 0 && onSpan(i) !== onSpan(i - 1)) || (i < n - 1 && onSpan(i) !== onSpan(i + 1)))
    // An end is the span's own point, not the one just off it.
    const spanEnd = end && onSpan(i)
    if (!spanEnd && (onSpan(i) || (start + i) % PIER_EVERY !== 0)) continue
    const [x, z] = r.points[i]
    const a = r.points[Math.max(0, i - 1)]
    const b = r.points[Math.min(n - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const dx = (b[0] - a[0]) / len
    const dz = (b[1] - a[1]) / len
    const under = r.ys[i] - DECK_DEPTH_M
    const floor = ground(x, z)
    if (under - floor < PIER_MIN_M) continue
    const capTop = under - (spanEnd ? GIRDER_DOWN_M : 0)
    const capBottom = capTop - PIER_CAP_M[1]
    addBox(out, x, z, dx, dz, PIER_CAP_M[0], r.width + (spanEnd ? 2 * GIRDER_THICK_M : 0), capBottom, capTop, PIER)
    const offsets = r.width > PIER_TWIN_WIDTH_M ? [-r.width / 4, r.width / 4] : [0]
    for (const o of offsets) addBox(out, x - dz * o, z + dx * o, dx, dz, PIER_COLUMN_M, PIER_COLUMN_M, floor - 1, capBottom, PIER)
  }
}

/** A road's footpath width by its rank (0 for none). */
function walkOf(rank: number): number {
  return rank >= ROAD_KIT.paintRank ? ROAD_KIT.walkMain : rank >= ROAD_KIT.walkRank ? ROAD_KIT.walk : 0
}

/** A row across a road: where, which way, how far along, and what its surface is there. */
interface RoadRow {
  x: number
  z: number
  y: number
  /** Right of travel, seen from above. */
  rx: number
  rz: number
  along: number
  /** Footpaths and medians run here (off in a junction). */
  open: boolean
  code: number
  shade: number
}

const PAVING = rgb('#8f887c')
const KERB_STONE = rgb('#aaa497')
const KERB_PAINT = rgb('#8d7f48')
const MEDIAN_TOP = rgb('#86827a')

/**
 * A road's rows: one at each of its points, and a pair (before, after) wherever a
 * junction or a zebra starts or ends, so its surface changes there sharply.
 */
function roadRows(r: CityRoad, median: boolean): RoadRow[] {
  const n = r.points.length
  const al = [r.along0 ?? 0]
  for (let i = 1; i < n; i++) al.push(al[i - 1] + Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]))
  const right = r.points.map((_, i) => {
    const a = r.points[Math.max(0, i - 1)]
    const b = r.points[Math.min(n - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len] as XZ
  })
  const oneway = r.oneway ?? false
  const base = r.rank === 0 ? ROAD_CODE.paving : r.rank < ROAD_KIT.markRank ? ROAD_CODE.plain : roadCode(r.rank, oneway, median, false)
  // Junctions (merged where they overlap) and the zebras just outside them; none on a deck.
  const cuts: [number, number][] = []
  const zebras: [number, number][] = []
  if (!r.bridge) {
    const own = (r.junctions ?? []).map((j) => ({ ...j, from: j.at - j.reach - ROAD_KIT.corner, to: j.at + j.reach + ROAD_KIT.corner }))
    for (const j of [...own].sort((a, b) => a.from - b.from)) {
      const last = cuts[cuts.length - 1]
      if (last && j.from <= last[1]) last[1] = Math.max(last[1], j.to)
      else cuts.push([j.from, j.to])
    }
    for (const j of own) {
      if (Math.min(j.rank, r.rank) < ROAD_KIT.zebraRank || Math.max(j.rank, r.rank) < ROAD_KIT.zebraMain || base < 0) continue
      const cut = cuts.find((c) => c[0] <= j.from && c[1] >= j.to)!
      for (const band of [
        [cut[0] - ROAD_KIT.zebraGap - ROAD_KIT.zebra, cut[0] - ROAD_KIT.zebraGap],
        [cut[1] + ROAD_KIT.zebraGap, cut[1] + ROAD_KIT.zebraGap + ROAD_KIT.zebra],
      ] as [number, number][])
        if (!cuts.some((c) => c[0] < band[1] && c[1] > band[0]) && !zebras.some((z) => z[0] === band[0])) zebras.push(band)
    }
  }
  const state = (t: number) => {
    if (cuts.some((c) => t > c[0] && t < c[1])) return { open: false, code: r.rank === 0 ? ROAD_CODE.paving : ROAD_CODE.plain }
    if (zebras.some((z) => t > z[0] && t < z[1])) return { open: true, code: base + 32 }
    return { open: true, code: base }
  }
  const at = (t: number, side: number): RoadRow => {
    let i = 0
    while (i < n - 2 && al[i + 1] < t) i++
    const f = MathUtils.clamp((t - al[i]) / (al[i + 1] - al[i] || 1), 0, 1)
    const lerp = (a: number, b: number) => a + (b - a) * f
    let rx = lerp(right[i][0], right[i + 1][0])
    let rz = lerp(right[i][1], right[i + 1][1])
    const len = Math.hypot(rx, rz) || 1
    rx /= len
    rz /= len
    const sh = r.shade ? lerp(r.shade[i], r.shade[i + 1]) : 1
    return { x: lerp(r.points[i][0], r.points[i + 1][0]), z: lerp(r.points[i][1], r.points[i + 1][1]), y: lerp(r.ys[i], r.ys[i + 1]), rx, rz, along: t, ...state(t + side * 1e-3), shade: sh }
  }
  const marks = [...cuts.flat(), ...zebras.flat()].filter((t) => t > al[0] + 1e-3 && t < al[n - 1] - 1e-3)
  const stops = [...al.map((t) => ({ t, mark: false })), ...marks.map((t) => ({ t, mark: true }))].sort((a, b) => a.t - b.t)
  const rows: RoadRow[] = []
  for (const { t, mark } of stops) {
    if (mark) rows.push(at(t, -1), at(t, 1))
    else if (!marks.some((m) => Math.abs(m - t) < 1e-3)) {
      const i = al.indexOf(t)
      rows.push({ x: r.points[i][0], z: r.points[i][1], y: r.ys[i], rx: right[i][0], rz: right[i][1], along: t, ...state(t), shade: r.shade?.[i] ?? 1 })
    }
  }
  return rows
}

/** Raised strips along a road, over its open rows: a footpath or a median, from `a` to `b` across (metres, + right), `h` high. */
function addKerbed(
  out: CityStrip,
  rows: RoadRow[],
  half: number,
  a: number,
  b: number,
  h: number,
  top: [number, number, number],
  topCode: number,
  face: [number, number, number],
  faceCode: number,
  /** Which side is away from the road (-1 at a, 1 at b, 0 neither): its face slopes down to the ground as a verge. */
  outer = 0,
) {
  const { positions: P, normals: N, colours: C, indices: I } = out
  const R = out.road!
  const vert = (row: RoadRow, across: number, y: number, nx: number, ny: number, nz: number, c: readonly number[], code: number) => {
    P.push(row.x + row.rx * across, y, row.z + row.rz * across)
    N.push(nx, ny, nz)
    C.push(c[0] * row.shade, c[1] * row.shade, c[2] * row.shade)
    R.push(across, row.along, half, code)
  }
  const drop = h + ROAD_KIT.drop
  // A face's foot, out by `verge` where it slopes; its normal tilted up to match.
  const verge = ROAD_KIT.verge
  const tilt = Math.hypot(verge, drop)
  const aOut = outer < 0 ? verge : 0
  const bOut = outer > 0 ? verge : 0
  const an = outer < 0 ? [drop / tilt, verge / tilt] : [1, 0]
  const bn = outer > 0 ? [drop / tilt, verge / tilt] : [1, 0]
  const aFace = outer < 0 ? KERB_STONE : face
  const bFace = outer > 0 ? KERB_STONE : face
  const aCode = outer < 0 ? ROAD_CODE.kerb : faceCode
  const bCode = outer > 0 ? ROAD_CODE.kerb : faceCode
  for (let i = 0; i < rows.length; ) {
    if (!rows[i].open) {
      i++
      continue
    }
    let j = i
    while (j + 1 < rows.length && rows[j + 1].open) j++
    if (j > i) {
      const first = P.length / 3
      for (let k = i; k <= j; k++) {
        const w = rows[k]
        // Faces at a, the top, faces at b: each edge twice, for its own normal.
        vert(w, a - aOut, w.y - drop, -w.rx * an[0], an[1], -w.rz * an[0], aFace, aCode)
        vert(w, a, w.y + h, -w.rx * an[0], an[1], -w.rz * an[0], aFace, aCode)
        vert(w, a, w.y + h, 0, 1, 0, top, topCode)
        vert(w, b, w.y + h, 0, 1, 0, top, topCode)
        vert(w, b, w.y + h, w.rx * bn[0], bn[1], w.rz * bn[0], bFace, bCode)
        vert(w, b + bOut, w.y - drop, w.rx * bn[0], bn[1], w.rz * bn[0], bFace, bCode)
      }
      for (let k = 0; k < j - i; k++) {
        const u = first + k * 6
        for (const e of [0, 2, 4]) I.push(u + e, u + e + 1, u + e + 6, u + e + 1, u + e + 7, u + e + 6)
      }
      // Its ends, closed.
      for (const [w, sign] of [
        [rows[i], -1],
        [rows[j], 1],
      ] as const) {
        const dx = w.rz * sign
        const dz = -w.rx * sign
        const e = P.length / 3
        for (const [across, y] of [
          [a - aOut, w.y - drop],
          [a, w.y + h],
          [b, w.y + h],
          [b + bOut, w.y - drop],
        ])
          vert(w, across, y, dx, 0, dz, KERB_STONE, ROAD_CODE.kerb)
        I.push(e, e + 1, e + 2, e, e + 2, e + 3)
      }
    }
    i = j + 1
  }
}

/** A dual carriageway's halves this far apart, edge to edge, or less, share one median between them. */
const PAIR_GAP_M = 16
/**
 * The two halves of a dual carriageway are two one-way ways in OSM, each with
 * its median side on its right: find each main one-way road's other half
 * running the other way off its right, and give it `medianGap`, half the gap
 * between their edges, so the two side medians meet in the middle instead of
 * leaving open ground between them (#116). Taken low across the road's
 * points, so it never reaches over where the halves come closer.
 */
export function pairCarriageways(roads: CityRoad[]) {
  const halves = roads.filter((r) => r.oneway && r.rank >= ROAD_KIT.paintRank && !r.bridge && r.points.length >= 2)
  const box = halves.map((r) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const [x, z] of r.points) {
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      z0 = Math.min(z0, z)
      z1 = Math.max(z1, z)
    }
    return [x0, z0, x1, z1]
  })
  const dirAt = (pts: XZ[], i: number): XZ => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
  }
  halves.forEach((r, ri) => {
    const reach = r.width / 2 + PAIR_GAP_M + 20
    const near = halves.filter(
      (_, qi) => qi !== ri && box[qi][0] <= box[ri][2] + reach && box[qi][2] >= box[ri][0] - reach && box[qi][1] <= box[ri][3] + reach && box[qi][3] >= box[ri][1] - reach,
    )
    if (!near.length) return
    const gaps: number[] = []
    for (let i = 0; i < r.points.length; i++) {
      const p = r.points[i]
      const d = dirAt(r.points, i)
      const right: XZ = [-d[1], d[0]]
      let best = Infinity
      for (const q of near) {
        for (let k = 0; k < q.points.length - 1; k++) {
          const a = q.points[k]
          const b = q.points[k + 1]
          const ex = b[0] - a[0]
          const ez = b[1] - a[1]
          const l2 = ex * ex + ez * ez || 1
          const t = MathUtils.clamp(((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / l2, 0, 1)
          const vx = a[0] + ex * t - p[0]
          const vz = a[1] + ez * t - p[1]
          const l = Math.sqrt(l2)
          // The other half runs the other way, abeam on this one's right.
          if ((ex * d[0] + ez * d[1]) / l > -0.8 || Math.abs(vx * d[0] + vz * d[1]) > 4) continue
          const across = vx * right[0] + vz * right[1]
          const gap = across - r.width / 2 - q.width / 2
          if (across > 0 && gap > 0 && gap < PAIR_GAP_M) best = Math.min(best, gap)
        }
      }
      if (best < Infinity) gaps.push(best)
    }
    // Paired along most of its length: half the gap, from low among its points.
    if (gaps.length < r.points.length * 0.5) return
    gaps.sort((a, b) => a - b)
    const half = gaps[Math.floor(gaps.length * 0.2)] / 2
    if (half > ROAD_KIT.medianSide) r.medianGap = half
  })
}

function addRoad(out: CityStrip, kerbs: CityStrip, r: CityRoad, ground: (x: number, z: number) => number) {
  kerbs.road ??= []
  const { positions: P, normals: N, colours: C, indices: I } = out
  const R = (out.road ??= [])
  const n = r.points.length
  if (n < 2) return
  const half = r.width / 2
  const oneway = r.oneway ?? false
  const median = !oneway && r.rank >= ROAD_KIT.paintRank && r.width >= ROAD_KIT.medianWidth
  // A deck keeps a row to each point: its sides and parts are built on them.
  const rows = r.bridge ? roadRows({ ...r, junctions: undefined }, median) : roadRows(r, median)
  const first = P.length / 3
  for (const w of rows) {
    P.push(w.x - w.rx * half, w.y, w.z - w.rz * half, w.x + w.rx * half, w.y, w.z + w.rz * half)
    N.push(0, 1, 0, 0, 1, 0)
    const k = w.shade
    C.push(r.colour[0] * k, r.colour[1] * k, r.colour[2] * k, r.colour[0] * k, r.colour[1] * k, r.colour[2] * k)
    R.push(-half, w.along, half, w.code, half, w.along, half, w.code)
  }
  for (let i = 0; i < rows.length - 1; i++) {
    const l = first + i * 2
    I.push(l, l + 1, l + 2, l + 1, l + 3, l + 2)
  }
  // Footpaths behind kerbs, and medians.
  const painted = r.rank >= ROAD_KIT.paintKerbRank ? ROAD_CODE.painted : ROAD_CODE.kerb
  const paintColour = painted === ROAD_CODE.painted ? KERB_PAINT : KERB_STONE
  if (median) {
    const m = ROAD_KIT.median / 2
    addKerbed(kerbs, rows, half, -m, m, ROAD_KIT.medianTop, MEDIAN_TOP, ROAD_CODE.kerb, KERB_PAINT, ROAD_CODE.painted)
  }
  if (!r.bridge && !r.shade && r.rank >= ROAD_KIT.walkRank) {
    const walk = walkOf(r.rank)
    const sideMedian = oneway && r.rank >= ROAD_KIT.paintRank
    addKerbed(kerbs, rows, half, -half - walk, -half, ROAD_KIT.kerb, PAVING, ROAD_CODE.paving, paintColour, painted, -1)
    if (sideMedian) addKerbed(kerbs, rows, half, half, half + Math.max(ROAD_KIT.medianSide, r.medianGap ?? 0), ROAD_KIT.medianTop, MEDIAN_TOP, ROAD_CODE.kerb, KERB_PAINT, ROAD_CODE.painted)
    else addKerbed(kerbs, rows, half, half, half + walk, ROAD_KIT.kerb, PAVING, ROAD_CODE.paving, paintColour, painted, 1)
  }
  // The deck's sides and parts take no surface of the kit.
  const pad = () => {
    while (R.length / 4 < P.length / 3) R.push(0, 0, 0, ROAD_CODE.none)
  }
  if (!r.bridge) return pad()
  // A bridge's deck: its two sides, down DECK_DEPTH_M, and its underside.
  pad()
  const deck = P.length / 3
  for (let i = 0; i < n; i++)
    for (const s of [0, 1]) {
      const o = (first + i * 2 + s) * 3
      P.push(P[o], P[o + 1] - DECK_DEPTH_M, P[o + 2])
      N.push(0, -1, 0)
      C.push(0.62, 0.6, 0.56)
    }
  // The sides need their own normals, out to either side: one more pair of rows each.
  const sides = P.length / 3
  for (let i = 0; i < n; i++) {
    const a = r.points[Math.max(0, i - 1)]
    const b = r.points[Math.min(n - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const rx = -(b[1] - a[1]) / len
    const rz = (b[0] - a[0]) / len
    for (const s of [0, 1]) {
      const sign = s ? 1 : -1
      for (const src of [first + i * 2 + s, deck + i * 2 + s]) {
        const o = src * 3
        P.push(P[o], P[o + 1], P[o + 2])
        N.push(sign * rx, 0, sign * rz)
        C.push(0.7, 0.68, 0.63)
      }
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const u = deck + i * 2
    // Underside, facing down.
    I.push(u, u + 2, u + 1, u + 1, u + 2, u + 3)
    const s = sides + i * 4
    // Left side (top, bottom) then right side (top, bottom); the material is two-sided.
    I.push(s, s + 1, s + 4, s + 4, s + 1, s + 5)
    I.push(s + 2, s + 6, s + 3, s + 3, s + 6, s + 7)
  }
  addBridgeParts(out, r, ground)
  pad()
}

/** Split a triangle until no edge is longer than GREEN_EDGE_M. */
function subdivide(a: XZ, b: XZ, c: XZ, out: XZ[][]) {
  const d = (p: XZ, q: XZ) => Math.hypot(p[0] - q[0], p[1] - q[1])
  const ab = d(a, b)
  const bc = d(b, c)
  const ca = d(c, a)
  const longest = Math.max(ab, bc, ca)
  if (longest <= GREEN_EDGE_M) {
    out.push([a, b, c])
    return
  }
  const mid = (p: XZ, q: XZ): XZ => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  if (longest === ab) {
    const m = mid(a, b)
    subdivide(a, m, c, out)
    subdivide(m, b, c, out)
  } else if (longest === bc) {
    const m = mid(b, c)
    subdivide(a, b, m, out)
    subdivide(a, m, c, out)
  } else {
    const m = mid(c, a)
    subdivide(a, b, m, out)
    subdivide(m, b, c, out)
  }
}

function addGreen(out: CityStrip, g: CityGreen, ground: (x: number, z: number) => number) {
  const { positions: P, normals: N, colours: C, indices: I } = out
  const all = g.rings.flat()
  const tris: XZ[][] = []
  for (const [a, b, c] of triangulate(g.rings)) subdivide(all[a], all[b], all[c], tris)
  for (const tri of tris)
    for (const [x, z] of tri) {
      P.push(x, ground(x, z) + GREEN_LIFT_M, z)
      N.push(0, 1, 0)
      C.push(...g.colour)
      I.push(P.length / 3 - 1)
    }
}

/** One tile's meshes, as arrays. */
export function buildCityTile(tile: CityTile, ground: (x: number, z: number) => number): CityTileGeometry {
  const out = { buildings: strip(), roads: strip(), kerbs: strip(), green: strip() }
  for (const b of tile.buildings) addBuilding(out.buildings, b)
  for (const r of tile.roads) addRoad(out.roads, out.kerbs, r, ground)
  for (const g of tile.green) addGreen(out.green, g, ground)
  return out
}
