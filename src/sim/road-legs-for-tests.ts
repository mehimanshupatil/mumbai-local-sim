// For the tests that check trains on the open line (block-working.test.ts, line-separation.test.ts).
import { cabOf, type Timetable } from './simulate'
import type { TrainState } from './types'

/**
 * Near an end at a terminus with roads (Churchgate, Borivali, Virar), or where
 * its Rake turned round: its road and turn are planned afresh on the times as
 * run (relinkTermini), after block working held it at the ones first planned
 * (a road it may no longer have), so the cab there can be up to a road's
 * length from where it was held, and the leg eases to it over twice that
 * (src/sim/stop-cabs.ts, #256). The throat is pinned by road-clearance.test.ts
 * and the planner's own tests.
 */
const REPLANNED_M = 2200
const replanned = new WeakMap<Timetable[], Map<string, number[]>>()
export function onRoadLeg(s: TrainState, tts: Timetable[]): boolean {
  let ends = replanned.get(tts)
  if (!ends) {
    ends = new Map()
    const termini = new Set(tts.flatMap((tt) => [tt.roads?.from ? tt.stops[0].id : '', tt.roads?.to ? tt.stops[tt.stops.length - 1].id : '']))
    for (const tt of tts) {
      const at: number[] = []
      const first = tt.stops[0], last = tt.stops[tt.stops.length - 1]
      if (termini.has(first.id) || tt.chain?.fromLineId != null) at.push(cabOf(first))
      if (termini.has(last.id)) at.push(cabOf(last))
      if (at.length) ends.set(tt.def.id, at)
    }
    replanned.set(tts, ends)
  }
  return (ends.get(s.id) ?? []).some((c) => Math.abs(c - s.chainageM) < REPLANNED_M)
}
