/**
 * Rake dimensions and yard-siding placement shared between Fleet (draws the
 * rake), Yards (draws the roads it stands on) and CameraRig (targets it in
 * follow mode) — kept in one place so a parked train's follow-camera and its
 * ballast can never drift from where it's actually rendered (ticket #17).
 */
import { clamp } from 'es-toolkit'
import type { NetworkData } from '../data/network-types'
import { offsetInSection, sectionIndexAt, spanAt, type TrackLayout } from '../data/track-layout'
import { trackForLine } from '../sim/lines'
import type { Projection } from './projection'
import { rakeLengthM } from './rake-coaches'
import { cumulativeLength, poseAt, smoothstep, type TrainTrack } from './track-geometry'

/** A 12-coach Rake's length, nose to nose: the usual one (rake-coaches.ts). */
export const RAKE_LEN = rakeLengthM(12)

/**
 * Every car shed's stabling roads, by yard id: the real yard tracks the
 * track bake picked from OSM (`pnpm bake:tracks`), one parked Rake to a road.
 * Each is a posable TrainTrack whose "chainage" is metres from its own start
 * (hence scale 1).
 */
export function buildYardRoadTracks(
  network: NetworkData,
  projection: Projection,
  _corridor: TrainTrack,
  layout: TrackLayout,
): Map<string, TrainTrack[]> {
  return new Map(
    network.yards.map((yard) => [
      yard.id,
      (layout.yards[yard.id] ?? []).map((road) => {
        const points = road.map(projection.toScene)
        return { points, lengths: cumulativeLength(points), scale: 1 }
      }),
    ]),
  )
}

/** Where a parked Rake's nose stands on its road: the Rake centred along it. */
export function parkedNoseM(road: TrainTrack, rakeLengthM = RAKE_LEN): number {
  return (road.lengths[road.lengths.length - 1] + rakeLengthM) / 2
}

/** The road a parked rake stands on; slot comes from the sim (ticket #17). */
export function roadForSlot(roads: TrainTrack[], slot: number | null): TrainTrack {
  return roads[clamp(slot ?? 0, 0, roads.length - 1)]
}

/**
 * Where a Station is drawn from: the middle of its real Tracks at its
 * chainage. Neither the corridor centreline nor the station's own OSM point
 * will do — the Tracks run up to 40 m off the one (Borivali, Andheri), and
 * the other is often the station building, off to one side of them.
 */
export function stationCentre(
  track: TrainTrack,
  layout: TrackLayout,
  chainageM: number,
): { x: number; z: number; angleRad: number; halfSpanM: number } {
  const pose = poseAt(track, chainageM)
  const [right, left] = spanAt(layout, chainageM)
  const mid = (right + left) / 2
  return {
    x: pose.x - Math.cos(pose.angleRad) * mid,
    z: pose.z + Math.sin(pose.angleRad) * mid,
    angleRad: pose.angleRad,
    halfSpanM: (left - right) / 2,
  }
}

/**
 * Where a physical Track is at a chainage: its offset from the Route
 * centreline, measured from OSM (`pnpm bake:tracks`, #51).
 */
export function trackOffsetAt(layout: TrackLayout, track: number, chainageM: number): number {
  return offsetInSection(layout, layout.sections[sectionIndexAt(layout, chainageM)], track, chainageM)
}

/**
 * Distance over which a Rake slides from one Section's Track to the next one's.
 * Where the two are the same rails, as the real layout mostly has them, there
 * is nothing to slide; where they are not, a Track's width over this reads as
 * a turnout, not a swerve.
 */
const TRACK_SHIFT_M = 400

