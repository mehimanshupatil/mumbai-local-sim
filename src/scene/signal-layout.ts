/**
 * Where the colour-light signals stand (#120). Every Line gets, in its own
 * direction of travel, a starter just beyond each of its stop marks (the
 * platform's far end) and a home a train's length and a little before it
 * (the platform's near end); between them automatics, evenly spaced no more
 * than a block apart. Lines sharing a Track at a spot share its signals.
 *
 * A signal stands on a post on its Track's left, as Indian Railways places
 * them, where a post fits clear of every rail and off every platform; with
 * another Track close on its left, on a post in the gap between them, where
 * it is widest; only where even that fouls a rail does its head hang from a
 * gantry over all the Tracks there, the girder above the overhead wires, the
 * head on a rod between the Tracks, clear of the pantographs. Gantries a few
 * metres apart in one direction are one gantry.
 *
 * At the junctions the homes carry a route indicator and a calling-on head.
 */
import type { NetworkData } from '../data/network-types'
import { type TrackLayout, spanAt } from '../data/track-layout'
import { signalChainages, type SignalKind } from '../sim/signal-chainages'
import { WESTERN_LINES } from '../sim/types'
import { AreaIndex, type Pt } from './lineside-place'
import { RailIndex } from './platform-layout'
import { railPoint, trackLateralAtChainage } from './rake-geometry'
import type { StopMark } from './stop-marks'
import { poseAt, type TrainTrack } from './track-geometry'

export type { SignalKind } from '../sim/signal-chainages'
export { JUNCTIONS } from '../sim/signal-chainages'

export interface SignalPlace {
  /** Its index in the list, the plate's number drawn from it. */
  id: number
  kind: SignalKind
  /** The Lines it signals, the first the one it was placed for. */
  lines: number[]
  /** +1 for down trains (chainage rising), -1 for up. */
  dir: 1 | -1
  chainageM: number
  /** Where its head's mount stands: the post's foot, or under the gantry, scene metres. */
  x: number
  z: number
  /** For a mesh whose trains come along its local -z: they meet its face. */
  heading: number
  /** On a post, or hung from gantry `gantry`. */
  gantry: number | null
  /** The home of a junction: a route indicator and a calling-on head on it. */
  junction: boolean
  /** The rails' height is read at the Track's own point. */
  railX: number
  railZ: number
}

export interface GantryPlace {
  dir: 1 | -1
  chainageM: number
  /** Its two legs' feet, scene metres. */
  a: Pt
  b: Pt
}

export interface SignalPlaceOptions {
  starter: number
  home: number
  block: number
  gap: number
  clear: number
  railClear: number
  /** Gantry heads: how far from their Track's centre toward its left. */
  hungOffset?: number
  rails?: Pt[][]
  platforms?: Pt[][]
  junctions?: string[]
}

/**
 * A post in the gap left of its Track: searched this far from the Track's
 * centre, and standing only this far from every rail's centre (a coach is
 * 1.83 m half-wide, the post 0.16 m thick; its head overhangs above the body).
 */
const GAP_POST_FROM_M = 1.8
const GAP_POST_TO_M = 4
export const GAP_POST_CLEAR_M = 2.0

/** Gantry candidates within this of each other, one way, are one gantry. */
const GANTRY_MERGE_M = 90
/** How far beyond the outermost Track a gantry leg starts, and how far it may move out to get clear. */
const LEG_OUT_M = 3.2
const LEG_PUSH_M = 14



