/**
 * Which run a terminating Rake works next. The PTT prints every run on its
 * own and links none (it reuses train numbers too), so the link is inferred
 * as the real service turns a Rake round: at the station a run ends, the
 * earliest run leaving it the other way that the same Rake can work: the
 * same length, AC with AC and non-AC with non-AC (a slow Rake can run fast),
 * once the motorman has had time to change ends. Pure and deterministic.
 */
import type { NetworkData } from '../data/network-types'
import { DWELL_S, buildRealTimetable, cabOf, linkTimetables, type Timetable } from './simulate'
import { isHarbourLine, type Direction, type ServiceType } from './types'
import type { RunningDays } from './running-days'
import { ROAD_ENTER_S, planTermini, type PlatformOf, type PlatformStand, type TerminusRoads } from './terminal-roads'
import { lineAt } from './line-switch'

/** The least time between a Rake's arrival and its departure the other way. */
export const MIN_TURN_S = 4 * 60
/** Waiting longer than this, a Rake goes to the car shed instead. */
export const MAX_TURN_S = 45 * 60

export interface TurnbackRun {
  id: string
  serviceType: ServiceType
  direction: Direction
  /** The Line it is booked on: it arrives on it, and a run it turns onto leaves on its own. */
  lineId: number
  /** Coaches as the PTT books them; null where it is silent (either will do). */
  cars?: number | null
  /** The first stop's departure and the last stop's arrival. */
  first: { stationId: string; t: number }
  last: {
    stationId: string
    t: number
    /** When it was this many metres short of its last stop, as run (held at a signal or not); absent, the planner counts only `ROAD_ENTER_S`. */
    shortT?: (m: number) => number
  }
  /**
   * The terminal roads it was held on as run, null for none (block working
   * holds it at that road's nose: src/sim/stop-cabs.ts, #256): when given, the
   * only road the planner may give it at that end at Borivali and Virar, or none.
   */
  held?: { from: string | null; to: string | null }
}

const isAc = (r: TurnbackRun) => r.serviceType === 'ac'
/** Whether one Rake can work both runs: the same length, AC with AC and non-AC with non-AC (a slow Rake can run fast). */
export const sameRake = (a: TurnbackRun, b: TurnbackRun) =>
  isAc(a) === isAc(b) && (a.cars == null || b.cars == null || a.cars === b.cars)

/**
 * Whether a Rake that arrived at `stationId` on Line `from` can leave on Line
 * `to`: whether the real rails take it across from where it stands (the
 * baked turnback paths, TrackLayout.turnbacks). Absent, any can.
 */
export type CanTurn = (stationId: string, from: number, to: number, cars: number) => boolean

/**
 * Each arriving run's next run, by id: arrivals in the order they arrive,
 * each taking the earliest unclaimed departure it can work and the rails
 * can take it to (planTermini, with no termini of roads). Express runs (the
 * synthetic long-distance trains) are never turned.
 */
export function linkTurnbacks(runs: TurnbackRun[], canTurn: CanTurn = () => true): Map<string, string> {
  return planTermini(runs, canTurn, []).next
}

/** A real Service as src/data/western-real-timetable.json has it. */
export interface RealService {
  id: string
  serviceType: ServiceType
  direction: Direction
  lineId: number
  cars?: number | null
  stops: { stationId: string; t: number }[]
  /** The days it runs (running-days.ts); left out, every day. */
  days?: RunningDays
}

/** The real day's Timetables, each terminating Rake turned round onto the run it works next, where the rails allow. */
export function buildRealDay(network: NetworkData, services: RealService[], canTurn: CanTurn = () => true, termini: TerminusRoads[] = []): Timetable[] {
  // Every train's stand at each Station where runs end, which a Rake turning
  // round there on its own Line's platform must keep clear of (#205).
  const ends = new Set(services.map((s) => s.stops[s.stops.length - 1].stationId))
  const stands: PlatformStand[] = services.flatMap((svc) =>
    svc.stops.flatMap((stop, i) =>
      ends.has(stop.stationId)
        ? [{ id: svc.id, stationId: stop.stationId, lineId: svc.lineId, s: (i === 0 ? stop.t - DWELL_S : stop.t) - ROAD_ENTER_S, e: i === 0 ? stop.t : stop.t + DWELL_S }]
        : [],
    ),
  )
  const plan = planTermini(
    services.map((s) => ({ ...s, first: s.stops[0], last: s.stops[s.stops.length - 1] })),
    canTurn,
    termini,
    stands,
  )
  return linkTimetables(
    services.map((svc) => buildRealTimetable(network, svc, svc.stops)),
    plan.next,
  ).map((tt) => {
    const from = plan.fromRoad.get(tt.def.id) ?? null
    const to = plan.toRoad.get(tt.def.id) ?? null
    return from || to ? { ...tt, roads: { from, to } } : tt
  })
}

