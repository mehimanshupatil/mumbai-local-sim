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
 * How far short of its Station a train running in on `path` is when its cab
 * reaches the tail of a Rake standing on the road (#246; the sim runs it to
 * the road's nose, src/sim/stop-cabs.ts, #256), so one held at Borivali's Down
 * slow home is already in bay 1's reach. The planner keeps the road for it
 * from then, held at a signal or not.
 */
export function roadReach(_layout: TrackLayout, road: TerminalRoad, path: TerminalRoad['paths'][number], stationM: number): number {
  const sign = path.line % 2 === 0 ? 1 : -1
  const tail = sign * (road.noseM - stationM) - rakeLengthM(path.cars as RakeLength) - TAIL_GAP_M
  return Math.max(0, -tail)
}
/** A cab drawn this close behind a standing Rake's tail meets it (the clearance test samples every 20 m, 10 m either way). */
const TAIL_GAP_M = 10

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

/** A move through a terminus's throat: a road's way in from a Line, or out onto one, `${road}:${way}:${line}:${cars}`. */
export const moveKey = (road: string, way: 'in' | 'out', line: number, cars: number) => `${road}:${way}:${line}:${cars}`

/**
 * Which moves through each terminus's throat foul each other (#247), as
 * `${a}|${b}` both ways round, by Station: along the stretch both baked paths
 * cover, somewhere closer than two coaches can pass, unless the two run the
 * same way on one rail there all the while, or both come in from one Line or
 * go out onto one (one following the other: block working's). The planner keeps two such moves out of the throat at once.
 */
export function roadCrossings(layout: TrackLayout): Map<string, Set<string>> {
  const stepM = layout.lineDetail?.stepM ?? 5
  const moves = (layout.roads ?? []).flatMap((r) =>
    r.paths.flatMap((p) => {
      const piece = roadPiece(layout, r.station, r.road, p.way, p.line, p.cars)
      if (!piece) return []
      const from = piece.fromK * stepM
      const to = (piece.fromK + piece.path.length - 1) * stepM
      // Down Lines are even: a way in on a down Line and a way out onto one both run down the chainage.
      return [{ station: r.station, key: moveKey(r.road, p.way, p.line, p.cars), way: p.way, line: p.line, cars: p.cars, dir: p.line % 2 === 0 ? 1 : -1, from, to, lat: (c: number) => pathLateral(layout, p.line, [piece], c) }]
    }),
  )
  const out = new Map<string, Set<string>>()
  for (let i = 0; i < moves.length; i++)
    for (let j = i + 1; j < moves.length; j++) {
      const a = moves[i], b = moves[j]
      if (a.station !== b.station) continue
      // Two ways in from one Line, or out onto one, are one train behind the other there.
      if (a.way === b.way && a.line === b.line) continue
      const from = Math.max(a.from, b.from), to = Math.min(a.to, b.to)
      let fouls = false
      for (let c = Math.ceil(from / STEP_M) * STEP_M; c <= to && !fouls; c += STEP_M) {
        const sep = Math.abs(a.lat(c) - b.lat(c))
        if (sep < PASS_CLEAR_M && (a.dir !== b.dir || sep >= SAME_RAIL_M)) fouls = true
      }
      if (!fouls) continue
      const set = out.get(a.station) ?? out.set(a.station, new Set()).get(a.station)!
      set.add(`${a.key}|${b.key}`).add(`${b.key}|${a.key}`)
    }
  return out
}
/** Two paths closer than this are on one rail. */
const SAME_RAIL_M = 0.3

/**
 * Where each way in to a terminal road at `stations` leaves its Line, and
 * each way out joins it, keyed `station:road:way:line:cars`: short of there
 * (on the road side) the train is on none of that Line's blocks (#247: a train
 * leaving Borivali's bay 1 joins the Up slow 1.4 km south of the bays, and
 * held its platform's block, which the trains starting there kept taken).
 */
export function roadJoins(layout: TrackLayout, stations: string[]): Map<string, number> {
  const stepM = layout.lineDetail?.stepM ?? 5
  const out = new Map<string, number>()
  for (const r of layout.roads ?? []) {
    if (!stations.includes(r.station)) continue
    for (const p of r.paths) {
      const piece = roadPiece(layout, r.station, r.road, p.way, p.line, p.cars)
      if (!piece) continue
      const a = piece.fromK * stepM, b = (piece.fromK + piece.path.length - 1) * stepM
      const onLine = (c: number) => Math.abs(pathLateral(layout, p.line, [piece], c) - trackLateralAtChainage(layout, p.line, c)) < ON_LINE_M
      // From the path's end away from the road, toward its nose, while it is on its Line.
      const step = r.noseM > (a + b) / 2 ? STEP_M : -STEP_M
      let join = step > 0 ? a : b
      while (Math.abs(join - r.noseM) > STEP_M && onLine(join + step)) join += step
      out.set(`${r.station}:${r.road}:${p.way}:${p.line}:${p.cars}`, join)
    }
  }
  return out
}
/** A path this close to its Line's rail is on it. */
const ON_LINE_M = 0.5
