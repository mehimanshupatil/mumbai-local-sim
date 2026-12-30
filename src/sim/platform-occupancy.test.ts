import { describe, expect, it } from 'vitest'
import { timetablesFor } from '../app-data'
import { ROAD_CLEAR_S, ROAD_ENTER_S, ROAD_READY_S } from './terminal-roads'

/** Monday 28 December 2026: a weekday's trains. */
const timetables = timetablesFor(20815)

// #205: a Rake turning round on its own Line's platform holds that platform
// until its next run takes it over; no other train may run in or stand there
// meanwhile (the scene draws every train on a Line's platform at one spot).
// The terminal roads (Churchgate, Borivali's bays) hold a Rake each, apart.
describe("a Line's platform where a Rake turns round", () => {
  const hm = (s: number) => `${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`
  const turning = timetables.flatMap((tt) => {
    const last = tt.stops[tt.stops.length - 1]
    const next = tt.chain?.nextArriveT
    if (next == null || tt.roads?.to) return []
    return [{ id: tt.def.id, rake: tt.chain!.rakeId, station: last.id, line: tt.def.lineId, from: last.arriveT - ROAD_ENTER_S, to: next }]
  })
  const clashes = turning.flatMap((turn) =>
    timetables.flatMap((tt) => {
      if (tt.def.id === turn.id || tt.chain?.rakeId === turn.rake || tt.def.lineId !== turn.line) return []
      return tt.stops.flatMap((stop, i) => {
        if (stop.id !== turn.station) return []
        const onRoad = (i === 0 && tt.roads?.from) || (i === tt.stops.length - 1 && tt.roads?.to)
        const s = stop.arriveT - ROAD_ENTER_S
        return !onRoad && s < turn.to && stop.departT > turn.from ? [`${hm(s)} ${tt.def.id} into ${turn.id} turning at ${turn.station} on Line ${turn.line}`] : []
      })
    }),
  )

  it('holds no other train while it stands there, at Virar', () => {
    expect(clashes.filter((c) => c.includes(' at virar ')).slice(0, 8)).toEqual([])
  })

  it('holds no other train while it stands there, anywhere', () => {
    expect(clashes.slice(0, 8)).toEqual([])
  })
})

// Virar's roads (#205): the trains from Churchgate that end there stand on
// the tracks off the main lines, a train to a road at a time, so most of
// them turn round there rather than going to the shed.
describe("Virar's roads", () => {
  const atVirar = (i: 0 | -1) => timetables.filter((tt) => tt.stops.at(i)!.id === 'virar')
  const ending = atVirar(-1)
  const hm = (s: number) => `${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`

  // Not most, since a Rake turns round only where it stands across no train
  // calling there (road-clearance.ts): 3 stands its Rake beside the Down slow,
  // which the Down fast shares, closer than two coaches pass, and trains to
  // Dahanu call there every few minutes; and 2 only while 1 is clear as it runs
  // in and leaves. About half on a weekday; the rest go to the shed.
  it('turn round a good share of the Rakes ending there', () => {
    expect(ending.filter((tt) => tt.chain?.nextArriveT != null).length).toBeGreaterThan(ending.length / 4)
  })

  it('hold one train at a time, from running in until it leaves', () => {
    const holds = [
      ...ending.flatMap((tt) => {
        const last = tt.stops.at(-1)!
        return tt.roads?.to ? [{ id: tt.def.id, road: tt.roads.to, s: last.arriveT - ROAD_ENTER_S, e: tt.chain?.nextArriveT ?? last.arriveT + ROAD_CLEAR_S }] : []
      }),
      // A run out from the shed; a turned Rake's next run is held by its arrival above.
      ...atVirar(0).flatMap((tt) =>
        tt.roads?.from && tt.chain?.fromLineId == null ? [{ id: tt.def.id, road: tt.roads.from, s: tt.stops[0].departT - ROAD_READY_S, e: tt.stops[0].departT }] : [],
      ),
    ]
    const clashes = holds.flatMap((a, i) =>
      holds.slice(i + 1).filter((b) => a.road === b.road && a.s < b.e && b.s < a.e).map((b) => `${hm(a.s)} ${a.id} and ${b.id} on road ${a.road}`),
    )
    expect(holds.length).toBeGreaterThan(100)
    expect(clashes.slice(0, 8)).toEqual([])
  })
})
