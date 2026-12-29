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

export interface TerminusRoads extends TerminalRoadsAt {
  /** Each road and which ways it can be used: `${line}:${cars}` in, and out. */
  ways: { road: string; ins: Set<string>; outs: Set<string> }[]
}

/** The termini as the sim plans them: the table, and the ways the baked paths make. */
export function terminiOf(table: TerminalRoadsAt[], baked: TerminalRoad[]): TerminusRoads[] {
  return table.map((t) => ({
    ...t,
    ways: t.roads.map((road) => {
      const paths = baked.filter((r) => r.station === t.stationId && r.road === road).flatMap((r) => r.paths)
      const key = (p: { line: number; cars: number }) => `${p.line}:${p.cars}`
      return { road, ins: new Set(paths.filter((p) => p.way === 'in').map(key)), outs: new Set(paths.filter((p) => p.way === 'out').map(key)) }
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

export function planTermini(runs: TurnbackRun[], canTurn: CanTurn, termini: TerminusRoads[], stands: PlatformStand[] = []): TerminusPlan {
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
  const ownKey = (r: TurnbackRun) => `${r.last.stationId}:line${r.lineId}`
  // Every other train standing at a Line's platform there holds it too: a
  // Rake turns round on its own Line's platform only while none runs in or
  // stands there (#205), since the trains that only call keep their times.
  const standing = new Map<string, PlatformStand[]>()
  for (const st of stands) {
    const key = `${st.stationId}:line${st.lineId}`
    ;(standing.get(key) ?? standing.set(key, []).get(key)!).push(st)
  }
  const ownFree = (a: TurnbackRun, d: TurnbackRun, s: number, e: number) =>
    isFree(ownKey(a), s, e) &&
    (standing.get(ownKey(a)) ?? []).every((st) => st.id === a.id || st.id === d.id || e + ROAD_HEADWAY_S <= st.s || st.e + ROAD_HEADWAY_S <= s)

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
      if (runsIn(t, a)) {
        const road = runsOut(t, d)
          ? t.ways.find((w) => {
              if (!w.ins.has(`${a.lineId}:${cars}`) || !w.outs.has(`${d.lineId}:${cars}`) || !isFree(roadKey(t, w.road), s, e)) return false
              const others = t.ways.filter((o) => o !== w && isFree(roadKey(t, o.road), s, e)).length
              return others >= t.spare
            })
          : undefined
        if (road) {
          take(roadKey(t, road.road), s, e)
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
    if (runsOut(tOut, r) && !claimed.has(r.id)) calls.push({ run: r, t: tOut, s: r.first.t - ROAD_READY_S, e: r.first.t, way: 'out' })
  }
  calls.sort((x, y) => x.s - y.s || x.run.id.localeCompare(y.run.id) || x.way.localeCompare(y.way))
  for (const c of calls) {
    const key = `${c.run.lineId}:${carsOf(c.run)}`
    const road = c.t.ways.find((w) => (c.way === 'in' ? w.ins : w.outs).has(key) && isFree(roadKey(c.t, w.road), c.s, c.e))
    if (!road) continue
    take(roadKey(c.t, road.road), c.s, c.e)
    ;(c.way === 'in' ? toRoad : fromRoad).set(c.run.id, road.road)
  }
  return { next, toRoad, fromRoad }
}
