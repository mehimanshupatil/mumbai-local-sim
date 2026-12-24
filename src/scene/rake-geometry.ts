/**
 * Rake dimensions and yard-siding placement shared between Fleet (draws the
 * rake), Yards (draws the roads it stands on) and CameraRig (targets it in
 * follow mode) — kept in one place so a parked train's follow-camera and its
 * ballast can never drift from where it's actually rendered (ticket #17).
 */
import type { NetworkData } from '../data/network-types'
import { offsetInSection, sectionIndexAt, spanAt, type TrackLayout, type TurnbackPath } from '../data/track-layout'
import { trackForLine } from '../sim/lines'
import { PLATFORM_LENGTH_M } from './config'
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
  return roads[Math.min(roads.length - 1, Math.max(0, slot ?? 0))]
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

const turnbackIndex = new WeakMap<TrackLayout, Map<string, { tb: TurnbackPath; path: Float32Array }>>()

/** The baked path of a Rake turned round at `stationId` from Line `from` onto `to` (TrackLayout.turnbacks), if any. */
export function turnbackPath(layout: TrackLayout, stationId: string, from: number, to: number, cars: number): { tb: TurnbackPath; path: Float32Array } | null {
  let index = turnbackIndex.get(layout)
  if (!index) {
    index = new Map()
    for (const tb of layout.turnbacks ?? []) {
      let cm = 0
      index.set(`${tb.station}:${tb.from}:${tb.to}:${tb.cars}`, { tb, path: Float32Array.from(tb.cm, (d) => (cm += d) / 100) })
    }
    turnbackIndex.set(layout, index)
  }
  return index.get(`${stationId}:${from}:${to}:${cars}`) ?? null
}

/** Where a turned Rake is drawn: on its path where it has one, before it (in travel) on the Line it arrived on, beyond it on its own. */
export function turnbackLateral(layout: TrackLayout, turn: { tb: TurnbackPath; path: Float32Array }, chainageM: number): number {
  const { tb, path } = turn
  const f = chainageM / (layout.lineDetail?.stepM ?? 5) - tb.fromK
  const down = tb.to % 2 === 0 // down Lines are even, and run up the chainage
  if (f < 0) return trackLateralAtChainage(layout, down ? tb.from : tb.to, chainageM)
  if (f > path.length - 1) return trackLateralAtChainage(layout, down ? tb.to : tb.from, chainageM)
  const i = Math.min(path.length - 2, Math.floor(f))
  return path[i] + (path[i + 1] - path[i]) * (f - i)
}

/** How far a cab's nose runs out past its half of the coach pitch, in the model. */
export const NOSE_L = 0.65
/** How close a dwelling rake's nose pulls up to the platform's far edge (in
 * the direction of travel) — a real driver pulls up as far as the starter
 * signal allows, not to the platform's midpoint. */
const PLATFORM_NOSE_MARGIN_M = 10
export const PLATFORM_NOSE_OFFSET_M = PLATFORM_LENGTH_M / 2 - PLATFORM_NOSE_MARGIN_M
/**
 * Distance (from the relevant stop, approaching or departing) over which the
 * nose offset blends in/out. Keyed on DISTANCE rather than speed: a speed-based
 * blend stalls near a stop, where speed is ~0 but position is still changing —
 * it reads as "hesitates, then darts to the platform edge" on arrival, and on
 * departure it regresses outright, sliding the rake backwards. A distance-keyed
 * smoothstep grows and shrinks in step with actual position instead.
 *
 * The margin above PLATFORM_NOSE_OFFSET_M keeps the nose's net motion
 * non-negative even at the steepest point of the smoothstep curve (its
 * derivative peaks at 1.5x the linear rate at the midpoint) — 2x leaves the
 * nose visibly still advancing there, not just barely non-decreasing.
 */
const PLATFORM_EDGE_BLEND_M = PLATFORM_NOSE_OFFSET_M * 2

function edgeBlend(distanceM: number, offsetM: number): number {
  // Twice the offset, so the nose never backs (the smoothstep's slope peaks at 1.5x).
  const window = Math.max(PLATFORM_EDGE_BLEND_M, 2 * Math.abs(offsetM))
  const t = Math.max(0, Math.min(1, distanceM / window))
  return 1 - t * t * (3 - 2 * t) // smoothstep, inverted: 1 at distance 0, 0 past the blend window
}

/**
 * How far ahead of its sim chainage a rake is actually drawn, unsigned.
 *
 * TrainState.chainageM is the rake's leading edge while moving (correct for a
 * real train's front relative to signals/platforms) — but while dwelling it
 * equals the station's own chainage exactly, and platforms are centred on that
 * same point, so an unshifted rake hangs most of its length off the back of
 * the platform. Blended continuously rather than gated on `dwelling`, which
 * would snap the whole rake forward the instant dwelling starts.
 *
 * `approachM` and `departM` are where the cab stops at the next and the last
 * halt, ahead of the Station's chainage in the direction of travel (negative
 * where its platform ends short of it): stop-marks.ts finds them from the
 * real platforms; without them, PLATFORM_NOSE_OFFSET_M.
 *
 * Shared with CameraRig: a cab camera placed at the sim chainage sits inside
 * its own rake wherever this offset is non-zero, which is every approach to
 * and departure from a station.
 */
export function platformNoseOffsetM(
  chainageM: number,
  nextStopChainageM: number,
  legDistanceM: number,
  approachM = PLATFORM_NOSE_OFFSET_M,
  departM = PLATFORM_NOSE_OFFSET_M,
): number {
  const approach = edgeBlend(Math.abs(nextStopChainageM - chainageM), approachM)
  const depart = edgeBlend(legDistanceM, departM)
  return approach >= depart ? approachM * approach : departM * depart
}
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
  turn: { tb: TurnbackPath; path: Float32Array } | null = null,
) {
  const pose = poseAt(track, chainageM, alongOffset)
  const at = chainageM + alongOffset / track.scale
  const lateral = lineId === null ? 0 : turn ? turnbackLateral(layout, turn, at) : trackLateralAtChainage(layout, lineId, at)
  // Same normal convention as offsetPolyline: left of travel = (-dz, dx).
  out.x = pose.x - Math.cos(pose.angleRad) * lateral
  out.z = pose.z + Math.sin(pose.angleRad) * lateral
  return out
}