/**
 * Plan again which Rake works which run, and on which terminal road, on the
 * day's times as run (src/sim/block-working.ts, #223): as buildRealDay plans
 * them on the booked times. Each run's stops and legs are kept as they are;
 * only `chain` and `roads` are set afresh. The synthetic expresses are left as
 * they were.
 */
export function relinkTermini(timetables: Timetable[], canTurn: CanTurn = () => true, termini: TerminusRoads[] = [], platformOf?: PlatformOf, keepRoads = false): Timetable[] {
  const real = timetables.filter((tt) => tt.def.serviceType !== 'express')
  const services: RealService[] = real.map((tt) => ({
    id: tt.def.id,
    serviceType: tt.def.serviceType,
    direction: tt.def.direction,
    lineId: tt.def.lineId,
    cars: tt.def.cars,
    stops: tt.stops.map((s, i) => ({ stationId: s.id, t: i === 0 ? s.departT : s.arriveT })),
  }))
  const ends = new Set(services.map((s) => s.stops[s.stops.length - 1].stationId))
  const stands: PlatformStand[] = real.flatMap((tt) =>
    tt.stops.flatMap((stop) => (ends.has(stop.id) ? [{ id: tt.def.id, stationId: stop.id, lineId: lineAt(tt.def.lineId, tt.switches, stop.chainageM), s: stop.arriveT - ROAD_ENTER_S, e: stop.departT }] : [])),
  )
  const shortOf = new Map(real.map((tt) => [tt.def.id, shortT(tt)]))
  // Keeping the roads it was held on (#256): each run may keep its own or lose it.
  const heldOf = new Map(keepRoads ? real.map((tt) => [tt.def.id, tt.roads ?? { from: null, to: null }] as const) : [])
  const plan = planTermini(
    services.map((s) => ({ ...s, first: s.stops[0], last: { ...s.stops[s.stops.length - 1], shortT: shortOf.get(s.id) }, held: heldOf.get(s.id) })),
    canTurn,
    termini,
    stands,
    platformOf,
  )
  const relinked = linkTimetables(
    real.map(({ chain: _c, roads: _r, ...tt }) => tt),
    plan.next,
  ).map((tt) => {
    const from = plan.fromRoad.get(tt.def.id) ?? null
    const to = plan.toRoad.get(tt.def.id) ?? null
    return from || to ? { ...tt, roads: { from, to } } : tt
  })
  const byId = new Map(relinked.map((tt) => [tt.def.id, tt]))
  return timetables.map((tt) => byId.get(tt.def.id) ?? tt)
}

/**
 * When a run was `m` metres short of its last Station, along its last leg as run
 * (its stands at signals included); leaving the stop before, where that is
 * further back than the leg.
 */
function shortT(tt: Timetable): ((m: number) => number) | undefined {
  const n = tt.stops.length
  if (n < 2) return undefined
  const from = tt.stops[n - 2]
  const leg = tt.legs[n - 2]
  // Short of the Station, though the leg runs to its cab (#256).
  const length = Math.abs(tt.stops[n - 1].chainageM - cabOf(from))
  return (m) => {
    if (m >= length) return from.departT
    let lo = 0
    let hi = leg.durationS
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2
      if (leg.at(mid).distanceM < length - m) lo = mid
      else hi = mid
    }
    return from.departT + hi
  }
}

/** Every turn the timetable could ask for: at each Station where runs end and others start, each Line they arrive on to each they leave on, the other way. */
export function possibleTurns(services: RealService[]): { stationId: string; from: number; to: number; cars: 12 | 15 }[] {
  const arrive = new Map<string, Set<number>>()
  const leave = new Map<string, Set<number>>()
  const add = (m: Map<string, Set<number>>, k: string, v: number) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(v)
  for (const s of services) {
    if (s.serviceType === 'express') continue
    add(arrive, s.stops[s.stops.length - 1].stationId, s.lineId)
    add(leave, s.stops[0].stationId, s.lineId)
  }
  const out: { stationId: string; from: number; to: number; cars: 12 | 15 }[] = []
  for (const [stationId, froms] of [...arrive].sort((a, b) => a[0].localeCompare(b[0])))
    for (const from of [...froms].sort())
      for (const to of [...(leave.get(stationId) ?? [])].sort())
        // The other way, and on the same Route's rails: a Harbour Rake never works a Western run.
        if (from % 2 !== to % 2 && isHarbourLine(from) === isHarbourLine(to)) for (const cars of [12, 15] as const) out.push({ stationId, from, to, cars })
  return out
}
