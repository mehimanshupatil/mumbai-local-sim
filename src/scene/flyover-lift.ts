import { clamp } from 'es-toolkit'
/*
 * The Harbour flyover in the scene (#205): its profile (src/data/harbour-flyover.ts)
 * laid along the Harbour Lines' paths, so a train on a Harbour Line, and a rail
 * that runs along one of their paths, is lifted over the Western line. A Western
 * rail passing under it crosses a Harbour path at an angle (about 18 degrees at
 * Khar), so a run is lifted only when it runs along a Harbour path and most of
 * it lies within a track's width of it: both rails of the track, and no other.
 */
import type { TrackLayout } from '../data/track-layout'
import type { TrainTrack } from './track-geometry'
import { flyoverLift, planFlyover, type Flyover } from '../data/harbour-flyover'
import { LINE_HARBOUR_DOWN, LINE_HARBOUR_UP, isHarbourLine } from '../sim/types'
import { railPoint } from './rake-geometry'

type P = [number, number]
type Near = { d: number; lift: number; dx: number; dz: number }

/**
 * A rail point this close to a Harbour path is on its track: half the gauge, and
 * the path's own error against the OSM way (up to about 1.7 m). The nearest
 * Western rail alongside is FLYOVER_BAND_M (4 m) or more away.
 */
const ON_PATH_M = 2.6
/** A run runs along a Harbour path where its segments' cosine to the path is at least this (about 10 degrees). */
const ALONG_COS = 0.985
/** A run lies on a Harbour path where at least this share of its points within the flyover do. */
const ON_SHARE = 0.6
/** How finely the paths are sampled, metres of chainage. */
const STEP_M = 5

export interface FlyoverLift {
  flyover: Flyover | null
  /** How far a train on this Line is lifted at this chainage (0 off the Harbour Lines). */
  line: (lineId: number | null, chainageM: number) => number
  /** Each point's lift, for a run of rail: null where the run is not a Harbour rail on the flyover. */
  run: (pts: P[]) => number[] | null
  /** The nearest point of either Harbour path: how far off it is, and the lift there. */
  at: (p: P) => { d: number; lift: number }
  /** The Harbour paths over the lifted stretch: scene x, z, chainage and lift, every STEP_M. */
  paths: { lineId: number; points: { x: number; z: number; m: number; lift: number }[] }[]
}

export function flyoverLiftFor(layout: TrackLayout, track: TrainTrack, stations: { id: string; chainageM: number }[]): FlyoverLift {
  const flyover = planFlyover(layout, stations)
  const line = (lineId: number | null, m: number) => (lineId !== null && isHarbourLine(lineId) ? flyoverLift(flyover, m) : 0)
  if (!flyover) return { flyover, line, run: () => null, at: () => ({ d: Infinity, lift: 0 }), paths: [] }
  const paths = [LINE_HARBOUR_DOWN, LINE_HARBOUR_UP].map((lineId) => {
    const points: FlyoverLift['paths'][number]['points'] = []
    const out = { x: 0, z: 0 }
    for (let m = flyover.riseFromM - STEP_M; m <= flyover.landM + STEP_M; m += STEP_M) {
      railPoint(layout, track, m, 0, lineId, out)
      points.push({ x: out.x, z: out.z, m, lift: flyoverLift(flyover, m) })
    }
    return { lineId, points }
  })
  const all = paths.flatMap((p) => p.points)
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of all) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minZ = Math.min(minZ, p.z)
    maxZ = Math.max(maxZ, p.z)
  }
  const inBox = ([x, z]: P) => x > minX - ON_PATH_M && x < maxX + ON_PATH_M && z > minZ - ON_PATH_M && z < maxZ + ON_PATH_M
  // The nearest point along either path: its distance, the lift there and the path's direction.
  const nearest = ([x, z]: P): Near => {
    let best: Near = { d: Infinity, lift: 0, dx: 0, dz: 0 }
    for (const { points } of paths)
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]
        const b = points[i]
        const sx = b.x - a.x
        const sz = b.z - a.z
        const t = clamp(((x - a.x) * sx + (z - a.z) * sz) / (sx * sx + sz * sz || 1), 0, 1)
        const d = Math.hypot(x - (a.x + t * sx), z - (a.z + t * sz))
        if (d < best.d) {
          const len = Math.hypot(sx, sz) || 1
          best = { d, lift: a.lift + (b.lift - a.lift) * t, dx: sx / len, dz: sz / len }
        }
      }
    return best
  }
  const run = (pts: P[]): number[] | null => {
    const inside = pts.map(inBox)
    if (!inside.some(Boolean)) return null
    const near = pts.map((p, i) => (inside[i] ? nearest(p) : null))
    const within = near.filter((n): n is Near => n !== null)
    const on = within.filter((n) => n.d < ON_PATH_M).length
    if (on < Math.max(2, within.length * ON_SHARE)) return null
    // Along the path, not across it: its stretch near the path points the path's way, on the whole.
    let along = 0
    let length = 0
    for (let i = 1; i < pts.length; i++) {
      const n = near[i]
      const m = near[i - 1]
      if (!n || !m || n.d >= ON_PATH_M || m.d >= ON_PATH_M) continue
      const sx = pts[i][0] - pts[i - 1][0]
      const sz = pts[i][1] - pts[i - 1][1]
      along += Math.abs(sx * (n.dx + m.dx) + sz * (n.dz + m.dz)) / (Math.hypot(n.dx + m.dx, n.dz + m.dz) || 1)
      length += Math.hypot(sx, sz)
    }
    if (length > 0 && along / length < ALONG_COS) return null
    return near.map((n) => (n && n.d < ON_PATH_M * 2 ? n.lift : 0))
  }
  return { flyover, line, run, at: nearest, paths }
}


/** Up to this height a lifted rail is on its ramp's fill: the far ribbon lays its ballast; higher, the viaduct's deck carries it (the near track lifts it there), and the deck starts. */
export const FLYOVER_BALLAST_M = 0.5

/** The runs of consecutive points where `keep` holds. */
export function splitWhere<T>(pts: T[], keep: (i: number) => boolean): T[][] {
  const out: T[][] = []
  let cur: T[] = []
  for (let i = 0; i < pts.length; i++) {
    if (keep(i)) cur.push(pts[i])
    else if (cur.length) {
      if (cur.length > 1) out.push(cur)
      cur = []
    }
  }
  if (cur.length > 1) out.push(cur)
  return out
}
