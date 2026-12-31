/**
 * Where the lineside equipment stands (#126):
 *
 * - cable troughs along both cesses, on the ballast bed just beyond the
 *   outermost Track, broken wherever a rail, a platform or a bridge leaves
 *   no room;
 * - a location box beside each turnout's toe, on whichever side is clear,
 *   always on the bed;
 * - a relay hut at each station, a little way off its platforms' ends;
 * - boundary walls along the railway's edge through the city, south of
 *   Virar, and a fence beyond, broken at stations, bridges, roads and
 *   buildings, never closer than WALL_CLEAR to any rail;
 * - railings between neighbouring tracks along each station and beyond its
 *   ends (#147), halfway between them, broken wherever a rail comes within
 *   RAILING_CLEAR (a crossover), a platform, a road or a bridge;
 * - tufts of grass, dry mostly, on both cesses past the ballast's foot (inside
 *   the wall where one stands) and down the middle of the wide gaps between
 *   the track pairs, in patches, as the cab ride shows them all the way out.
 *
 * Troughs and boxes stand on the ballast bed, huts and walls on the ground.
 * Pieces are posed by `away`, the unit vector from the track outward: the
 * kit's pieces have the track on their -x side.
 */
import type { NetworkData } from '../data/network-types'
import type { TrackLayout } from '../data/track-layout'
import { surveyedBoundary } from '../data/boundary-survey'
import { AreaIndex, BED_REACH_M, frameAt, SegGrid, StripIndex, type Pt } from './lineside-place'
import { mix3 } from './hash'
import { RailIndex } from './platform-layout'
import type { TrainTrack } from './track-geometry'

export interface EquipmentPlace {
  TROUGH_GAP: number
  TROUGH_CLEAR: number
  BOX_CLEAR: number
  HUT_GAP: number
  HUT_CLEAR: number
  HUT_FROM_STATION: number
  WALL_GAP: number
  WALL_CLEAR: number
  WALL_STEP: number
  STATION_GAP: number
  RAILING_GAP: number
  RAILING_GAP_MAX: number
  RAILING_REACH: number
  RAILING_CLEAR: number
  TUFT_STEP: number
  TUFT_CLEAR: number
  TUFT_REACH: number
  TUFT_GAP_MIN: number
  TUFT_PATCH: number
  TUFT_COVER: number
  BOX_FENCE_SHARE: number
  CLUTTER_STEP: number
  CLUTTER_SHARE: number
  CLUTTER_GAP: number
  CLUTTER_CLEAR: number
}

export type WallStyle = 'wall-precast' | 'wall-brick' | 'fence' | 'palisade'

/** A piece's spot: its centre on the ground, and the way out from the track. */
export interface Spot {
  x: number
  z: number
  away: Pt
  /** A location box inside a picket fence. */
  fenced?: boolean
}

/** What lies about the cess: spare sleepers stacked, spare rails, rubble. */
export const CLUTTER_KINDS = ['sleeper-stack', 'spare-rails', 'rubble'] as const
const CLUTTER_MIX = [0.35, 0.25, 0.4]
/** The box fence's reach toward the track past the box's own face (kit: its GAP). */
const BOX_FENCE_REACH_M = 0.35
export interface Clutter extends Spot {
  kind: (typeof CLUTTER_KINDS)[number]
  /** Its length along the line, for the ends' clearance. */
  length: number
  /** Within the ballast bed's reach: it lies on the bed, not the ground. */
  bed: boolean
}

/** One bay of a wall or fence, from `a` to `b`, `away` from the track. */
export interface Bay {
  style: WallStyle
  a: Pt
  b: Pt
  away: Pt
}

export interface Equipment {
  troughs: Pt[][]
  boxes: Spot[]
  huts: (Spot & { stationId: string })[]
  bays: Bay[]
  /** Railing bays between tracks, from `a` to `b`, standing on the ballast bed. */
  railings: { a: Pt; b: Pt; away: Pt }[]
  /** Clumps of grass on the ground: which kind (TUFT_KINDS), turned about its foot, sized; TUFT_CLUMP tufts each. */
  tufts: Tuft[]
  /** Spare sleepers, rails and rubble lying in the cess. */
  clutter: Clutter[]
}

