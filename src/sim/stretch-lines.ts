/**
 * Each train on the Line it really runs on, stretch by stretch (#222). The PTT
 * books a train fast or slow for its whole run, but between Churchgate and
 * Borivali the fast Lines have platforms only at some Stations
 * (`FAST_PLATFORMS`): a train booked fast that calls anywhere else (the
 * semi-fast and AC trains from Borivali calling at Kandivali, Malad, Goregaon
 * and Jogeshwari) runs that stretch on the slow Line of its direction, crossing
 * over at the Station with fast platforms before it and back at the one after,
 * as WR works them (or at the first Station after it where the rails join them:
 * an Up train stays slow through Andheri to Bandra). North of Borivali every
 * Station has platforms on both.
 *
 * A stretch is a LineSwitch (src/sim/line-switch.ts), drawn along the baked
 * crossovers (TrackLayout.transfers). Where the stretch reaches the run's own
 * first or last stop, or the rails have no way across there, the whole run is
 * booked on the slow Line instead, which calls everywhere.
 */
import type { NetworkData } from '../data/network-types'
import type { LineSwitch, Transfer } from './line-switch'
import type { Timetable } from './simulate'
import { LINE_FAST_DOWN, LINE_FAST_UP, LINE_SLOW_DOWN, LINE_SLOW_UP } from './types'

/** The Stations whose fast Lines have platforms, south of Borivali (by name); north of it, all of them. */
export const FAST_PLATFORMS = ['Churchgate', 'Marine Lines', 'Charni Road', 'Grant Road', 'Mumbai Central', 'Dadar', 'Bandra', 'Andheri', 'Borivali']

const SLOW_OF: Record<number, number> = { [LINE_FAST_DOWN]: LINE_SLOW_DOWN, [LINE_FAST_UP]: LINE_SLOW_UP }

export interface StretchPlan {
  timetables: Timetable[]
  /** Runs given a stretch on the slow Line, and runs booked slow throughout instead. */
  stretched: string[]
  rebooked: string[]
}

export function bookStretches(network: NetworkData, timetables: Timetable[], transfers: readonly Transfer[]): StretchPlan {
  const borivali = network.stations.find((s) => s.name === 'Borivali')
  const north = borivali ? borivali.chainageM : Infinity
  const fastIds = new Set(network.stations.filter((s) => FAST_PLATFORMS.includes(s.name) || s.chainageM > north).map((s) => s.id))
  const transferAt = new Map<string, number>()
  transfers.forEach((x, i) => transferAt.set(`${x.station}:${x.side}:${x.from}:${x.to}`, i))
  const stretched: string[] = []
  const rebooked: string[] = []

  const out = timetables.map((tt) => {
    const fast = tt.def.lineId
    const slow = SLOW_OF[fast]
    if (slow === undefined || tt.def.serviceType === 'express') return tt
    const stops = tt.stops
    const sign = tt.def.direction === 'down' ? 1 : -1
    const runs: [number, number][] = []
    for (let i = 0; i < stops.length; i++) {
      if (fastIds.has(stops[i].id)) continue
      let j = i
      while (j + 1 < stops.length && !fastIds.has(stops[j + 1].id)) j++
      runs.push([i, j])
      i = j
    }
    if (!runs.length) return tt
    const switches: LineSwitch[] = []
    for (const [i, j] of runs) {
      if (i === 0 || j === stops.length - 1) return rebook()
      const s0 = stops[i - 1]
      const o = transferAt.get(`${s0.id}:leave:${fast}:${slow}`)
      // Back onto the fast Line at the first Station after with a way across (Andheri has
      // none from the Up slow: such a train stays slow on to Bandra), never past the
      // next slow-only stretch nor the run's end.
      let b: number | undefined
      for (let m = j + 1; m < stops.length && b === undefined && fastIds.has(stops[m].id); m++)
        b = transferAt.get(`${stops[m].id}:arrive:${slow}:${fast}`) ?? (m + 1 < stops.length ? transferAt.get(`${stops[m].id}:leave:${slow}:${fast}`) : undefined)
      if (o === undefined || b === undefined) return rebook()
      const x = transfers[o], y = transfers[b]
      // Across before the first slow-only stop, back only after the last.
      const outEnd = sign > 0 ? x.endM : x.startM
      const backStart = sign > 0 ? y.startM : y.endM
      if (sign * (stops[i].chainageM - outEnd) <= 0 || sign * (backStart - stops[j].chainageM) <= 0) return rebook()
      switches.push({ fromM: Math.min(x.startM, y.startM), toM: Math.max(x.endM, y.endM), lineId: slow, out: o, back: b })
    }
    stretched.push(tt.def.id)
    return { ...tt, switches: [...(tt.switches ?? []), ...switches] }

    function rebook(): Timetable {
      rebooked.push(tt.def.id)
      return { ...tt, def: { ...tt.def, lineId: slow } }
    }
  })
  return { timetables: out, stretched, rebooked }
}
