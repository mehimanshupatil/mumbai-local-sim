import { describe, expect, it } from 'vitest'
import { network, timetablesFor } from '../app-data'
import { lineAt } from './line-switch'
import { FAST_PLATFORMS } from './stretch-lines'
import { LINE_FAST_DOWN, LINE_FAST_UP, LINE_SLOW_UP } from './types'

// #222: between Churchgate and Borivali the fast Lines have platforms only at
// some Stations, so a train booked fast that calls elsewhere runs that stretch
// on the slow Line of its direction.
const weekday = timetablesFor(20815)
const byName = new Map(network.stations.map((s) => [s.name, s]))
const borivali = byName.get('Borivali')!.chainageM

describe('each train on the Line it really runs on', () => {
  it('halts on a fast Line only where the fast Lines have platforms', () => {
    const wrong: string[] = []
    for (const tt of weekday)
      for (const s of tt.stops) {
        const line = lineAt(tt.def.lineId, tt.switches, s.chainageM)
        const station = network.stations.find((x) => x.id === s.id)!
        if ((line === LINE_FAST_DOWN || line === LINE_FAST_UP) && station.chainageM < borivali && !FAST_PLATFORMS.includes(station.name)) wrong.push(`${tt.def.id} ${station.name}`)
      }
    expect(wrong.slice(0, 5)).toEqual([])
  })

  it('runs the AC 94020 from Borivali on the Up slow through Andheri, then on the Up fast from Bandra', () => {
    const tt = weekday.find((t) => t.def.id === '94020')!
    expect(tt.def.lineId).toBe(LINE_FAST_UP)
    for (const name of ['Kandivali', 'Malad', 'Goregaon', 'Jogeshwari']) expect(lineAt(tt.def.lineId, tt.switches, byName.get(name)!.chainageM), name).toBe(LINE_SLOW_UP)
    for (const name of ['Dadar', 'Mumbai Central']) expect(lineAt(tt.def.lineId, tt.switches, byName.get(name)!.chainageM), name).toBe(LINE_FAST_UP)
  })
})