export const TUFT_KINDS = ['tuft-dry', 'tuft-green', 'tuft-tall'] as const
export interface Tuft {
  x: number
  z: number
  kind: number
  turn: number
  size: number
  /** Within the ballast bed's reach: it stands on the bed, not the ground. */
  bed: boolean
}
/** Each spot is a clump of this many tufts (the scene spreads them), within TUFT_CLUMP_R of it. */
export const TUFT_CLUMP = 6
export const TUFT_CLUMP_R = 1.0
/** A clump's spot this far past TUFT_CLEAR: its outer tufts reach onto the ballast's foot, as weeds do. */
const TUFT_IN_M = 0.3
/** How the kinds are mixed: dry straw mostly (TUFT_KINDS' order). */
const TUFT_MIX = [0.66, 0.2, 0.14]
/** The cut across the line the gaps between tracks are looked for on, every so often. */
const TUFT_CUT_STEP_M = 6
const TUFT_GAP_MOST = 6

export interface EquipmentInput {
  place: EquipmentPlace
  rails: Pt[][]
  platforms: Pt[][]
  /** Roads at ground level, each with how far from its centre counts as on it. */
  roads: { points: Pt[]; pad: number }[]
  buildings: Pt[][]
  turnouts: { x: number; z: number; heading: [number, number] }[]
  /** Bridges over water, by chainage; a Harbour one (its flyover) carries none of the Western tracks, so gaps nothing. */
  crossings: { fromM: number; toM: number; harbour?: boolean }[]
  /** The station walls give way to a fence beyond (Virar). */
  fenceFrom: string
  /** The railing's bay: one sample along the line per bay. */
  railingBay: number
  /** Each clutter piece's length along the line. */
  clutterLength?: Partial<Record<(typeof CLUTTER_KINDS)[number], number>>
}

const TROUGH_STEP_M = 10
const BOX_MERGE_M = 12
const HUT_PUSH_M = 20
const WALL_PUSH_M = 25
/** A bridge's ends: no trough or wall within this of one. */
const BRIDGE_MARGIN_M = 20
/** The cut across the line that railings look for neighbouring tracks on, each way. */
const RAILING_CUT_M = 30
/** Crossings of a cut this close are one track (a turnout's two roads). */
const SAME_TRACK_M = 1.2

/** Consecutive samples further apart than this are not joined. */
const joinable = (a: Pt, b: Pt, step: number) => Math.hypot(b[0] - a[0], b[1] - a[1]) < step * 1.25

