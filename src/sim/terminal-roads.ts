/**
 * Which road each train stands at, at the termini that have roads of their
 * own (src/data/terminal-roads.ts), and so which Rakes can turn round there.
 * A terminus holds only as many standing Rakes as it has roads: a Rake turns
 * round onto its next run only onto a road free for its whole stay, that its
 * Line runs into and the next run's Line runs out of, for its length (the
 * baked paths, TrackLayout.roads), leaving `spare` roads free all the while
 * for the trains that only call; otherwise it goes to the car shed and its
 * next run's Rake comes out from there. Off the roads, and at every other
 * Station, a Rake turns round on its own Line's platform, one at a time: the
 * scene draws each Line's train there in one place, and only while no other
 * train runs in or stands there (#205). Then each train that only calls, in
 * time order, takes the first road free for its few minutes there. Pure and
 * deterministic.
 */
import type { TerminalRoadsAt } from '../data/terminal-roads'
import type { TerminalRoad } from '../data/track-layout'
import { MAX_TURN_S, MIN_TURN_S, sameRake, type CanTurn, type TurnbackRun } from './turnback'

/** A train is on its road this long before it arrives (running in) ... */
export const ROAD_ENTER_S = 30
/** ... stands this long after arriving when it goes on to the car shed ... */
export const ROAD_CLEAR_S = 45
/** ... and one from the car shed comes onto its road this long before it leaves. */
export const ROAD_READY_S = 90
/** The least time between one train leaving a road and the next running in. */
export const ROAD_HEADWAY_S = 30
/**
 * A train running in is in the throat this long before it arrives, and one
 * leaving this long after it leaves (#247): the planner keeps two moves that
 * cross out of it at once wherever a road lets it.
 */
export const THROAT_IN_S = 120
export const THROAT_OUT_S = 120
/** Where trains have no Line platform to stand at (Churchgate), how long a road stays held after its train leaves, so the next is not drawn running in head-on to it. */
export const CLEAR_OUT_S = 60

export interface TerminusRoads extends TerminalRoadsAt {
  /**
   * Each road and which ways it can be used: `${line}:${cars}` in, and out;
   * and, by its coaches, the Lines whose platform a Rake standing on it still
   * fouls: a road shorter than the Rake between its points and its nose
   * leaves the Rake's tail on the main line (Virar's 1-, #205); and, by its
   * coaches, how far short of the Station a train running in is on it (#246).
   */
  ways: { road: string; ins: Set<string>; outs: Set<string>; fouls: Map<number, number[]>; reach: Map<number, number> }[]
  /** Which moves through its throat foul each other, `${a}|${b}` (src/scene/road-clearance.ts' moveKey, roadCrossings). */
  crossings: Set<string>
}

/** How far short of its Station a train running in by this path is already on the road (its points), in metres; none, only `ROAD_ENTER_S`. */
export type RoadReach = (road: TerminalRoad, path: TerminalRoad['paths'][number]) => number

/** Which Lines' platforms a Rake standing on a road by this path fouls (none if the road holds it clear). */
export type RoadFouls = (road: TerminalRoad, path: TerminalRoad['paths'][number]) => number[]

/** The termini as the sim plans them: the table, and the ways the baked paths make. */
export function terminiOf(
  table: TerminalRoadsAt[],
  baked: TerminalRoad[],
  fouls: RoadFouls = () => [],
  reaches: RoadReach = () => 0,
  crossings: Map<string, Set<string>> = new Map(),
): TerminusRoads[] {
  return table.map((t) => ({
    ...t,
    crossings: crossings.get(t.stationId) ?? new Set(),
    ways: t.roads.map((road) => {
      const roads = baked.filter((r) => r.station === t.stationId && r.road === road)
      const paths = roads.flatMap((r) => r.paths)
      const key = (p: { line: number; cars: number }) => `${p.line}:${p.cars}`
      // A Rake stands at the road's nose whichever Line it came in on.
      const fouled = new Map<number, number[]>()
      const reach = new Map<number, number>()
      for (const r of roads)
        for (const p of r.paths)
          if (p.way === 'in') {
            fouled.set(p.cars, [...new Set([...(fouled.get(p.cars) ?? []), ...fouls(r, p)])].sort())
            reach.set(p.cars, Math.max(reach.get(p.cars) ?? 0, reaches(r, p)))
          }
      return { road, ins: new Set(paths.filter((p) => p.way === 'in').map(key)), outs: new Set(paths.filter((p) => p.way === 'out').map(key)), fouls: fouled, reach }
    }),
  }))
}

