import { describe, expect, it } from 'vitest'
import { network, timetablesFor, trackLayout } from '../app-data'
import { trainStates } from './simulate'
import { planTermini, type TerminusRoads } from './terminal-roads'
import type { TurnbackRun } from './turnback'
import type { ServiceType } from './types'

/** Monday 28 December 2026: a weekday's trains. */
const timetables = timetablesFor(20815)

const H = 3600
/** A run into or out of the made-up terminus 'end', on Line 1 in and Line 0 out. */
const run = (id: string, way: 'in' | 'out', t: number, serviceType: ServiceType = 'slow'): TurnbackRun =>
  way === 'in'
    ? { id, serviceType, direction: 'up', lineId: 1, cars: 12, first: { stationId: 'far', t: t - H }, last: { stationId: 'end', t } }
    : { id, serviceType, direction: 'down', lineId: 0, cars: 12, first: { stationId: 'end', t }, last: { stationId: 'far', t: t + H } }
const both = { ins: new Set(['1:12']), outs: new Set(['0:12']), fouls: new Map<number, number[]>(), reach: new Map<number, number>() }
const terminus = (over: Partial<TerminusRoads> = {}): TerminusRoads => ({
  stationId: 'end',
  arriveDirection: 'up',
  arriveLines: [1],
  leaveLines: [0],
  roads: ['1', '2'],
  spare: 0,
  ownLine: false,
  crossings: new Set<string>(),
  ways: [
    { road: '1', ...both },
    { road: '2', ...both },
  ],
  ...over,
})
const any = () => true

