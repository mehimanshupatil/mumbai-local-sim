/**
 * Where a motorman stops at each halt, and the yellow stop mark on a sleeper
 * between the rails there: the cab pulled up STOP_MARGIN_M short of the far
 * end of the real platform beside its Line (OSM's outlines). One for every
 * Station, Line and direction the timetable stops at.
 *
 * Found by walking the Line's own rails (railPoint, as Fleet poses the trains)
 * either side of the Station's chainage and keeping the samples a platform
 * edge runs beside; the run of them at the Station is its platform. Where OSM
 * has none beside the Line there, the nose falls back to the old rule,
 * PLATFORM_NOSE_OFFSET_M on from the Station's chainage.
 *
 * Pure: scene metres, no heights. `nose` is how far along the rails from the
 * Station's chainage the cab stops, signed like chainage (+ toward Virar), in
 * scene metres, as Fleet's offsets are.
 */
import { lineAt } from '../sim/line-switch'
import type { NetworkData } from '../data/network-types'
import type { TrackLayout } from '../data/track-layout'
import type { Timetable } from '../sim/simulate'
import type { Direction } from '../sim/types'
import { RailIndex, type Pt } from './platform-layout'
import { PLATFORM_NOSE_OFFSET_M, railPoint } from './rake-geometry'
import type { TrainTrack } from './track-geometry'

/** Short of the platform's far end, as a real stop mark stands. */
export const STOP_MARGIN_M = 10
/** A platform edge this close to a Line's rails runs beside it: 1.68 m by the book, OSM's outlines and the Line's path a couple of metres out; one beside the next Track over is 6 m or more. */
const BESIDE_M = 4.5
const STEP_M = 2
const SEARCH_M = 450
/** Gaps in a platform's run this long are its ramps and OSM's seams, not its end. */
const GAP_M = 8
/** Shorter than this beside the Line, it is not where a Rake stops. */
const MIN_RUN_M = 80
/** A platform starting further off than this from the Station is another's. */
const NEAR_M = 160
/** Never further than this (a platform running on past the search is one long run of several). */
export const MAX_NOSE_M = 400

export interface StopMark {
  stationId: string
  lineId: number
  direction: Direction
  nose: number
  /** True when it comes from a real platform, false the old fallback. */
  real: boolean
  x: number
  z: number
  /** The rails' heading there, toward travel: atan2(dx, dz). */
  heading: number
  /** The Line's path along the platform it stops at, every RUN_STEP_M (empty without a real one): which side of which platform it runs beside (#171). */
  run: Pt[]
}

/** How far apart a stop mark's `run` keeps its points. */
const RUN_STEP_M = 10

export const stopKey = (stationId: string, lineId: number, direction: Direction) => `${stationId}:${lineId}:${direction}`

/** The run of samples beside a platform at the Station: its two ends along the rails. */
function platformRun(beside: boolean[], offsets: number[]): [number, number] | null {
  const runs: [number, number][] = []
  let start = -1
  let last = -1
  for (let i = 0; i < beside.length; i++) {
    if (!beside[i]) continue
    if (start < 0 || offsets[i] - offsets[last] > GAP_M) {
      if (start >= 0) runs.push([offsets[start], offsets[last]])
      start = i
    }
    last = i
  }
  if (start >= 0) runs.push([offsets[start], offsets[last]])
  const near = runs
    .filter(([a, b]) => b - a >= MIN_RUN_M)
    .map((r) => ({ r, d: r[0] <= 0 && r[1] >= 0 ? 0 : Math.min(Math.abs(r[0]), Math.abs(r[1])) }))
    .filter((x) => x.d <= NEAR_M)
    .sort((a, b) => a.d - b.d)
  return near.length ? near[0].r : null
}

export function stopMarks(
  network: NetworkData,
  timetables: Timetable[],
  layout: TrackLayout,
  track: TrainTrack,
  platforms: Pt[][],
): StopMark[] {
  const at = new Map(network.stations.map((s) => [s.id, s.chainageM]))
  const edges = new RailIndex(platforms.map((r) => [...r, r[0]]))
  const offsets: number[] = []
  for (let o = -SEARCH_M; o <= SEARCH_M; o += STEP_M) offsets.push(o)
  const seen = new Set<string>()
  const out: StopMark[] = []
  const p = { x: 0, z: 0 }
  const q = { x: 0, z: 0 }
  for (const tt of timetables) {
    const { direction } = tt.def
    const sign = direction === 'down' ? 1 : -1
    for (const stop of tt.stops) {
      // The Line it is on at this halt: its own, but on a stretch it runs on another (src/sim/stretch-lines.ts).
      const lineId = lineAt(tt.def.lineId, tt.switches, stop.chainageM)
      const key = stopKey(stop.id, lineId, direction)
      if (seen.has(key) || !at.has(stop.id)) continue
      seen.add(key)
      const c = at.get(stop.id)!
      const beside = offsets.map((o) => edges.nearest([railPoint(layout, track, c, o, lineId, p).x, p.z]) <= BESIDE_M)
      const run = platformRun(beside, offsets)
      let nose = sign * PLATFORM_NOSE_OFFSET_M
      if (run) {
        const far = sign > 0 ? run[1] : run[0]
        nose = Math.max(-MAX_NOSE_M, Math.min(MAX_NOSE_M, far - sign * STOP_MARGIN_M))
      }
      const path: Pt[] = []
      if (run)
        for (let o = run[0]; o <= run[1]; o += RUN_STEP_M) {
          railPoint(layout, track, c, o, lineId, p)
          path.push([p.x, p.z])
        }
      railPoint(layout, track, c, nose, lineId, p)
      railPoint(layout, track, c, nose + sign, lineId, q)
      out.push({ stationId: stop.id, lineId, direction, nose, real: run !== null, x: p.x, z: p.z, heading: Math.atan2(q.x - p.x, q.z - p.z), run: path })
    }
  }
  return out.sort((a, b) => a.stationId.localeCompare(b.stationId) || a.lineId - b.lineId || a.direction.localeCompare(b.direction))
}