export function linesideEquipment(network: NetworkData, layout: TrackLayout, track: TrainTrack, input: EquipmentInput): Equipment {
  const P = input.place
  const end = Math.max(...network.stations.map((s) => s.chainageM))
  const rails = new RailIndex(input.rails)
  const platforms = new AreaIndex(input.platforms)
  const buildings = new AreaIndex(input.buildings)
  const roads = new StripIndex(input.roads)
  const onBridge = (c: number) => input.crossings.some((x) => !x.harbour && c > x.fromM - BRIDGE_MARGIN_M && c < x.toM + BRIDGE_MARGIN_M)
  const stations = [...network.stations].sort((a, b) => a.chainageM - b.chainageM)
  const atStation = (c: number) => stations.some((s) => Math.abs(s.chainageM - c) < P.STATION_GAP)
  const fenceFrom = stations.find((s) => s.id === input.fenceFrom)?.chainageM ?? Infinity

  // Troughs: one spot per sample, exactly beyond the outermost Track; a run
  // ends where a spot is not clear.
  const troughs: Pt[][] = []
  for (const dir of [1, -1] as const) {
    let run: Pt[] = []
    const close = () => {
      if (run.length >= 2) troughs.push(run)
      run = []
    }
    for (let c = 0; c <= end; c += TROUGH_STEP_M) {
      const f = frameAt(track, layout, c, dir)
      const d = f.outer + P.TROUGH_GAP
      const at: Pt = [f.x + f.lx * d, f.z + f.lz * d]
      const near = rails.nearest(at)
      const ok = !onBridge(c) && near >= P.TROUGH_CLEAR && near <= BED_REACH_M && !platforms.contains(at)
      if (!ok || (run.length && !joinable(run[run.length - 1], at, TROUGH_STEP_M))) close()
      if (ok) run.push(at)
    }
    close()
  }

  // Location boxes: beside each turnout's toe, the nearer clear side.
  const boxes: Spot[] = []
  for (const t of input.turnouts) {
    const nx = t.heading[1]
    const nz = -t.heading[0]
    let best: Spot | null = null
    // Fenced at some, standing out the fence's reach further so it keeps the box's own clearance; else bare.
    const want = mix3(Math.round(t.x * 10), Math.round(t.z * 10), 23) < P.BOX_FENCE_SHARE
    for (const fenced of want ? [true, false] : [false]) {
      const clear = P.BOX_CLEAR + (fenced ? BOX_FENCE_REACH_M : 0)
      for (let d = clear; d <= BED_REACH_M && !best; d += 0.4)
        for (const s of [1, -1]) {
          const at: Pt = [t.x + nx * s * d, t.z + nz * s * d]
          const near = rails.nearest(at)
          if (near >= clear && near <= BED_REACH_M && !platforms.contains(at) && !roads.covers(at)) {
            best = { x: at[0], z: at[1], away: [nx * s, nz * s], ...(fenced && { fenced }) }
            break
          }
        }
      if (best) break
    }
    if (best && !boxes.some((b) => Math.hypot(b.x - best.x, b.z - best.z) < BOX_MERGE_M)) boxes.push(best)
  }

  // Relay huts: one per station, off one end of its platforms.
  const huts: Equipment['huts'] = []
  for (const s of stations) {
    found: for (const k of [1, -1])
      for (const dir of [1, -1] as const) {
        const c = s.chainageM + k * P.HUT_FROM_STATION
        if (c < 0 || c > end || onBridge(c)) continue
        const f = frameAt(track, layout, c, dir)
        for (let d = f.outer + P.HUT_GAP; d <= f.outer + P.HUT_GAP + HUT_PUSH_M; d += 1) {
          const at: Pt = [f.x + f.lx * d, f.z + f.lz * d]
          // The hut's whole footprint, a few metres each way, clear.
          const corners: Pt[] = [-2.5, 2.5].flatMap((u) => [-2.5, 2.5].map((v): Pt => [at[0] + f.tx * u + f.lx * v, at[1] + f.tz * u + f.lz * v]))
          if (rails.nearest(at) < P.HUT_CLEAR || corners.some((q) => rails.nearest(q) < P.HUT_CLEAR - 1.5)) continue
          if ([at, ...corners].some((q) => platforms.contains(q) || buildings.contains(q) || roads.covers(q))) continue
          huts.push({ x: at[0], z: at[1], away: [f.lx, f.lz], stationId: s.id })
          break found
        }
      }
  }

  // Walls: the railway's edge, a sample every WALL_STEP, pushed out until
  // clear of every rail; a gap wherever it would stand on something else.
  const bays: Bay[] = []
  for (const dir of [1, -1] as const) {
    let prev: { at: Pt; style: WallStyle } | null = null
    for (let c = 0; c <= end; c += P.WALL_STEP) {
      let here: { at: Pt; style: WallStyle; away: Pt } | null = null
      if (!atStation(c) && !onBridge(c)) {
        const f = frameAt(track, layout, c, dir)
        for (let d = f.outer + P.WALL_GAP; d <= f.outer + P.WALL_GAP + WALL_PUSH_M; d += 1) {
          const at: Pt = [f.x + f.lx * d, f.z + f.lz * d]
          if (rails.nearest(at) < P.WALL_CLEAR) continue
          const style = wallStyle(c, dir, stations, fenceFrom)
          if (style && !platforms.contains(at) && !buildings.contains(at) && !roads.covers(at)) here = { at, style, away: [f.lx, f.lz] }
          break
        }
      }
      if (here && prev && prev.style === here.style && joinable(prev.at, here.at, P.WALL_STEP))
        bays.push({ style: here.style, a: prev.at, b: here.at, away: here.away })
      prev = here
    }
  }
  // Railings: across the line every bay near each station, halfway between
  // every two neighbouring tracks a railing's width apart; a bay joins two
  // such spots that are one bay apart, both clear.
  const railings: Equipment['railings'] = []
  const grid = new SegGrid(input.rails)
  const step = input.railingBay
  for (const s of stations) {
    let prev: Pt[] = []
    for (let c = Math.max(0, s.chainageM - P.RAILING_REACH); c <= Math.min(end, s.chainageM + P.RAILING_REACH); c += step) {
      const here: Pt[] = []
      if (!onBridge(c)) {
        const f = frameAt(track, layout, c, 1)
        const at = (u: number): Pt => [f.x + f.lx * u, f.z + f.lz * u]
        const tracks: number[] = []
        for (const u of grid.across(at(-RAILING_CUT_M), at(RAILING_CUT_M)).map((d) => d - RAILING_CUT_M))
          if (!tracks.length || u - tracks[tracks.length - 1] >= SAME_TRACK_M) tracks.push(u)
        for (let k = 0; k + 1 < tracks.length; k++) {
          const gap = tracks[k + 1] - tracks[k]
          if (gap < P.RAILING_GAP || gap > P.RAILING_GAP_MAX) continue
          const m = at((tracks[k] + tracks[k + 1]) / 2)
          if (rails.nearest(m) < P.RAILING_CLEAR || platforms.contains(m) || roads.covers(m)) continue
          here.push(m)
        }
      }
      for (const m of here) {
        const from = prev.find((p) => joinable(p, m, step))
        if (!from) continue
        // Clear along the whole bay, not only at its ends: a crossover's rail can pass between.
        const mid: Pt = [(from[0] + m[0]) / 2, (from[1] + m[1]) / 2]
        if (rails.nearest(mid) < P.RAILING_CLEAR) continue
        railings.push({ a: from, b: m, away: leftOf(from, m) })
      }
      prev = here
    }
  }
  // Tufts: a patchy carpet on each cess, and down the middle of each wide gap
  // between tracks. Each spot past the ballast's foot, off platforms, roads,
  // buildings and bridges.
  const tufts: Tuft[] = []
  /** How grown the ground is here, 0 to 1, varying smoothly over a patch's length. */
  const grown = (c: number, side: number) => {
    const u = c / P.TUFT_PATCH
    const i = Math.floor(u)
    const t = u - i
    const e = t * t * (3 - 2 * t)
    return mix3(i, side, 41) * (1 - e) + mix3(i + 1, side, 41) * e
  }
  const tuftAt = (at: Pt, seed: number) => {
    const near = rails.nearest(at)
    if (near < P.TUFT_CLEAR + TUFT_IN_M || platforms.contains(at) || roads.covers(at) || buildings.contains(at)) return
    const r = mix3(Math.round(at[0] * 10), Math.round(at[1] * 10), seed)
    const kind = r < TUFT_MIX[0] ? 0 : r < TUFT_MIX[0] + TUFT_MIX[1] ? 1 : 2
    tufts.push({ x: at[0], z: at[1], kind, turn: mix3(seed, Math.round(at[0] * 10), 7) * Math.PI * 2, size: 0.9 + 0.7 * mix3(Math.round(at[1] * 10), seed, 9), bed: near <= BED_REACH_M })
  }
  for (const dir of [1, -1] as const) {
    for (let c = 0, k = 0; c <= end; c += P.TUFT_STEP, k++) {
      if (onBridge(c) || grown(c, dir + 2) > P.TUFT_COVER) continue
      const f = frameAt(track, layout, c, dir)
      const walled = !atStation(c) && wallStyle(c, dir, stations, fenceFrom) !== null
      const from = f.outer + P.TUFT_CLEAR + TUFT_IN_M
      const to = walled ? f.outer + P.WALL_GAP - 0.4 : from + P.TUFT_REACH
      // Thickest by the ballast, thinning out.
      const d = from + (to - from) * mix3(k, dir + 2, 5) ** 2
      const along = (mix3(k, dir + 2, 6) - 0.5) * P.TUFT_STEP
      tuftAt([f.x + f.lx * d + f.tx * along, f.z + f.lz * d + f.tz * along], k * 2 + (dir > 0 ? 0 : 1))
    }
  }
  for (let c = 0, k = 0; c <= end; c += TUFT_CUT_STEP_M, k++) {
    if (onBridge(c) || grown(c, 0) > P.TUFT_COVER) continue
    const f = frameAt(track, layout, c, 1)
    const at = (u: number, v: number): Pt => [f.x + f.lx * u + f.tx * v, f.z + f.lz * u + f.tz * v]
    const tracks: number[] = []
    for (const u of grid.across(at(-RAILING_CUT_M, 0), at(RAILING_CUT_M, 0)).map((d) => d - RAILING_CUT_M))
      if (!tracks.length || u - tracks[tracks.length - 1] >= SAME_TRACK_M) tracks.push(u)
    for (let g = 0; g + 1 < tracks.length; g++) {
      const lo = tracks[g] + P.TUFT_CLEAR + TUFT_IN_M
      const hi = tracks[g + 1] - P.TUFT_CLEAR - TUFT_IN_M
      if (tracks[g + 1] - tracks[g] < P.TUFT_GAP_MIN) continue
      // Sparser than the cess, a clump to every 4 TUFT_STEP squared, and only so many a cut: a yard's gaps are wide.
      const n = Math.min(TUFT_GAP_MOST, Math.round(((hi - lo) * TUFT_CUT_STEP_M) / (P.TUFT_STEP * P.TUFT_STEP * 4)))
      for (let j = 0; j < n; j++) {
        const seed = 100_000 + k * 64 + g * 8 + j
        tuftAt(at(lo + (hi - lo) * mix3(seed, 1, 5), (mix3(seed, 2, 6) - 0.5) * TUFT_CUT_STEP_M), seed)
      }
    }
  }
  // Clutter: a spot every CLUTTER_STEP along each cess, beyond the trough, kept by chance; clear at its ends and middle.
  const clutter: Clutter[] = []
  for (const dir of [1, -1] as const)
    for (let c = P.CLUTTER_STEP / 2, k = 0; c <= end; c += P.CLUTTER_STEP, k++) {
      if (onBridge(c) || mix3(k, dir + 3, 31) >= P.CLUTTER_SHARE) continue
      const r = mix3(k, dir + 3, 32)
      const kind = CLUTTER_KINDS[r < CLUTTER_MIX[0] ? 0 : r < CLUTTER_MIX[0] + CLUTTER_MIX[1] ? 1 : 2]
      const length = input.clutterLength?.[kind] ?? 3
      const f = frameAt(track, layout, c, dir)
      const d = f.outer + P.CLUTTER_GAP
      const at: Pt = [f.x + f.lx * d, f.z + f.lz * d]
      const ends: Pt[] = [at, [at[0] + (f.tx * length) / 2, at[1] + (f.tz * length) / 2], [at[0] - (f.tx * length) / 2, at[1] - (f.tz * length) / 2]]
      const clear = ends.every((p) => rails.nearest(p) >= P.CLUTTER_CLEAR && !platforms.contains(p) && !roads.covers(p) && !buildings.contains(p))
      if (!clear || boxes.some((b) => Math.hypot(b.x - at[0], b.z - at[1]) < length / 2 + 2) || huts.some((h) => Math.hypot(h.x - at[0], h.z - at[1]) < length / 2 + 6)) continue
      clutter.push({ x: at[0], z: at[1], away: [f.lx, f.lz], kind, length, bed: rails.nearest(at) <= BED_REACH_M })
    }
  return { troughs, boxes, huts, bays, railings, tufts, clutter }
}

/** The way across a bay from a to b: its left, unit (the stay's side; either does). */
function leftOf(a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const n = Math.hypot(dx, dz) || 1
  return [dz / n, -dx / n]
}

/**
 * What the cab ride showed there (src/data/boundary-survey.ts); elsewhere, south
 * of `fenceFrom` a wall whose style changes from one station to the next, and
 * beyond it a fence. `dir` is the way a train runs with this side on its left:
 * +1, a down train, the west side.
 */
function wallStyle(c: number, dir: 1 | -1, stations: { chainageM: number }[], fenceFrom: number): WallStyle | null {
  const seen = surveyedBoundary(c, dir > 0 ? 'west' : 'east')
  if (seen === 'open') return null
  if (seen) return seen
  if (c >= fenceFrom) return 'fence'
  const k = stations.filter((s) => s.chainageM <= c).length
  return (k + (dir > 0 ? 0 : 1)) % 2 ? 'wall-brick' : 'wall-precast'
}
