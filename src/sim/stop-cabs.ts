/**
 * Where each train's cab stands at each of its halts (#256): the sim runs it
 * between these, so where a train is in the sim is where the scene draws it,
 * and block working holds it by the same position. Pure.
 *
 * - At a halt, the stop mark for the Line it is on there (`noseOf`, from
 *   src/data/stop-noses.json, metres from the Station by chainage); with none,
 *   PLATFORM_NOSE_OFFSET_M on.
 * - Running into a terminal road, the road's nose; leaving one, a Rake's
 *   length back from it, where its new front stood.
 * - A Rake turned round off the roads stands where it came in: its new front
 *   is a Rake's length back from its arrival's stop mark.
 */
import type { LegProfile } from './kinematics'
import { easedLegProfile } from './kinematics'
import { lineAt } from './line-switch'
import { PLATFORM_NOSE_OFFSET_M } from './nose-offset'
import { cabOf, type Timetable } from './simulate'

export interface CabSpots {
  /** Where a train on a Line stops its cab at a Station, from the Station by chainage. */
  noseOf: (stationId: string, lineId: number, direction: 'up' | 'down') => number | undefined
  /** Where a terminal road's cab stops, by chainage. */
  roadNose: (stationId: string, road: string) => number | null
  /** A Rake's length, in metres. */
  length: (cars: number) => number
}

/**
 * Each stop's cab, as `spots` places it; with `ends` false, at every halt its
 * Line's stop mark, as block working holds it before the terminal roads and
 * turns are planned afresh on the times as run (relinkTermini).
 */
export function cabsOf(tt: Timetable, spots: CabSpots, ends = true): number[] {
  const sign = tt.def.direction === 'down' ? 1 : -1
  const len = spots.length(tt.def.cars)
  const mark = (stationId: string, chainageM: number, lineId: number, direction: 'up' | 'down') => {
    const n = spots.noseOf(stationId, lineId, direction)
    return chainageM + (n ?? (direction === 'down' ? 1 : -1) * PLATFORM_NOSE_OFFSET_M)
  }
  const last = tt.stops.length - 1
  return tt.stops.map((stop, j) => {
    const line = lineAt(tt.def.lineId, tt.switches, stop.chainageM)
    if (!ends) return mark(stop.id, stop.chainageM, line, tt.def.direction)
    if (j === last && tt.roads?.to) {
      const nose = spots.roadNose(stop.id, tt.roads.to)
      if (nose !== null) return nose
    }
    if (j === 0 && tt.roads?.from) {
      const nose = spots.roadNose(stop.id, tt.roads.from)
      if (nose !== null) return nose + sign * len
    }
    if (j === 0 && tt.chain?.fromLineId != null) return mark(stop.id, stop.chainageM, tt.chain.fromLineId, sign > 0 ? 'up' : 'down') + sign * len
    return mark(stop.id, stop.chainageM, line, tt.def.direction)
  })
}

/**
 * The day with each stop's cab placed, and each leg run between them in the
 * same time. Before block working (`ends` false), a leg whose ends moved is
 * stretched to the new distance, keeping its shape. After it, a leg keeps
 * where block working had it and eases from or to an end that moved (a
 * terminal road planned afresh on the times as run) near that end alone, so
 * it still stands at the signals it was held at; stretched only where the
 * leg is too short to ease.
 */
export function placeCabs(timetables: Timetable[], spots: CabSpots, ends = true, held = false): Timetable[] {
  return timetables.map((tt) => {
    const cabs = cabsOf(tt, spots, ends)
    if (cabs.every((c, j) => c === cabOf(tt.stops[j]))) return tt
    const sign = tt.def.direction === 'down' ? 1 : -1
    const stops = tt.stops.map((s, j) => ({ ...s, cabM: cabs[j] }))
    const legs = tt.legs.map((leg, i) => {
      const was = Math.abs(cabOf(tt.stops[i + 1]) - cabOf(tt.stops[i]))
      const now = Math.abs(cabs[i + 1] - cabs[i])
      const a = sign * (cabs[i] - cabOf(tt.stops[i]))
      const b = sign * (cabs[i + 1] - cabOf(tt.stops[i + 1]))
      if (Math.abs(a) < 1e-6 && Math.abs(b) < 1e-6) return leg
      if (held && was > 0 && easeWindow(a) + easeWindow(b) <= was * 0.9) return eased(leg, was, a, b)
      return was > 0 ? stretched(leg, now / was) : easedLegProfile(now, leg.durationS)
    })
    return { ...tt, stops, legs }
  })
}

/** How far from a moved end a leg eases to it: twice the move, so it never runs backwards. */
const easeWindow = (move: number) => (Math.abs(move) < 1e-6 ? 0 : Math.max(2 * Math.abs(move), EASE_MIN_M))
const EASE_MIN_M = 300

/** A leg of `length` whose start moved `a` and end `b` along its travel, as it ran but near the ends. */
export function eased(leg: LegProfile, length: number, a: number, b: number): LegProfile {
  const wa = easeWindow(a), wb = easeWindow(b)
  const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
  const at = (d: number) => d + a * (wa ? 1 - smooth(d / wa) : 0) + b * (wb ? smooth(1 - (length - d) / wb) : 0) - a
  return {
    ...leg,
    spec: { k: 'ease', base: leg.spec, a: [length, a, b] },
    at: (t) => {
      const p = leg.at(t)
      const h = 0.5
      const slope = (at(Math.min(length, p.distanceM + h)) - at(Math.max(0, p.distanceM - h))) / (Math.min(length, p.distanceM + h) - Math.max(0, p.distanceM - h) || 1)
      return { distanceM: at(p.distanceM), speedMps: p.speedMps * slope }
    },
  }
}

/** A leg's motion over `factor` times its distance, in the same time. */
export function stretched(leg: LegProfile, factor: number): LegProfile {
  return {
    ...leg,
    spec: { k: 'stretch', base: leg.spec, a: [factor] },
    at: (t) => {
      const p = leg.at(t)
      return { ...p, distanceM: p.distanceM * factor, speedMps: p.speedMps * factor }
    },
  }
}
