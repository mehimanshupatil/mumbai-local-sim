/**
 * What the live station boards show (#171): which Lines a platform's board
 * serves, and the trains it lists, read from the same timetables the trains
 * run, as the overlay's station board is (nextArrivals). Pure: no DOM, no three.
 *
 * A platform board serves the Lines whose stop mark (stop-marks.ts: where a
 * Line's trains pull up at the real platform beside it) lies off its side of
 * the platform: across from the board's edge, outward, within a track's
 * reach, and along the platform. Which island number is which side is still
 * platform-layout's guess; the trains listed are not.
 */
import { nextArrivals } from '../sim/arrivals'
import { etaMinutes, formatSimTime, type SimTime } from '../sim/clock'
import type { Timetable } from '../sim/simulate'
import type { Direction } from '../sim/types'
import { SERVICE_TYPE_LABEL } from '../service-labels'

export type Pt = [number, number]

/** Where a board's side of the platform meets the track: its edge there, and the outward unit vector. */
export interface Beside {
  at: Pt
  out: Pt
}

/** A Line's rails run this far out from a platform's edge at most when beside it (a track's middle is ~2.5 m out; the next track over 7 m or more). */
const ACROSS_M = 5
/** Its path's nearest point lies no further along than this from the board (its points are 10 m apart). */
const ALONG_M = 8

/**
 * The Lines a board at `beside` serves, of the stop marks at its Station: those
 * whose path along their platform (StopMark.run) passes the board's side, just
 * outward of its edge. Nearest point by point, so curving platforms are fine.
 */
export function boardLines(beside: Beside, marks: { lineId: number; run: Pt[] }[]): number[] {
  const lines = new Set<number>()
  const [ox, oz] = beside.out
  for (const m of marks)
    for (const [x, z] of m.run) {
      const dx = x - beside.at[0]
      const dz = z - beside.at[1]
      const across = dx * ox + dz * oz
      const along = Math.abs(dx * oz - dz * ox)
      if (across > -0.5 && across < ACROSS_M && along < ALONG_M) {
        lines.add(m.lineId)
        break
      }
    }
  return [...lines].sort((a, b) => a - b)
}

export interface BoardTrain {
  serviceId: string
  lineId: number
  direction: Direction
  /** HH:MM it arrives. */
  time: string
  /** S, F, AC, EXP. */
  type: string
  cars: number
  /** Minutes to go, 0 when due now. */
  due: number
  /** The end station's id. */
  terminusId: string
  /** The stations it halts at after this one, in order. */
  halts: string[]
}

/** Every train still to leave `stationId` after `t`, soonest first. */
export function stationTrains(timetables: Timetable[], stationId: string, t: SimTime, count = 60): BoardTrain[] {
  const byId = new Map(timetables.map((tt) => [tt.def.id, tt]))
  return nextArrivals(timetables, stationId, t, count).map((a) => {
    const tt = byId.get(a.serviceId)!
    const i = tt.stops.findIndex((s) => s.id === stationId)
    return {
      serviceId: a.serviceId,
      lineId: tt.def.lineId,
      direction: a.direction,
      time: formatSimTime(a.arriveT),
      type: SERVICE_TYPE_LABEL[a.serviceType],
      cars: a.cars,
      due: etaMinutes(a.arriveT, t),
      terminusId: a.terminusId,
      halts: tt.stops.slice(i + 1).map((s) => s.id),
    }
  })
}

/** The next `n` of a Station's trains on these Lines. */
export function boardTrains(trains: BoardTrain[], lines: number[], n: number): BoardTrain[] {
  return trains.filter((tr) => lines.includes(tr.lineId)).slice(0, n)
}

/** An entrance's rows: the next `each` trains each way, soonest first. */
export function entranceTrains(trains: BoardTrain[], each: number): BoardTrain[] {
  const down = trains.filter((tr) => tr.direction === 'down').slice(0, each)
  const up = trains.filter((tr) => tr.direction === 'up').slice(0, each)
  return [...down, ...up].sort((a, b) => a.due - b.due || a.time.localeCompare(b.time))
}