/**
 * The same offset as a continuous function of chainage, so a rake slides
 * between Tracks instead of jumping between them.
 *
 * Taken straight from the section a train happens to be in, the offset is a
 * step function: the moment its chainage crosses a boundary the whole rake
 * jumps sideways by half a Track to a Track and a half. Nine of this Route's
 * stations sit *exactly* on a boundary — the bake derives section spans
 * station to station — so a rake standing at one of those platforms is
 * standing on the step, and the first metre it moves flips it onto another
 * track.
 *
 * The shift therefore happens entirely within the lower-chainage section, on
 * the approach to the boundary, rather than straddling it: at the boundary
 * itself the Rake is already fully on the next Section's Track, which is the
 * Track that Section's platforms are drawn for. Centring the easing on the
 * boundary instead leaves a dwelling Rake parked half a Track off the one it
 * is supposed to be standing on at all nine of those stations.
 */
const detailed = new WeakMap<TrackLayout, ({ stepM: number; origin: number; path: Float32Array } | null)[]>()

/**
 * A Line's path at its detail step: the STEP_M path filled in, the baked
 * detail laid over it, which runs on past both ends of the Route (a
 * terminus's rails to its buffers). Sample k is chainage (k + origin) * stepM.
 * Built once per layout.
 */
function detailedLine(layout: TrackLayout, line: number): { stepM: number; origin: number; path: Float32Array } | null {
  let all = detailed.get(layout)
  if (!all) {
    const d = layout.lineDetail
    all = layout.lines.map((coarse, l) => {
      if (!d || coarse.length < 2) return null
      const per = Math.round(layout.stepM / d.stepM)
      const n = (coarse.length - 1) * per + 1
      const mine = d.patches.filter((p) => p.line === l)
      const origin = Math.min(0, ...mine.map((p) => p.from))
      const end = Math.max(n, ...mine.map((p) => p.from + p.cm.length))
      const path = new Float32Array(end - origin)
      for (let k = origin; k < end; k++) {
        const c = Math.max(0, Math.min(n - 1, k))
        const i = Math.min(coarse.length - 2, Math.floor(c / per))
        path[k - origin] = coarse[i] + (coarse[i + 1] - coarse[i]) * (c / per - i)
      }
      for (const p of mine) {
        let cm = 0
        p.cm.forEach((step, j) => {
          cm += step
          path[p.from + j - origin] = cm / 100
        })
      }
      return { stepM: d.stepM, origin, path }
    })
    detailed.set(layout, all)
  }
  return all[line] ?? null
}

export function trackLateralAtChainage(layout: TrackLayout, line: number, chainageM: number): number {
  // Where a train is drawn: the Line's own path along the real rails, baked
  // from this easing as its target (linePaths in scripts/bake-tracks.ts). The
  // easing below is what the bake asks of it, and the fallback without one.
  const fine = detailedLine(layout, line)
  if (fine) {
    const f = Math.max(0, Math.min(fine.path.length - 1, chainageM / fine.stepM - fine.origin))
    const i = Math.min(fine.path.length - 2, Math.floor(f))
    return fine.path[i] + (fine.path[i + 1] - fine.path[i]) * (f - i)
  }
  const path = layout.lines[line]
  if (path?.length) {
    const f = Math.max(0, Math.min(path.length - 1, chainageM / layout.stepM))
    const i = Math.min(path.length - 2, Math.floor(f))
    return path[i] + (path[i + 1] - path[i]) * (f - i)
  }
  const { sections } = layout
  const idx = sectionIndexAt(layout, chainageM)
  const section = sections[idx]
  const here = offsetInSection(layout, section, trackForLine(line, section.tracks), chainageM)
  if (idx === sections.length - 1) return here
  const shift = Math.min(TRACK_SHIFT_M, section.toM - section.fromM)
  const intoShift = chainageM - (section.toM - shift)
  if (intoShift <= 0) return here
  // Fully on the next Section's Track by the boundary, so the two sides agree
  // there and the offset is continuous across it. The next Section's offsets
  // run back past its start (SECTION_MARGIN_M in bake-tracks), so they are
  // real here too, not held.
  const next = sections[idx + 1]
  const there = offsetInSection(layout, next, trackForLine(line, next.tracks), chainageM)
  return here + smoothstep(intoShift / shift) * (there - here)
}