describe('the roads at a terminus', () => {
  it('turns a Rake round only onto a road free for its whole stay; with every road taken, it goes to the car shed', () => {
    const plan = planTermini(
      [run('a', 'in', 8 * H), run('b', 'in', 8 * H + 60), run('c', 'in', 8 * H + 120), run('a2', 'out', 8 * H + 900), run('b2', 'out', 8 * H + 960), run('c2', 'out', 8 * H + 1020)],
      any,
      [terminus()],
    )
    expect([...plan.next]).toEqual([
      ['a', 'a2'],
      ['b', 'b2'],
    ])
    expect([plan.toRoad.get('a'), plan.toRoad.get('b')]).toEqual(['1', '2'])
    expect([plan.fromRoad.get('a2'), plan.fromRoad.get('b2')]).toEqual(['1', '2']) // it leaves from where it stood
  })

  it('keeps its spare roads free of turning Rakes, for the trains that only call', () => {
    const plan = planTermini([run('a', 'in', 8 * H), run('b', 'in', 8 * H + 60), run('a2', 'out', 8 * H + 900), run('b2', 'out', 8 * H + 960)], any, [terminus({ spare: 1 })])
    expect([...plan.next]).toEqual([['a', 'a2']])
    expect(plan.toRoad.get('b')).toBe('2') // b only calls: in, and off to the car shed
    expect(plan.fromRoad.get('b2')).toBe('2') // and b2's Rake comes out from there onto the free road
  })

  it('uses a road only the ways its rails go: in from the Line, and out onto the next run’s', () => {
    const t = terminus({ ways: [{ road: '1', ins: new Set(['1:12']), outs: new Set(), fouls: new Map(), reach: new Map() }, { road: '2', ...both }] })
    const plan = planTermini([run('a', 'in', 8 * H), run('a2', 'out', 8 * H + 900)], any, [t])
    expect(plan.toRoad.get('a')).toBe('2')
  })

  it('turns a Rake off the roads, on its own Line’s platform and one at a time, only where the terminus allows it', () => {
    const runs = [run('a', 'in', 8 * H), run('b', 'in', 8 * H + 60), run('c', 'in', 8 * H + 120), run('a2', 'out', 8 * H + 900), run('b2', 'out', 8 * H + 960), run('c2', 'out', 8 * H + 1020)]
    const one = terminus({ roads: ['1'], ways: [{ road: '1', ...both }] })
    expect(planTermini(runs, any, [one]).next.size).toBe(1)
    const plan = planTermini(runs, any, [{ ...one, ownLine: true }])
    expect(plan.next.size).toBe(2)
    expect(plan.toRoad.get('b')).toBeUndefined() // b turns on its own Line
  })

  it('turns a Rake round on a road reached through another only while that one is clear as it runs in and leaves (#261)', () => {
    // Virar's 2 is reached through 1: an AC Rake turns round on 2, 8:00 to 8:40.
    const through = terminus({ through: { '2': '1' }, ways: [{ road: '2', ...both, ins: new Set(['1:12']), outs: new Set(['0:12']) }, { road: '1', ...both }] })
    const ac = [run('a', 'in', 8 * H, 'ac'), run('a2', 'out', 8 * H + 2400, 'ac')]
    // One standing on 1 in between, gone before it leaves, may.
    const nested = planTermini([...ac, run('b', 'in', 8 * H + 600), run('b2', 'out', 8 * H + 1500)], any, [through])
    expect([nested.toRoad.get('a'), nested.toRoad.get('b'), nested.next.get('b')]).toEqual(['2', '1', 'b2'])
    // One still there when it leaves would shut it in: it does not turn round (it runs in, and on to the shed).
    const shut = planTermini([...ac, run('b', 'in', 8 * H + 600), run('b2', 'out', 8 * H + 2700)], any, [through])
    expect([shut.toRoad.get('a'), shut.next.get('b')]).toEqual(['2', undefined])
  })

  it('keeps a train running in off a road whose way in crosses a train leaving then, where another road is free (#247)', () => {
    // One leaves road 1 at 8:00; the next runs in 150 s later, past CLEAR_OUT_S but while the first is still in the throat.
    const runs = [run('d', 'out', 8 * H), run('a', 'in', 8 * H + 150)]
    expect(planTermini(runs, any, [terminus()]).toRoad.get('a')).toBe('1')
    const crossings = new Set(['1:in:1:12|1:out:0:12', '1:out:0:12|1:in:1:12'])
    const plan = planTermini(runs, any, [terminus({ crossings })])
    expect(plan.fromRoad.get('d')).toBe('1')
    expect(plan.toRoad.get('a')).toBe('2')
  })

  it('keeps a road for a train leaving it until it is out of the throat, where a train with no road has its own platform (#247)', () => {
    // One leaves road 1 at 8:00; the next runs in 150 s later: clear of it at Churchgate (CLEAR_OUT_S), not of the whole throat.
    const runs = [run('d', 'out', 8 * H), run('a', 'in', 8 * H + 150)]
    expect(planTermini(runs, any, [terminus()]).toRoad.get('a')).toBe('1')
    const plan = planTermini(runs, any, [terminus({ ownLine: true })])
    expect(plan.fromRoad.get('d')).toBe('1')
    expect(plan.toRoad.get('a')).toBe('2')
    // At Churchgate, one running in a minute after it would meet it head-on on the road's lead.
    expect(planTermini([run('d', 'out', 8 * H), run('a', 'in', 8 * H + 60)], any, [terminus()]).toRoad.get('a')).toBe('2')
  })

  it('turns a Rake round on a road too short for it only while the platform its tail stands across is free', () => {
    const short = terminus({ roads: ['1'], ownLine: true, ways: [{ road: '1', ...both, fouls: new Map([[12, [1]]]) }] })
    const turn = [run('a', 'in', 8 * H), run('a2', 'out', 8 * H + 900)]
    expect(planTermini(turn, any, [short]).next.get('a')).toBe('a2')
    // A train calling at Line 1's platform while the Rake would stand there.
    const calling = { id: 'x', stationId: 'end', lineId: 1, s: 8 * H + 300, e: 8 * H + 330 }
    // No turn: it runs in, calls, and goes on to the car shed.
    expect(planTermini(turn, any, [short], [calling]).next.get('a')).toBeUndefined()
  })

  it('counts Lines drawn on one rail at a Station as one platform', () => {
    const runs = [run('a', 'in', 8 * H), run('a2', 'out', 8 * H + 900)]
    const own = terminus({ roads: [], ways: [], ownLine: true })
    // Line 3 calls there meanwhile: apart, the Rake turns on Line 1; on one rail, it can't.
    const calling = { id: 'x', stationId: 'end', lineId: 3, s: 8 * H + 300, e: 8 * H + 330 }
    expect(planTermini(runs, any, [own], [calling]).next.get('a')).toBe('a2')
    const oneRail = (_: string, line: number) => (line === 3 ? 'line1' : `line${line}`)
    expect(planTermini(runs, any, [own], [calling], oneRail).next.get('a')).toBeUndefined()
  })

  it('gives its roads only to the kinds of Service they are for', () => {
    const plan = planTermini([run('fast', 'in', 8 * H, 'fast'), run('back', 'out', 8 * H + 900, 'fast')], any, [terminus({ serviceTypes: ['slow'] })])
    expect(plan.toRoad.size + plan.fromRoad.size).toBe(0)
    expect(plan.next.get('fast')).toBe('back') // turned as anywhere else, on its own Line
  })
})