export interface TerminusPlan {
  /** Each arriving run's next run, by id (as linkTurnbacks gives it). */
  next: Map<string, string>
  /** The road a run arrives at, at its last stop, by id. */
  toRoad: Map<string, string>
  /** The road a run leaves from, at its first stop, by id. */
  fromRoad: Map<string, string>
}

const carsOf = (...runs: TurnbackRun[]) => (runs.some((r) => r.cars === 15) ? 15 : 12)

/** A train standing at a Station's platform on its Line, from running in to leaving (#205). */
export interface PlatformStand {
  id: string
  stationId: string
  lineId: number
  s: number
  e: number
}

/**
 * Which platform a train on a Line stands at, at a Station: Lines the scene
 * draws on one rail there are one platform (Virar's Down slow and Down fast,
 * and the Up slow starting from the same road, #205). By default each Line its own.
 */
export type PlatformOf = (stationId: string, lineId: number) => string
const ownPlatform: PlatformOf = (_, lineId) => `line${lineId}`

export function planTermini(runs: TurnbackRun[], canTurn: CanTurn, termini: TerminusRoads[], stands: PlatformStand[] = [], platformOf: PlatformOf = ownPlatform): TerminusPlan {
  const at = new Map(termini.map((t) => [t.stationId, t]))
  const kindOk = (t: TerminusRoads, r: TurnbackRun) => !t.serviceTypes || (t.serviceTypes as string[]).includes(r.serviceType)
  const runsIn = (t: TerminusRoads | undefined, r: TurnbackRun): t is TerminusRoads =>
    !!t && r.last.stationId === t.stationId && r.direction === t.arriveDirection && t.arriveLines.includes(r.lineId) && kindOk(t, r)
  const runsOut = (t: TerminusRoads | undefined, r: TurnbackRun): t is TerminusRoads =>
    !!t && r.first.stationId === t.stationId && r.direction !== t.arriveDirection && t.leaveLines.includes(r.lineId) && kindOk(t, r)

  // When each road (and each Line's own platform, at a terminus that turns
  // Rakes there too) is taken.
  const taken = new Map<string, [number, number][]>()
  const isFree = (key: string, s: number, e: number) =>
    (taken.get(key) ?? []).every(([a, b]) => e + ROAD_HEADWAY_S <= a || b + ROAD_HEADWAY_S <= s)
  const take = (key: string, s: number, e: number) => (taken.get(key) ?? taken.set(key, []).get(key)!).push([s, e])
  const roadKey = (t: TerminusRoads, road: string) => `${t.stationId}#${road}`
  // A road reached through another (Virar's 2, through 1) holds that one too:
  // for a call, its whole few minutes; for a turn, only while it runs in and
  // while it leaves (`moves`), so a Rake may stand on the other between.
  const roadKeys = (t: TerminusRoads, road: string) => [roadKey(t, road), ...(t.through?.[road] ? [roadKey(t, t.through[road])] : [])]
  const throughFree = (t: TerminusRoads, road: string, moves: [number, number][]) => {
    const via = t.through?.[road]
    return !via || moves.every(([s, e]) => isFree(roadKey(t, via), s, e))
  }
  const takeThrough = (t: TerminusRoads, road: string, moves: [number, number][]) => {
    const via = t.through?.[road]
    if (via) for (const [s, e] of moves) take(roadKey(t, via), s, e)
  }
  const platformKey = (stationId: string, lineId: number) => `${stationId}:${platformOf(stationId, lineId)}`
  const ownKey = (r: TurnbackRun) => platformKey(r.last.stationId, r.lineId)
  // Every other train standing at a Line's platform there holds it too: a
  // Rake turns round on its own Line's platform only while none runs in or
  // stands there (#205), since the trains that only call keep their times.
  const standing = new Map<string, PlatformStand[]>()
  for (const st of stands) {
    const key = platformKey(st.stationId, st.lineId)
    ;(standing.get(key) ?? standing.set(key, []).get(key)!).push(st)
  }
  const platformFree = (key: string, a: TurnbackRun, d: TurnbackRun, s: number, e: number) =>
    isFree(key, s, e) && (standing.get(key) ?? []).every((st) => st.id === a.id || st.id === d.id || e + ROAD_HEADWAY_S <= st.s || st.e + ROAD_HEADWAY_S <= s)
  const ownFree = (a: TurnbackRun, d: TurnbackRun, s: number, e: number) => platformFree(ownKey(a), a, d, s, e)
  /**
   * The Lines' platforms a Rake on this road still stands across: only at a
   * terminus whose trains also stand at their Lines' own platforms (`ownLine`);
   * where every train stands on a road, the Lines' paths in are the roads.
   */
  // A train running in holds its road from its points on (#246), held at a signal there or not.
  // And, where a train with no road stands at its own Line's platform
  // (`ownLine`), from when it is in the throat on the road's lead, which the
  // train before it leaving the road must have cleared by then (#247); at
  // Churchgate, where it would be drawn on another's road, the planner only
  // prefers that (throatFree).
  const enters = (t: TerminusRoads, r: TurnbackRun, w: TerminusRoads['ways'][number], cars: number) => {
    const reach = w.reach?.get(cars) ?? 0
    return Math.min(r.last.t - (t.ownLine ? THROAT_IN_S : ROAD_ENTER_S), reach > 0 && r.last.shortT ? r.last.shortT(reach) : Infinity)
  }
  /**
   * A train leaving a road holds it until it is out of the throat, where
   * `ownLine`; at Churchgate, `CLEAR_OUT_S`, which costs fewer trains their road
   * (#247: there the whole throat cost twice as many theirs).
   */
  const leaves = (t: TerminusRoads, r: TurnbackRun) => r.first.t + (t.ownLine ? THROAT_OUT_S : CLEAR_OUT_S)
  const fouledKeys = (t: TerminusRoads, w: TerminusRoads['ways'][number], cars: number) =>
    t.ownLine ? [...new Set((w.fouls.get(cars) ?? []).map((l) => platformKey(t.stationId, l)))] : []

  // The moves through each throat so far, and when each is in it (#247).
  type Move = { key: string; s: number; e: number }
  const throat = new Map<string, Move[]>()
  const moveIn = (r: TurnbackRun, road: string, cars: number): Move => ({ key: `${road}:in:${r.lineId}:${cars}`, s: r.last.t - THROAT_IN_S, e: r.last.t })
  const moveOut = (r: TurnbackRun, road: string, cars: number): Move => ({ key: `${road}:out:${r.lineId}:${cars}`, s: r.first.t, e: r.first.t + THROAT_OUT_S })
  const throatFree = (t: TerminusRoads, ...moves: Move[]) =>
    moves.every((m) => (throat.get(t.stationId) ?? []).every((o) => o.e <= m.s || m.e <= o.s || !t.crossings.has(`${m.key}|${o.key}`)))
  const book = (t: TerminusRoads, ...moves: Move[]) => (throat.get(t.stationId) ?? throat.set(t.stationId, []).get(t.stationId)!).push(...moves)

  const local = runs.filter((r) => r.serviceType !== 'express')
  const departures = new Map<string, TurnbackRun[]>()
  for (const r of local) (departures.get(r.first.stationId) ?? departures.set(r.first.stationId, []).get(r.first.stationId)!).push(r)
  for (const list of departures.values()) list.sort((a, b) => a.first.t - b.first.t || a.id.localeCompare(b.id))

  const claimed = new Set<string>()
  const next = new Map<string, string>()
  const toRoad = new Map<string, string>()
  const fromRoad = new Map<string, string>()
  const arrivals = [...local].sort((a, b) => a.last.t - b.last.t || a.id.localeCompare(b.id))
  for (const a of arrivals) {
    const list = departures.get(a.last.stationId)
    if (!list) continue
    const t = at.get(a.last.stationId)
    for (const d of list) {
      const wait = d.first.t - a.last.t
      if (wait < MIN_TURN_S) continue
      if (wait > MAX_TURN_S) break
      if (d.direction === a.direction || claimed.has(d.id) || d.id === a.id) continue
      if (!sameRake(a, d)) continue
      const cars = carsOf(a, d)
      const s = a.last.t - ROAD_ENTER_S
      const e = d.first.t
      const out = t ? leaves(t, d) : e
      if (runsIn(t, a)) {
        const usable = (w: TerminusRoads['ways'][number]) => {
          const sw = enters(t, a, w, cars)
          if (!w.ins.has(`${a.lineId}:${cars}`) || !w.outs.has(`${d.lineId}:${cars}`) || !isFree(roadKey(t, w.road), sw, out) || !throughFree(t, w.road, [[sw, a.last.t], [d.first.t, out]])) return false
          if (!fouledKeys(t, w, cars).every((k) => platformFree(k, a, d, s, e))) return false
          const others = t.ways.filter((o) => o !== w && isFree(roadKey(t, o.road), s, e)).length
          return others >= t.spare
        }
        // At Borivali and Virar, only the road it was held on, where it was held
        // (#256: their roads stand far from the Lines' stop marks); then one whose
        // way in and out cross no other move in the throat then, before any.
        const ways = t.ownLine && (a.held || d.held) ? t.ways.filter((w) => w.road === a.held?.to && w.road === d.held?.from) : t.ways
        const road = runsOut(t, d)
          ? (ways.find((w) => usable(w) && throatFree(t, moveIn(a, w.road, cars), moveOut(d, w.road, cars))) ?? ways.find(usable))
          : undefined
        if (road) {
          book(t, moveIn(a, road.road, cars), moveOut(d, road.road, cars))
          take(roadKey(t, road.road), enters(t, a, road, cars), out)
          takeThrough(t, road.road, [[enters(t, a, road, cars), a.last.t], [d.first.t, out]])
          for (const k of fouledKeys(t, road, cars)) take(k, s, e)
          toRoad.set(a.id, road.road)
          fromRoad.set(d.id, road.road)
        } else {
          // No road: on its own Line's platform, where the terminus allows it.
          if (!t.ownLine || !ownFree(a, d, s, e) || !canTurn(a.last.stationId, a.lineId, d.lineId, cars)) continue
          take(ownKey(a), s, e)
        }
      } else {
        // Anywhere else, on its own Line's platform, one Rake at a time.
        if (!ownFree(a, d, s, e) || !canTurn(a.last.stationId, a.lineId, d.lineId, cars)) continue
        take(ownKey(a), s, e)
      }
      claimed.add(d.id)
      next.set(a.id, d.id)
      break
    }
  }

  // The trains that only call: each, in time order, onto the first road free
  // for its few minutes there that it can run into or out of.
  const calls: { run: TurnbackRun; t: TerminusRoads; s: number; e: number; way: 'in' | 'out' }[] = []
  for (const r of local) {
    const tIn = at.get(r.last.stationId)
    if (runsIn(tIn, r) && !next.has(r.id)) calls.push({ run: r, t: tIn, s: r.last.t - ROAD_ENTER_S, e: r.last.t + ROAD_CLEAR_S, way: 'in' })
    const tOut = at.get(r.first.stationId)
    if (runsOut(tOut, r) && !claimed.has(r.id)) calls.push({ run: r, t: tOut, s: r.first.t - ROAD_READY_S, e: leaves(tOut, r), way: 'out' })
  }
  calls.sort((x, y) => x.s - y.s || x.run.id.localeCompare(y.run.id) || x.way.localeCompare(y.way))
  for (const c of calls) {
    const cars = carsOf(c.run)
    const key = `${c.run.lineId}:${cars}`
    const from = (w: TerminusRoads['ways'][number]) => (c.way === 'in' ? Math.min(c.s, enters(c.t, c.run, w, cars)) : c.s)
    const fits = (w: TerminusRoads['ways'][number]) => (c.way === 'in' ? w.ins : w.outs).has(key) && roadKeys(c.t, w.road).every((k) => isFree(k, from(w), c.e))
    // A road that leaves the Rake across a platform a turning Rake holds is the last choice.
    const clear = (w: TerminusRoads['ways'][number]) => fouledKeys(c.t, w, cars).every((k) => isFree(k, c.s, c.e))
    const move = (w: TerminusRoads['ways'][number]) => (c.way === 'in' ? moveIn(c.run, w.road, cars) : moveOut(c.run, w.road, cars))
    const ways = c.t.ownLine && c.run.held ? c.t.ways.filter((w) => w.road === (c.way === 'in' ? c.run.held!.to : c.run.held!.from)) : c.t.ways
    const road = ways.find((w) => fits(w) && clear(w) && throatFree(c.t, move(w))) ?? ways.find((w) => fits(w) && clear(w)) ?? ways.find(fits)
    if (!road) continue
    book(c.t, move(road))
    for (const k of roadKeys(c.t, road.road)) take(k, from(road), c.e)
    ;(c.way === 'in' ? toRoad : fromRoad).set(c.run.id, road.road)
  }
  return { next, toRoad, fromRoad }
}