export function signalLayout(
  network: NetworkData,
  layout: TrackLayout,
  track: TrainTrack,
  marks: StopMark[],
  o: SignalPlaceOptions,
): { signals: SignalPlace[]; gantries: GantryPlace[] } {
  const rails = o.rails ? new RailIndex(o.rails) : null
  const platforms = new AreaIndex(o.platforms ?? [])
  const hung = o.hungOffset ?? 2.3

  // 1–2. Each Line's signals along its own run, one for Lines sharing a Track (the sim's: block working holds trains at them).
  const merged = signalChainages(network, marks, layout.lines.length, o).map((sg) => ({
    cand: { kind: sg.kind, line: sg.lines[0], dir: sg.dir, c: sg.chainageM, junction: sg.junction },
    lines: sg.lines,
  }))

  // 3. Where each stands: a post on its Track's left, or a head hung from a gantry.
  const p = { x: 0, z: 0 }
  const q = { x: 0, z: 0 }
  const frame = (line: number, dir: 1 | -1, c: number) => {
    railPoint(layout, track, c, 0, line, p)
    railPoint(layout, track, c + dir, 0, line, q)
    const dx = q.x - p.x
    const dz = q.z - p.z
    const n = Math.hypot(dx, dz) || 1
    const tx = dx / n
    const tz = dz / n
    return { x: p.x, z: p.z, tx, tz, lx: tz, lz: -tx }
  }
  // Its own rails are `clear` away; no other may come nearer than `railClear`.
  const clearAt = (at: Pt) => !platforms.contains(at) && (!rails || rails.nearest(at) >= o.railClear)

  const signals: SignalPlace[] = []
  const wantGantry: SignalPlace[] = []
  for (const { cand, lines } of merged.sort((a, b) => a.cand.c - b.cand.c)) {
    const f = frame(cand.line, cand.dir, cand.c)
    const post: Pt = [f.x + f.lx * o.clear, f.z + f.lz * o.clear]
    const place: SignalPlace = {
      id: 0,
      kind: cand.kind,
      lines,
      dir: cand.dir,
      chainageM: cand.c,
      x: post[0],
      z: post[1],
      heading: Math.atan2(-f.tx, -f.tz),
      gantry: null,
      junction: cand.junction,
      railX: f.x,
      railZ: f.z,
    }
    if (clearAt(post)) {
      signals.push(place)
      continue
    }
    // A Track with another close on its left: a post in the gap between them,
    // where it is widest, as most signals stand there (cab ride, maintainer).
    let best: Pt | null = null
    let room = 0
    for (let d = GAP_POST_FROM_M; d <= GAP_POST_TO_M + 1e-6; d += 0.1) {
      const at: Pt = [f.x + f.lx * d, f.z + f.lz * d]
      const r = platforms.contains(at) ? 0 : rails ? rails.nearest(at) : Infinity
      if (r > room) [best, room] = [at, r]
    }
    if (best && room >= GAP_POST_CLEAR_M) signals.push({ ...place, x: best[0], z: best[1] })
    else wantGantry.push(place)
  }

  // 4. Gantries: those wanting one, a few metres apart one way, share one at the first in travel.
  const gantries: GantryPlace[] = []
  for (const dir of [1, -1] as const) {
    const list = wantGantry.filter((s) => s.dir === dir).sort((a, b) => dir * (a.chainageM - b.chainageM))
    let i = 0
    while (i < list.length) {
      const group = [list[i]]
      while (i + group.length < list.length && Math.abs(list[i + group.length].chainageM - list[i].chainageM) < GANTRY_MERGE_M)
        group.push(list[i + group.length])
      i += group.length
      const c = group[0].chainageM
      const legs = gantryLegs(layout, track, c, rails, platforms, o.railClear)
      if (!legs) continue
      const g = gantries.length
      gantries.push({ dir, chainageM: c, ...legs })
      for (const s of group) {
        const line = s.lines[0]
        const f = frame(line, dir, c)
        signals.push({
          ...s,
          chainageM: c,
          x: f.x + f.lx * hung,
          z: f.z + f.lz * hung,
          heading: Math.atan2(-f.tx, -f.tz),
          gantry: g,
          railX: f.x,
          railZ: f.z,
        })
      }
    }
  }
  signals.sort((a, b) => a.chainageM - b.chainageM || a.dir - b.dir)
  signals.forEach((s, i) => {
    s.id = i
  })
  return { signals, gantries }
}

/** A gantry's two feet across every Track at a chainage, each pushed out until clear, or null. */
function gantryLegs(
  layout: TrackLayout,
  track: TrainTrack,
  c: number,
  rails: RailIndex | null,
  platforms: AreaIndex,
  railClear: number,
): { a: Pt; b: Pt } | null {
  const pose = poseAt(track, c)
  // A positive Track offset points this way (railPoint's convention).
  const px = -Math.cos(pose.angleRad)
  const pz = Math.sin(pose.angleRad)
  const [lo, hi] = spanAt(layout, c)
  // Every Line's own lateral too: where the rails run wider than the Tracks.
  let min = lo
  let max = hi
  for (let l = 0; l < Math.min(WESTERN_LINES, layout.lines.length); l++) {
    const lat = trackLateralAtChainage(layout, l, c)
    min = Math.min(min, lat)
    max = Math.max(max, lat)
  }
  const foot = (from: number, sign: 1 | -1): Pt | null => {
    for (let d = LEG_OUT_M; d <= LEG_OUT_M + LEG_PUSH_M; d += 0.5) {
      const off = from + sign * d
      const at: Pt = [pose.x + px * off, pose.z + pz * off]
      if (platforms.contains(at)) continue
      if (rails && rails.nearest(at) < railClear) continue
      return at
    }
    return null
  }
  const a = foot(max, 1)
  const b = foot(min, -1)
  return a && b ? { a, b } : null
}