/**
 * A stretch where a train is drawn along a baked path of its own, not its
 * Line's: from cut `fromK`, every 5 m (`path`, the lateral in metres). Below
 * the path's chainage it is drawn on Line `below`, above it on `above`.
 */
export interface PathPiece {
  fromK: number
  path: Float32Array
  below: number
  above: number
}

const pieceIndex = new WeakMap<TrackLayout, Map<string, PathPiece>>()
const unrolled = (cm: number[]) => {
  let at = 0
  return Float32Array.from(cm, (d) => (at += d) / 100)
}
function pieces(layout: TrackLayout): Map<string, PathPiece> {
  let index = pieceIndex.get(layout)
  if (!index) {
    index = new Map()
    for (const tb of layout.turnbacks ?? []) {
      const down = tb.to % 2 === 0 // down Lines are even, and run up the chainage
      index.set(`turn:${tb.station}:${tb.from}:${tb.to}:${tb.cars}`, { fromK: tb.fromK, path: unrolled(tb.cm), below: down ? tb.from : tb.to, above: down ? tb.to : tb.from })
    }
    for (const r of layout.roads ?? [])
      for (const p of r.paths) index.set(`road:${r.station}:${r.road}:${p.way}:${p.line}:${p.cars}`, { fromK: p.fromK, path: unrolled(p.cm), below: p.line, above: p.line })
    pieceIndex.set(layout, index)
  }
  return index
}

/** A Rake turned round at a Station off its terminal roads: from the Line it came in on onto `to`, over the crossovers (TrackLayout.turnbacks). */
export function turnbackPiece(layout: TrackLayout, stationId: string, from: number, to: number, cars: number): PathPiece | null {
  return pieces(layout).get(`turn:${stationId}:${from}:${to}:${cars}`) ?? null
}

/** A train running into a terminal road from Line `line`, or out of it onto `line` (TrackLayout.roads). */
export function roadPiece(layout: TrackLayout, stationId: string, road: string, way: 'in' | 'out', line: number, cars: number): PathPiece | null {
  return pieces(layout).get(`road:${stationId}:${road}:${way}:${line}:${cars}`) ?? null
}

// Keyed by the switches themselves: a Service may cross over elsewhere on another kind of day.
const switchIndex = new WeakMap<TrackLayout, WeakMap<object, PathPiece[]>>()
/** A transfer's path (TrackLayout.transfers), its lateral at each cut from `fromK`. */
function transferPath(layout: TrackLayout, i: number): { fromK: number; at: Float32Array } {
  const t = layout.transfers![i]
  let o = 0
  return { fromK: t.fromK, at: Float32Array.from(t.cm, (c) => (o += c) / 100) }
}
/**
 * A train crossing over to the other Line of its direction for a stretch
 * (src/sim/line-switch.ts, #205): a piece per stretch, along the rails the
 * bake found out of its own Line (the switch's `out` transfer), the other
 * Line's own path, and back (`back`); its own Line either side. Cached per
 * Service's switches.
 */
