/**
 * Where the lineside signs stand (#125): a kilometre post every kilometre of
 * chainage and a half-kilometre post between, on the left of a down train;
 * and a warning board on each approach to every station, on the left of the
 * train coming in, facing it. Indian Railways runs on the left, so the left
 * of the driver's travel is where he reads them.
 *
 * Each stands beyond the outermost Track by the kit's `clear` gap, then moves
 * outward until it is clear of every OSM rail (yards and sidings reach past
 * the running Tracks), and is left out where it would stand on a platform or
 * cannot get clear.
 *
 * And past each end of every station's platforms, a notice board (the cab ride,
 * about 1380 s): the first spot clear of them, on the right of the train
 * leaving, facing it; which notice by the station's hash.
 *
 * And the boards a driver reads: a whistle board before each level crossing,
 * a speed board before each curve too sharp for the line's speed and a T/P
 * board where its limit ends, each way on the left; a stop board beyond each
 * buffer stop, facing the train running in.
 */
import type { NetworkData } from '../data/network-types'
import type { TrackLayout } from '../data/track-layout'
import { fnv1a } from './hash'
import { AreaIndex, BED_REACH_M, frameAt, type Pt } from './lineside-place'
import { poseAt } from './track-geometry'
import { RailIndex } from './platform-layout'
import type { TrainTrack } from './track-geometry'

export type SignPiece = 'km-post' | 'half-post' | 'warning-board' | 'notice-board' | 'track-board' | 'stop-board'

export interface SignPlace {
  piece: SignPiece
  chainageM: number
  x: number
  z: number
  /** For a mesh whose trains come along its local -z: they meet its face. */
  heading: number
  /** The plate's tile in km.png (posts), the notice's in notice.png (notice boards), or the board's in boards.png (track and stop boards). */
  tile: number
  /** The station a warning board announces. */
  stationId?: string
  /** What a track board says: a speed in km/h, 'tp' where it ends, or 'whistle'. */
  says?: number | 'tp' | 'whistle'
  /** On the ballast bed (else on the ground beyond it). */
  onBed: boolean
}

export interface SignPlaceOptions {
  /** Metres from the outermost Track's centre to the sign (kit.json `place.CLEAR`). */
  clear: number
  /** Metres before a station that its warning board stands (kit.json `place.WARNING_BEFORE`). */
  warningBefore: number
  /** The half-kilometre plate's tile (faces.json `half`). */
  halfTile: number
  /** OSM's rails, scene metres: a sign keeps this far from every one. */
  rails?: Pt[][]
  /** Platform outlines, scene metres: no sign stands on one. */
  platforms?: Pt[][]
  /** The notice boards: how far past a station's middle the first spot is looked for, the last, and how many notices there are. */
  notices?: { from: number; to: number; count: number }
  /** The track boards: their tiles, the level crossings' chainages, the buffer stops, and kit.json's place. */
  boards?: {
    tiles: { speeds: number[]; tp: number; whistle: number; stop: number }
    crossings: number[]
    buffers: { x: number; z: number; heading: [number, number] }[]
    place: { WHISTLE_BEFORE: number; SPEED_BEFORE: number; TP_AFTER: number; LINE_KMH: number; CANT_K: number; STOP_BEYOND: number }
  }
}

/** A curve too sharp for the line's speed: from and to (chainage), and the speed it allows, rounded down to 10 km/h. */
export interface Curve {
  from: number
  to: number
  kmh: number
}

/** The curves along the line whose speed (k √R km/h) is under the line's: radius from the heading's turn over CURVE_SPAN_M, sampled every CURVE_STEP_M. */
const CURVE_STEP_M = 10
const CURVE_SPAN_M = 60
/** Shorter than this, a turn is a kink in the line's drawing, not a curve. */
const CURVE_MIN_M = 60
/** Curves nearer than this are one. */
const CURVE_JOIN_M = 80
export function sharpCurves(track: TrainTrack, end: number, lineKmh: number, k: number): Curve[] {
  const out: Curve[] = []
  let open: { from: number; to: number; r: number } | null = null
  const close = () => {
    if (open && open.to - open.from >= CURVE_MIN_M) out.push({ from: open.from, to: open.to, kmh: Math.max(20, Math.floor((k * Math.sqrt(open.r)) / 10) * 10) })
    open = null
  }
  for (let c = CURVE_SPAN_M; c <= end - CURVE_SPAN_M; c += CURVE_STEP_M) {
    const a = poseAt(track, c - CURVE_SPAN_M / 2).angleRad
    const b = poseAt(track, c + CURVE_SPAN_M / 2).angleRad
    const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))
    const r = turn > 1e-6 ? CURVE_SPAN_M / turn : Infinity
    if (k * Math.sqrt(r) < lineKmh) {
      if (open && c - open.to <= CURVE_JOIN_M) {
        open.to = c
        open.r = Math.min(open.r, r)
      } else {
        close()
        open = { from: c, to: c, r }
      }
    }
  }
  close()
  return out
}

/** The level crossings' chainages: OSM's crossing nodes on a rail near the line, from fromM on, those within 60 m of each other one. */
export function crossingChainages(points: Pt[], rails: Pt[][], locate: (x: number, z: number) => { chainageM: number; lateralM: number } | null, fromM: number): number[] {
  const index = new RailIndex(rails)
  const cs = points
    .flatMap((p) => {
      const at = locate(p[0], p[1])
      return at && at.chainageM >= fromM && Math.abs(at.lateralM) < 80 && index.nearest(p) < 2 ? [at.chainageM] : []
    })
    .sort((a, b) => a - b)
  const groups: number[][] = []
  for (const c of cs) {
    const g = groups[groups.length - 1]
    if (g && c - g[g.length - 1] < 60) g.push(c)
    else groups.push([c])
  }
  return groups.map((g) => g.reduce((s, c) => s + c, 0) / g.length)
}

