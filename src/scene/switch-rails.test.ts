/**
 * A train crossing over to the other Line of its direction (#205,
 * src/sim/line-switch.ts) is drawn along real rails all the way across: at
 * every 5 m of each switch, where it is drawn lies on a baked rail
 * (`pnpm bake:rails`), and it moves sideways no more than a train through a
 * turnout can.
 */
import { describe, expect, it } from 'vitest'
import { railCrossingsAt } from '../../scripts/bake-tracks'
import { timetablesFor, trackLayout as layout } from '../app-data'
import { pathLateral, switchPieces, trackLateralAtChainage } from './rake-geometry'

const ON_RAIL_M = 2
const MAX_STEP_M = 1.6
const STEP_M = 5
/** Monday 28 December 2026: a weekday's trains. */
const day = timetablesFor(20815)
const rails = railCrossingsAt(80, 'baked')

type Switch = { fromM: number; toM: number; lineId: number; out: number; back: number }
/**
 * Every switch the baked transfers make: out along each 'leave', back along
 * the next 'arrive' onto its Line in travel. The planner uses only these, and
 * on the real timetable few or none, so the drawing is checked on them all.
 */
function everySwitch(): { id: string; booked: number; switches: Switch[] }[] {
  const all = layout.transfers ?? []
  return all.flatMap((o, out) => {
    if (o.side !== 'leave') return []
    const sign = o.from % 2 === 0 ? 1 : -1
    const outEnd = sign > 0 ? o.endM : o.startM
    const back = all
      .map((k, i) => ({ k, i }))
      .filter(({ k }) => k.side === 'arrive' && k.from === o.to && k.to === o.from && sign * ((sign > 0 ? k.startM : k.endM) - outEnd) > 0)
      .sort((a, b) => sign * (a.k.startM - b.k.startM))[0]
    if (!back) return []
    const k = back.k
    return [{ id: `${o.station}->${k.station}`, booked: o.from, switches: [{ fromM: Math.min(o.startM, k.startM), toM: Math.max(o.endM, k.endM), lineId: o.to, out, back: back.i }] }]
  })
}

describe('a train crossing over to the other Line', () => {
  const off: string[] = []
  const jumps: string[] = []
  let sampled = 0
  const planned = day.filter((tt) => tt.switches).map((tt) => ({ id: tt.def.id, booked: tt.def.lineId, switches: tt.switches as Switch[] }))
  const trains = [...planned, ...everySwitch()]
  for (const tt of trains) {
    const booked = tt.booked
    const pieces = switchPieces(layout, tt.id, booked, tt.switches)
    for (const sw of tt.switches) {
      let prev: number | null = null
      for (let c = Math.floor((sw.fromM - 1500) / STEP_M) * STEP_M; c <= sw.toM + 1500; c += STEP_M) {
        const d = pathLateral(layout, booked, pieces, c)
        if (prev !== null && Math.abs(d - prev) > MAX_STEP_M && jumps.length < 50) jumps.push(`${tt.id} at ${c}: ${(d - prev).toFixed(1)} m`)
        prev = d
        // On its own Line or the other's path it is on rails (track-layout.test); between them, look.
        if (Math.abs(d - trackLateralAtChainage(layout, booked, c)) < 0.5 || Math.abs(d - trackLateralAtChainage(layout, sw.lineId, c)) < 0.5) continue
        sampled++
        const near = Math.min(...rails(c).map((o) => Math.abs(o - d)))
        if (near > ON_RAIL_M) off.push(`${tt.id} L${booked}->${sw.lineId} at ${c}: ${near.toFixed(1)} m off`)
      }
    }
  }

  it('has switches to look at: every pair of crossovers out and back the rails give', () => {
    expect(trains.length).toBeGreaterThan(5)
    expect(sampled).toBeGreaterThan(100)
  })
  it('stays on a baked rail all the way across', () => {
    expect(off.length, `${off.length} of ${sampled} samples off the rails:\n${off.slice(0, 20).join('\n')}`).toBe(0)
  })
  it('moves across only as a train through a turnout can', () => {
    expect(jumps).toEqual([])
  })
})
