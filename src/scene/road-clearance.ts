/**
 * Which Lines' platforms a Rake standing on a terminal road still stands
 * across (src/sim/terminal-roads.ts' RoadFouls): from its nose at the road's
 * nose back a Rake's length along the baked path in, every sample closer to a
 * Line's drawn rails than two coaches can pass. A road shorter than the Rake
 * between its points and its nose leaves the tail on the main line: Virar's
 * 1- holds about 207 m clear of the Down slow, a 12-coach Rake is 267 m.
 */
import type { TerminalRoad, TrackLayout } from '../data/track-layout'
import type { RakeLength } from '../sim/types'
import type { PlatformOf } from '../sim/terminal-roads'
import { WESTERN_LINES } from '../sim/types'
import { rakeLengthM } from './rake-coaches'
import { roadPiece, pathLateral, trackLateralAtChainage } from './rake-geometry'

/** Two coaches side by side, body to body: closer than this their bodies meet. */
export const PASS_CLEAR_M = 3.7
const STEP_M = 5

export function roadFouls(layout: TrackLayout, road: TerminalRoad, path: TerminalRoad['paths'][number]): number[] {
  const piece = roadPiece(layout, road.station, road.road, 'in', path.line, path.cars)
  if (!piece) return []
  // Down Lines are even and run up the chainage: the Rake trails back below its nose.
  const sign = path.line % 2 === 0 ? 1 : -1
  const length = rakeLengthM(path.cars as RakeLength)
  const out: number[] = []
  for (let line = 0; line < WESTERN_LINES; line++) {
    // Every 5 m from the cab, and the tail itself.
    for (let d = 0; d < length + STEP_M; d += STEP_M) {
      const c = road.noseM - sign * Math.min(d, length)
      if (Math.abs(pathLateral(layout, path.line, [piece], c) - trackLateralAtChainage(layout, line, c)) < PASS_CLEAR_M) {
        out.push(line)
        break
      }
    }
  }
  return out
}

/**
 * How far short of its Station a train running in on `path` is already drawn
 * on the road, in metres of its sim chainage (#246): from where the path leaves
 * its Line (the road's points), plus however far Fleet draws its cab ahead of
 * its sim chainage there (a road whose nose is past the Station). The planner
 * keeps the road for it from then, held at a signal or not.
 */
export function roadReach(layout: TrackLayout, road: TerminalRoad, path: TerminalRoad['paths'][number], stationM: number): number {
  const piece = roadPiece(layout, road.station, road.road, 'in', path.line, path.cars)
  if (!piece) return 0
  const sign = path.line % 2 === 0 ? 1 : -1
  // Back from the nose to the first cut on the Line: the points.
  let points = road.noseM
  while (sign * (road.noseM - points) < ROAD_REACH_MAX_M) {
    if (Math.abs(pathLateral(layout, path.line, [piece], points) - trackLateralAtChainage(layout, path.line, points)) < ON_LINE_M) break
    points -= sign * STEP_M
  }
  return sign * (stationM - points) + Math.max(0, sign * (road.noseM - stationM))
}
/** A road's points are within this of its nose; past it, a path still off its Line is a road laid beside it all the way. */
const ROAD_REACH_MAX_M = 2000
/** On its Line: within this of the Line's path. */
const ON_LINE_M = 0.5

/**
 * Which Lines' trains stand on one rail at each Station (src/sim/terminal-roads.ts'
 * PlatformOf): a train stands with its cab at its Line's stop mark, a 15-coach
 * Rake's length back; two Lines are one platform where those stretches come
 * closer than two coaches can pass, and so on through each other.
 */
export function platformGroups(
  layout: TrackLayout,
  stations: readonly { id: string; chainageM: number }[],
  noses: readonly { stationId: string; lineId: number; direction: 'up' | 'down'; nose: number }[],
): PlatformOf {
  const length = rakeLengthM(15)
  const noseOf = new Map(noses.map((n) => [`${n.stationId}:${n.lineId}:${n.direction}`, n.nose]))
  const groups = new Map<string, number[]>()
  const groupAt = (stationId: string) => {
    const known = groups.get(stationId)
    if (known) return known
    const at = stations.find((s) => s.id === stationId)
    const parent = Array.from({ length: WESTERN_LINES }, (_, l) => l)
    const root = (l: number): number => (parent[l] === l ? l : (parent[l] = root(parent[l])))
    if (at) {
      // Each Line's stand: from its cab back along the Rake, by chainage.
      const stand = (line: number) => {
        const sign = line % 2 === 0 ? 1 : -1
        const nose = noseOf.get(`${stationId}:${line}:${sign > 0 ? 'down' : 'up'}`)
        if (nose === undefined) return null
        const head = at.chainageM + sign * nose
        return [Math.min(head, head - sign * length), Math.max(head, head - sign * length)] as const
      }
      for (let a = 0; a < WESTERN_LINES; a++)
        for (let b = a + 1; b < WESTERN_LINES; b++) {
          const sa = stand(a), sb = stand(b)
          if (!sa || !sb) continue
          for (let c = Math.max(sa[0], sb[0]); c <= Math.min(sa[1], sb[1]); c += STEP_M)
            if (Math.abs(trackLateralAtChainage(layout, a, c) - trackLateralAtChainage(layout, b, c)) < PASS_CLEAR_M) {
              parent[root(b)] = root(a)
              break
            }
        }
    }
    const out = parent.map((_, l) => root(l))
    groups.set(stationId, out)
    return out
  }
  return (stationId, lineId) => (lineId < WESTERN_LINES ? `platform${groupAt(stationId)[lineId]}` : `line${lineId}`)
}