/** How far apart along the line spots for a notice board are tried. */
const NOTICE_STEP_M = 15
/** A track board keeps this far from every platform's outline, stepping back NOTICE_STEP_M at a time, at most BOARD_STEPS times, to find room. */
const BOARD_PLATFORM_M = 2.5
const BOARD_STEPS = 4

/** A sign's closest approach to any rail: a train's widest part is 1.83 m off its track's centre. */
export const RAIL_CLEAR_M = 2.6
/** How far outward a sign may move to get clear before it is left out. */
const MAX_PUSH_M = 12

export function linesideSigns(network: NetworkData, layout: TrackLayout, track: TrainTrack, o: SignPlaceOptions): SignPlace[] {
  const end = Math.max(...network.stations.map((s) => s.chainageM))
  const rails = o.rails ? new RailIndex(o.rails) : null
  const out: SignPlace[] = []

  /**
   * Beside the line at a chainage, on the left of a train going `dir` (+1
   * down, -1 up), or null where no clear spot is found.
   */
  const platforms = new AreaIndex(o.platforms ?? [])
  const beside = (c: number, dir: 1 | -1, right = false): { x: number; z: number; heading: number; onBed: boolean } | null => {
    // On the right of a train going dir is on the left of one going the other way.
    const f = frameAt(track, layout, c, right ? (-dir as 1 | -1) : dir)
    for (let d = f.outer + o.clear; d <= f.outer + o.clear + MAX_PUSH_M; d += 1) {
      const at: Pt = [f.x + f.lx * d, f.z + f.lz * d]
      if (platforms.contains(at)) return null
      const near = rails ? rails.nearest(at) : d
      if (near < RAIL_CLEAR_M) continue
      // Facing back along the line, toward the train going dir.
      const k = right ? 1 : -1
      return { x: at[0], z: at[1], heading: Math.atan2(k * f.tx, k * f.tz), onBed: near <= BED_REACH_M }
    }
    return null
  }

  for (let m = 0; m <= end; m += 500) {
    const km = m % 1000 === 0
    const at = beside(m, 1)
    if (at) out.push({ piece: km ? 'km-post' : 'half-post', chainageM: m, tile: km ? m / 1000 : o.halfTile, ...at })
  }
  for (const s of network.stations) {
    for (const dir of [1, -1] as const) {
      const c = s.chainageM - dir * o.warningBefore
      if (c < 0 || c > end) continue
      const at = beside(c, dir)
      if (at) out.push({ piece: 'warning-board', chainageM: c, tile: 0, stationId: s.id, ...at })
    }
  }
  if (o.notices?.count)
    for (const s of network.stations)
      for (const dir of [1, -1] as const)
        for (let d = o.notices.from; d <= o.notices.to; d += NOTICE_STEP_M) {
          const c = s.chainageM + dir * d
          if (c < 0 || c > end) break
          const at = beside(c, dir, true)
          if (!at) continue
          out.push({ piece: 'notice-board', chainageM: c, tile: fnv1a(`${s.id}:${dir}`) % o.notices.count, stationId: s.id, ...at })
          break
        }
  if (o.boards) {
    const { tiles, place: P } = o.boards
    // Clear of every platform by BOARD_PLATFORM_M (an outline stops short of the coping), stepping back along the line where not.
    const offPlatforms = (x: number, z: number) =>
      Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4).every((a) => !platforms.contains([x + Math.cos(a) * BOARD_PLATFORM_M, z + Math.sin(a) * BOARD_PLATFORM_M]))
    const board = (c0: number, dir: 1 | -1, tile: number, says: SignPlace['says']) => {
      for (let k = 0; k <= BOARD_STEPS; k++) {
        const c = c0 - dir * k * NOTICE_STEP_M
        if (c < 0 || c > end) return
        const at = beside(c, dir)
        if (!at || !offPlatforms(at.x, at.z)) continue
        out.push({ piece: 'track-board', chainageM: c, tile, says, ...at })
        return
      }
    }
    for (const x of o.boards.crossings) for (const dir of [1, -1] as const) board(x - dir * P.WHISTLE_BEFORE, dir, tiles.whistle, 'whistle')
    for (const cv of sharpCurves(track, end, P.LINE_KMH, P.CANT_K)) {
      const kmh = Math.min(cv.kmh, tiles.speeds[tiles.speeds.length - 1])
      const tile = tiles.speeds.indexOf(kmh)
      if (tile < 0) continue
      board(cv.from - P.SPEED_BEFORE, 1, tile, kmh)
      board(cv.to + P.TP_AFTER, 1, tiles.tp, 'tp')
      board(cv.to + P.SPEED_BEFORE, -1, tile, kmh)
      board(cv.from - P.TP_AFTER, -1, tiles.tp, 'tp')
    }
    // Beyond each buffer stop on its track's line, facing back at the train running in.
    for (const b of o.boards.buffers) {
      const at: Pt = [b.x + b.heading[0] * P.STOP_BEYOND, b.z + b.heading[1] * P.STOP_BEYOND]
      if (platforms.contains(at)) continue
      out.push({ piece: 'stop-board', chainageM: -1, x: at[0], z: at[1], heading: Math.atan2(-b.heading[0], -b.heading[1]), tile: tiles.stop, onBed: true })
    }
  }
  return out
}
