import { describe, expect, it } from 'vitest'
import westernJson from '../data/western.json'
import realTimetableJson from '../data/western-real-timetable.json'
import type { NetworkData } from '../data/network-types'
import { buildRealTimetable, linkTimetables, trainStates } from './simulate'
import { linkTurnbacks, MAX_TURN_S, MIN_TURN_S, type RealService, type TurnbackRun } from './turnback'
import type { ServiceType } from './types'

const network = westernJson as NetworkData
const H = 3600

/** A run from `from` to `to`, leaving at t0 and arriving at t1. */
const run = (
  id: string,
  from: string,
  to: string,
  t0: number,
  t1: number,
  serviceType: ServiceType = 'slow',
  cars: number | null = 12,
  lineId = from === 'churchgate' ? 0 : 1,
): TurnbackRun => ({
  id,
  serviceType,
  direction: from === 'churchgate' ? 'down' : 'up',
  lineId,
  cars,
  first: { stationId: from, t: t0 },
  last: { stationId: to, t: t1 },
})

describe('a terminating Rake turns round onto its next run', () => {
  it('takes the earliest run back it has time to change ends for', () => {
    const links = linkTurnbacks([
      run('in', 'churchgate', 'borivali', 8 * H, 9 * H),
      run('too-soon', 'borivali', 'churchgate', 9 * H + MIN_TURN_S - 60, 10 * H),
      run('back', 'borivali', 'churchgate', 9 * H + 600, 10 * H),
      run('later', 'borivali', 'churchgate', 9 * H + 900, 10 * H),
    ])
    expect(links.get('in')).toBe('back')
  })

  it('needs the same Rake: AC with AC, 12 coaches with 12, and the other way', () => {
    // Each in on a Line of its own, so all three can stand at once.
    const links = linkTurnbacks([
      run('ac-in', 'churchgate', 'borivali', 8 * H, 9 * H, 'ac', 12, 0),
      run('slow-in', 'churchgate', 'borivali', 8 * H, 9 * H + 1, 'slow', 12, 2),
      run('fifteen-in', 'churchgate', 'borivali', 8 * H, 9 * H + 2, 'slow', 15, 4),
      run('slow-back', 'borivali', 'churchgate', 9 * H + 600, 10 * H),
      run('fast-back-15', 'borivali', 'churchgate', 9 * H + 650, 10 * H, 'fast', 15),
      run('ac-back', 'borivali', 'churchgate', 9 * H + 700, 10 * H, 'ac'),
      run('onward', 'churchgate', 'virar', 9 * H + 300, 10 * H),
    ])
    expect(links.get('ac-in')).toBe('ac-back')
    expect(links.get('slow-in')).toBe('slow-back')
    expect(links.get('fifteen-in')).toBe('fast-back-15') // a slow Rake can run fast
  })

  it('goes to the car shed when nothing leaves within the wait, and never claims a run twice', () => {
    const links = linkTurnbacks([
      run('a', 'churchgate', 'borivali', 8 * H, 9 * H),
      run('b', 'churchgate', 'borivali', 8 * H, 9 * H + 60),
      run('one-back', 'borivali', 'churchgate', 9 * H + 600, 10 * H),
      run('too-late', 'borivali', 'churchgate', 9 * H + 60 + MAX_TURN_S + 60, 11 * H),
    ])
    expect(links.get('a')).toBe('one-back')
    expect(links.has('b')).toBe(false)
  })

  it('stands one Rake at a time on a Line’s platform, and the next goes to the car shed', () => {
    const links = linkTurnbacks([
      run('first-in', 'churchgate', 'borivali', 8 * H, 9 * H),
      run('second-in', 'churchgate', 'borivali', 8 * H + 120, 9 * H + 120),
      run('back', 'borivali', 'churchgate', 9 * H + 600, 10 * H),
      run('back-later', 'borivali', 'churchgate', 9 * H + 900, 10 * H),
    ])
    expect(links.get('first-in')).toBe('back')
    expect(links.has('second-in')).toBe(false) // first-in still stands there until 'back' leaves
  })

  it('turns round half the real day, chiefly at the termini, as the platforms have room', () => {
    const services = (realTimetableJson as { services: RealService[] }).services
    const links = linkTurnbacks(services.map((s) => ({ ...s, first: s.stops[0], last: s.stops[s.stops.length - 1] })))
    expect(links.size / services.length).toBeGreaterThan(0.45)
    const ends = new Map(services.map((s) => [s.id, s.stops[s.stops.length - 1].stationId]))
    const at = (st: string) => [...links.keys()].filter((id) => ends.get(id) === st).length
    for (const st of ['churchgate', 'borivali', 'virar']) expect(at(st)).toBeGreaterThan(100)
  })

  it('stands at the platform between its runs, the one Rake, and never visits the yard', () => {
    const stops = (from: string, to: string, t0: number, t1: number) => [
      { stationId: from, t: t0 },
      { stationId: to, t: t1 },
    ]
    const tts = linkTimetables(
      [
        buildRealTimetable(network, { id: 'in', serviceType: 'slow', direction: 'up', lineId: 1 }, stops('dadar', 'churchgate', 8 * H, 8 * H + 900)),
        buildRealTimetable(network, { id: 'back', serviceType: 'slow', direction: 'down', lineId: 0 }, stops('churchgate', 'dadar', 8 * H + 1800, 8 * H + 2700)),
      ],
      new Map([['in', 'back']]),
    )
    for (let t = 8 * H; t < 8 * H + 2700; t += 10) {
      const s = trainStates(tts, t)
      expect(s, `at ${t}`).toHaveLength(1)
      expect(s[0].rakeId).toBe('in')
      expect(s[0].parkedYardId).toBeNull()
    }
    const waiting = trainStates(tts, 8 * H + 1200)[0]
    expect(waiting).toMatchObject({ id: 'in', turning: true, dwelling: true, nextStopId: 'churchgate' })
    // The next run leaves from the Line its Rake came in on, and is not seen before its time.
    expect(trainStates(tts, 8 * H + 1800 - 10)[0]).toMatchObject({ id: 'back', turnedFrom: { stationId: 'churchgate', lineId: 1 }, nextStopId: 'churchgate' })
  })
})