describe('the real day at the termini with roads', () => {
  const byId = new Map(timetables.map((tt) => [tt.def.id, tt]))
  // Sampled every 30 s through the day: what stands where.
  const samples = (stationId: string) => {
    const c = network.stations.find((s) => s.id === stationId)!.chainageM
    const out: { t: number; road: string | null; lineId: number; turning: boolean; id: string; serviceType: string; direction: string }[][] = []
    for (let t = 4 * H; t < 25 * H; t += 30)
      out.push(
        trainStates(timetables, t)
          .filter((s) => Math.abs(s.chainageM - c) < 1 && s.dwelling && s.parkedYardId === null)
          .map((s) => {
            // A road is the one at this Station: arrived at here, or left from here.
            const tt = byId.get(s.id)!
            const road = tt.stops[tt.stops.length - 1].id === stationId && s.toRoad ? s.toRoad : tt.stops[0].id === stationId ? s.fromRoad : null
            return { t, road, lineId: s.lineId, turning: s.turning, id: s.id, serviceType: s.serviceType, direction: s.direction }
          }),
      )
    return out
  }

  it('never has two trains at once on one of Churchgate’s roads, and stands at most three Rakes there turning round', () => {
    for (const here of samples('churchgate')) {
      const roads = here.flatMap((s) => (s.road ? [s.road] : []))
      expect(new Set(roads).size, `${here[0]?.t}: ${roads}`).toBe(roads.length)
      expect(here.filter((s) => s.turning).length).toBeLessThanOrEqual(3)
    }
  }, 60_000)

  it('runs most of Borivali’s slow trains from Churchgate into the bays, platforms 1 to 3, and never two at once on one road', () => {
    const into = timetables.filter((tt) => tt.stops[tt.stops.length - 1].id === 'borivali' && tt.def.serviceType === 'slow' && tt.def.direction === 'down' && tt.def.lineId === 0)
    const bays = into.filter((tt) => ['1', '2', '3'].includes(tt.roads?.to ?? '')).length
    expect(bays / into.length).toBeGreaterThan(0.5)
    expect(into.some((tt) => tt.roads?.to === '3')).toBe(true) // the third bay turns trains too
    for (const here of samples('borivali')) {
      const roads = here.flatMap((s) => (s.road && s.serviceType === 'slow' ? [s.road] : []))
      expect(new Set(roads).size).toBe(roads.length)
    }
    // Only slow trains use them, and each road has its baked ways in and out.
    expect(timetables.some((tt) => tt.def.serviceType !== 'slow' && (tt.roads?.to && tt.stops[tt.stops.length - 1].id === 'borivali'))).toBe(false)
    expect((trackLayout.roads ?? []).filter((r) => r.station === 'borivali').map((r) => r.road)).toEqual(['1', '2', '3', '4'])
  }, 60_000)
})