export function switchPieces(
  layout: TrackLayout,
  _id: string,
  booked: number,
  switches: readonly { fromM: number; toM: number; lineId: number; out: number; back: number }[] | null,
): PathPiece[] {
  if (!switches || !switches.length || !layout.transfers) return []
  let index = switchIndex.get(layout)
  if (!index) switchIndex.set(layout, (index = new WeakMap()))
  let out = index.get(switches)
  if (out) return out
  const stepM = layout.lineDetail?.stepM ?? 5
  // Travel runs up the chainage on a down Line (even), down it on an up one.
  const sign = booked % 2 === 0 ? 1 : -1
  out = switches.map((sw) => {
    const a = transferPath(layout, sw.out)
    const b = transferPath(layout, sw.back)
    const aEnd = a.fromK + a.at.length - 1, bEnd = b.fromK + b.at.length - 1
    const fromK = Math.min(a.fromK, b.fromK), toK = Math.max(aEnd, bEnd)
    // Where, in travel, the way out reaches the other Line and the way back leaves it.
    const outLast = sign > 0 ? aEnd : a.fromK
    const backFirst = sign > 0 ? b.fromK : bEnd
    const path = new Float32Array(toK - fromK + 1)
    for (let k = fromK; k <= toK; k++) {
      let v: number
      if (sign * (k - outLast) <= 0) v = k >= a.fromK && k <= aEnd ? a.at[k - a.fromK] : trackLateralAtChainage(layout, booked, k * stepM)
      else if (sign * (k - backFirst) >= 0) v = k >= b.fromK && k <= bEnd ? b.at[k - b.fromK] : trackLateralAtChainage(layout, booked, k * stepM)
      else v = trackLateralAtChainage(layout, sw.lineId, k * stepM)
      path[k - fromK] = v
    }
    return { fromK, path, below: booked, above: booked }
  })
  index.set(switches, out)
  return out
}

/** Where a terminal road's train stands with its cab: the road's nose, by chainage (TrackLayout.roads). */
export function roadNoseM(layout: TrackLayout, stationId: string, road: string): number | null {
  return (layout.roads ?? []).find((r) => r.station === stationId && r.road === road)?.noseM ?? null
}

/**
 * Where a train is drawn across the corridor: on whichever of its path pieces
 * runs there; past a piece, within PIECE_REACH_M of it, on the Line that
 * piece says; otherwise on its own Line.
 */
export function pathLateral(layout: TrackLayout, lineId: number, own: PathPiece[] | null, chainageM: number): number {
  if (!own || !own.length) return trackLateralAtChainage(layout, lineId, chainageM)
  const stepM = layout.lineDetail?.stepM ?? 5
  let nearest: { piece: PathPiece; below: boolean; d: number } | null = null
  for (const piece of own) {
    const f = chainageM / stepM - piece.fromK
    const last = piece.path.length - 1
    if (f >= 0 && f <= last) {
      const i = Math.min(last - 1, Math.floor(f))
      return piece.path[i] + (piece.path[i + 1] - piece.path[i]) * (f - i)
    }
    const d = (f < 0 ? -f : f - last) * stepM
    if (!nearest || d < nearest.d) nearest = { piece, below: f < 0, d }
  }
  if (nearest && nearest.d <= PIECE_REACH_M) return trackLateralAtChainage(layout, nearest.below ? nearest.piece.below : nearest.piece.above, chainageM)
  return trackLateralAtChainage(layout, lineId, chainageM)
}
/** How far past a path piece its Lines hold: further than any Rake stands beyond one. */
const PIECE_REACH_M = 1000

/** How far a cab's nose runs out past its half of the coach pitch, in the model. */
export const NOSE_L = 0.65
// Where the cab is drawn ahead of the sim's chainage near a halt: the sim's
// (block working holds trains at the signals by it).
export { PLATFORM_NOSE_OFFSET_M, platformNoseOffsetM } from '../sim/nose-offset'
/**
 * Where a Line's rails are at a point along a Rake, the centreline moved out
 * to the Track's lateral there; `lineId` null for a yard road, which is
 * already offset.
 */
export function railPoint(
  layout: TrackLayout,
  track: TrainTrack,
  chainageM: number,
  alongOffset: number,
  lineId: number | null,
  out: { x: number; z: number },
  own: PathPiece[] | null = null,
) {
  const pose = poseAt(track, chainageM, alongOffset)
  const at = chainageM + alongOffset / track.scale
  const lateral = lineId === null ? 0 : pathLateral(layout, lineId, own, at)
  // Same normal convention as offsetPolyline: left of travel = (-dz, dx).
  out.x = pose.x - Math.cos(pose.angleRad) * lateral
  out.z = pose.z + Math.sin(pose.angleRad) * lateral
  return out
}
