/**
 * Where the colour-light signals stand (#120). Every Line gets, in its own
 * direction of travel, a starter just beyond each of its stop marks (the
 * platform's far end) and a home a train's length and a little before it
 * (the platform's near end); between them automatics, evenly spaced no more
 * than a block apart. Lines sharing a Track at a spot share its signals.
 *
 * A signal stands on a post on its Track's left, as Indian Railways places
 * them, where a post fits clear of every rail and off every platform;
 * elsewhere (a Track with another close on its left) its head hangs from a
 * gantry over all the Tracks there, the girder above the overhead wires, the
 * head on a rod between the Tracks, clear of the pantographs. Gantries a few
 * metres apart in one direction are one gantry.
 *
 * At the junctions the homes carry a route indicator and a calling-on head.
 */
import type { NetworkData } from '../data/network-types'
import { type TrackLayout, spanAt } from '../data/track-layout'
import { trackForLineAt } from '../sim/lines'
import { WESTERN_LINES } from '../sim/types'
import { AreaIndex, type Pt } from './lineside-place'
import { RailIndex } from './platform-layout'
import { railPoint, trackLateralAtChainage } from './rake-geometry'
import type { StopMark } from './stop-marks'
import { poseAt, type TrainTrack } from './track-geometry'

export type SignalKind = 'starter' | 'home' | 'automatic'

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

export const JUNCTIONS = ['dadar', 'bandra', 'andheri', 'borivali']
/** A 12-car Rake's length, near enough: the home stands this much and `home` before the stop mark. */
const RAKE_M = 245
/** Gantry candidates within this of each other, one way, are one gantry. */
const GANTRY_MERGE_M = 90
/** How far beyond the outermost Track a gantry leg starts, and how far it may move out to get clear. */
const LEG_OUT_M = 3.2
const LEG_PUSH_M = 14

const RANK: Record<SignalKind, number> = { starter: 0, home: 1, automatic: 2 }

interface Candidate {
  kind: SignalKind
  line: number
  dir: 1 | -1
  c: number
  junction: boolean
}

export function signalLayout(
  network: NetworkData,
  layout: TrackLayout,
  track: TrainTrack,
  marks: StopMark[],
  o: SignalPlaceOptions,
): { signals: SignalPlace[]; gantries: GantryPlace[] } {
  const sections = network.sections
  const first = Math.min(...network.stations.map((s) => s.chainageM))
  const last = Math.max(...network.stations.map((s) => s.chainageM))
  const junctions = new Set(o.junctions ?? JUNCTIONS)
  const rails = o.rails ? new RailIndex(o.rails) : null
  const platforms = new AreaIndex(o.platforms ?? [])
  const hung = o.hungOffset ?? 2.3
  const stationAt = new Map(network.stations.map((s) => [s.id, s.chainageM]))

  // 1. Each Line's signals along its own run.
  const candidates: Candidate[] = []
  // The Western Lines only: the Harbour's signals are its own Route's (#205).
  for (let line = 0; line < Math.min(WESTERN_LINES, layout.lines.length); line++) {
    const dir: 1 | -1 = line % 2 === 0 ? 1 : -1
    const fixed: Candidate[] = []
    for (const m of marks) {
      if (m.lineId !== line || !m.real) continue
      if ((m.direction === 'down' ? 1 : -1) !== dir) continue
      // A stop mark's nose is where the cab stops, from its Station's chainage.
      const nose = (stationAt.get(m.stationId) ?? 0) + m.nose
      const starter = nose + dir * o.starter
      const home = nose - dir * (RAKE_M + o.home)
      if (starter > first && starter < last) fixed.push({ kind: 'starter', line, dir, c: starter, junction: false })
      if (home > first && home < last) fixed.push({ kind: 'home', line, dir, c: home, junction: junctions.has(m.stationId) })
    }
    fixed.sort((a, b) => a.c - b.c)
    // A starter and a home closer than the gap: keep the starter.
    const kept: Candidate[] = []
    for (const f of fixed) {
      const prev = kept[kept.length - 1]
      if (prev && f.c - prev.c < o.gap) {
        if (RANK[f.kind] < RANK[prev.kind]) kept[kept.length - 1] = f
        continue
      }
      kept.push(f)
    }
    // Automatics between, evenly, no more than a block apart, and from the Route's ends.
    const stops = [first, ...kept.map((k) => k.c), last]
    for (let i = 0; i < stops.length - 1; i++) {
      const gap = stops[i + 1] - stops[i]
      const n = Math.ceil(gap / o.block) - 1
      for (let k = 1; k <= n; k++) kept.push({ kind: 'automatic', line, dir, c: stops[i] + (gap * k) / (n + 1), junction: false })
    }
    candidates.push(...kept)
  }

  // 2. Lines sharing a Track: one signal for both, the higher kind kept.
  candidates.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.c - b.c)
  const merged: { cand: Candidate; lines: number[] }[] = []
  const byKey = new Map<string, { cand: Candidate; lines: number[] }[]>()
  for (const cand of candidates) {
    const trackNo = trackForLineAt(sections, cand.line, cand.c)
    const key = `${trackNo}:${cand.dir}`
    const list = byKey.get(key) ?? []
    const near = list.find((m) => Math.abs(m.cand.c - cand.c) < o.gap && trackForLineAt(sections, m.cand.line, cand.c) === trackNo)
    if (near) {
      if (!near.lines.includes(cand.line)) near.lines.push(cand.line)
      continue
    }
    const entry = { cand, lines: [cand.line] }
    list.push(entry)
    byKey.set(key, list)
    merged.push(entry)
  }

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
    if (clearAt(post)) signals.push(place)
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
