import { describe, expect, it } from 'vitest'
import { timetables } from '../app-data'
import { ROAD_ENTER_S } from './terminal-roads'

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
