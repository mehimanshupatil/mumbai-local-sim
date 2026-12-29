import { describe, expect, it } from 'vitest'
import realJson from '../data/western-real-timetable.json'
import { allTimetables, network, signalling, timetablesFor } from '../app-data'
import type { LegProfile } from './kinematics'
import type { Timetable } from './simulate'
import { platformNoseOffsetM } from './nose-offset'
import { lineAt } from './line-switch'
import { blockBoundaries, STAND_SHORT_M } from './block-working'
import { trackForLineAt } from './lines'
import { trainStates } from './simulate'

// #223, #205: one train to a block on a Track, the blocks between the signals
// the scene stands (src/sim/signal-chainages.ts). A train waits with its cab
// at the signal until the train ahead has cleared the block beyond, and runs
// late from there; the peaks' delays roll on and the quieter hours soak them up.
const bounds = blockBoundaries(network)
const signals = new Map<string, number[]>()
for (const sg of signalling.signals) (signals.get(`${sg.track}:${sg.dir}`) ?? signals.set(`${sg.track}:${sg.dir}`, []).get(`${sg.track}:${sg.dir}`)!).push(sg.chainageM)
for (const list of signals.values()) list.sort((a, b) => a - b)
const below = (xs: number[], x: number) => {
  let lo = 0, hi = xs.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (xs[m] < x) lo = m + 1
    else hi = m
  }
  return lo
}
const nose = new Map(signalling.noses.map((n) => [`${n.stationId}:${n.lineId}:${n.direction}`, n.nose]))
const stationAt = new Map(network.stations.map((s) => [s.id, s.chainageM]))
const byChainage = [...network.stations].sort((a, b) => a.chainageM - b.chainageM)
const nearestStation = (c: number) => byChainage.reduce((best, s) => (Math.abs(s.chainageM - c) < Math.abs(best.chainageM - c) ? s : best))
const hm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`

/** Trains standing out on the line whose cab is not at a signal of their Track. */
const offSignal = new Map<number, string[]>()
/** How many samples found a train held out on the line, so the check above has something to check. */
const standing = new Map<number, number>()

function sharedBlocks(epochDay: number): string[] {
  const out = new Set<string>()
  const away: string[] = []
  offSignal.set(epochDay, away)
  const tts = timetablesFor(epochDay).filter((t) => t.def.serviceType !== 'express')
  for (let t = 4 * 3600; t < 24 * 3600; t += 10) {
    const seen = new Map<string, string>()
    for (const s of trainStates(tts, t)) {
      if (s.parkedYardId || s.dwelling || s.turning) continue
      const sign = s.direction === 'down' ? 1 : -1
      // The Track as the scene draws it: two Lines on one rail are one (src/sim/rail-shares.ts).
      const track = trackForLineAt(network.sections, s.lineId, s.chainageM, network.railShares)
      // Where Fleet draws its cab (src/sim/nose-offset.ts).
      const ahead = (id: string) => {
        const n = nose.get(`${id}:${lineAt(s.bookedLineId, s.switches ?? undefined, stationAt.get(id) ?? 0)}:${s.direction}`)
        return n === undefined ? undefined : sign * n
      }
      const last = nearestStation(s.chainageM - sign * s.legDistanceM).id
      const cab = s.chainageM + sign * platformNoseOffsetM(s.chainageM, stationAt.get(s.nextStopId) ?? s.chainageM, s.legDistanceM, ahead(s.nextStopId), ahead(last))
      const list = signals.get(`${track}:${sign}`)
      if (s.speedMps < 0.5) {
        // Standing out on the line: held, with its cab at the signal.
        const fromNext = Math.abs((stationAt.get(s.nextStopId) ?? s.chainageM) - s.chainageM)
        const held = s.speedMps === 0 && s.legDistanceM > 20 && fromNext > 20
        if (list && held && !list.some((c) => Math.abs(c - sign * STAND_SHORT_M - cab) < 3)) away.push(`${hm(t)} ${s.id} at ${cab.toFixed(0)}`)
        if (held) standing.set(epochDay, (standing.get(epochDay) ?? 0) + 1)
        continue
      }
      const key = list ? `${track}:${sign}:${below(list, cab)}` : `${track}:e${below(bounds, s.chainageM)}`
      const other = seen.get(key)
      if (other) out.add(`${hm(t)} ${[other, s.id].sort().join('/')}`)
      else seen.set(key, s.id)
    }
  }
  return [...out]
}

/** How late each run reaches its last stop, in minutes, by the hour it is booked to: the PTT's own times against the day as run. */
const bookedEnd = new Map((realJson as { services: { id: string; stops: { t: number }[] }[] }).services.map((s) => [s.id, s.stops[s.stops.length - 1].t]))
function lateness(epochDay: number) {
  const all: number[] = []
  const byHour = new Map<number, number[]>()
  for (const tt of timetablesFor(epochDay)) {
    const b = bookedEnd.get(tt.def.id)
    if (b === undefined) continue
    const late = (tt.stops[tt.stops.length - 1].arriveT - b) / 60
    all.push(late)
    ;(byHour.get(Math.floor(b / 3600)) ?? byHour.set(Math.floor(b / 3600), []).get(Math.floor(b / 3600))!).push(late)
  }
  const p90 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.9)]
  return { all, p90, hour: (h: number) => p90(byHour.get(h) ?? [0]), max: Math.max(...all), median: [...all].sort((a, b) => a - b)[all.length >> 1] }
}

describe('block working', () => {
  it('never has two running trains between the same two signals on one Track, all weekday', () => {
    expect(sharedBlocks(20815).slice(0, 8)).toEqual([])
  }, 120_000)

  it('never has two running trains between the same two signals on one Track, all Sunday', () => {
    expect(sharedBlocks(20814).slice(0, 8)).toEqual([])
  }, 120_000)

  it('keeps an Up slow and an Up fast apart where the bake draws them on one rail (90566 at Mahim, 29 Dec 2026)', () => {
    expect(sharedBlocks(20816).filter((x) => x.includes('90566'))).toEqual([])
  }, 120_000)

  it('stands a train held out on the line with its cab just short of the red signal, never between signals', () => {
    for (const day of [20815, 20814]) {
      expect(standing.get(day), `${day}`).toBeGreaterThan(50)
      expect(offSignal.get(day)!.slice(0, 8), `${day}`).toEqual([])
    }
  })

  it('brakes a train to a stand at a red signal and pulls it away again, never stopping dead', () => {
    // The hardest any train speeds up or slows down, sampled every half second:
    // as run, no harder than the timetable's own eased legs (its shortest hops,
    // Churchgate to Marine Lines in a minute, reach about 2 m/s²). Stopping dead
    // at a signal, as before, was over 70.
    const worst = (legs: { id: string; leg: LegProfile }[]) => {
      let w = { a: 0, at: '', backwards: '' }
      for (const { id, leg } of legs) {
        let prev = leg.at(0)
        for (let t = 0.5; t <= leg.durationS; t += 0.5) {
          const p = leg.at(t)
          const a = Math.abs(p.speedMps - prev.speedMps) / 0.5
          if (a > w.a) w = { ...w, a, at: `${id} at ${t}s` }
          if (p.distanceM < prev.distanceM - 0.01 && !w.backwards) w.backwards = `${id} at ${t}s`
          prev = p
        }
      }
      return w
    }
    const legsOf = (tts: Timetable[]) => tts.filter((tt) => tt.def.serviceType !== 'express').flatMap((tt) => tt.legs.map((leg, j) => ({ id: `${tt.def.id} leg ${j}`, leg })))
    const asRun = worst(legsOf(timetablesFor(20815)))
    const booked = worst(legsOf(allTimetables))
    expect(asRun.backwards).toBe('')
    expect(asRun.a, asRun.at).toBeLessThanOrEqual(booked.a + 0.01)
  }, 120_000)

  it('has its trains late in the peaks and back near time in the quiet hours', () => {
    const w = lateness(20815)
    // Most trains are on time; nobody more than about half an hour late.
    expect(w.median).toBe(0)
    expect(w.max).toBeLessThan(35)
    // The morning peak's delays (9 in 10 within ~12 min, arriving 9–10 am) are
    // soaked up by early afternoon, the evening's after midnight.
    expect(w.hour(9)).toBeGreaterThan(w.hour(13))
    expect(w.hour(13)).toBeLessThan(3)
    expect(w.hour(24)).toBeLessThan(3)
    // Sunday's thinner timetable runs nearer time.
    const s = lateness(20814)
    expect(s.p90(s.all)).toBeLessThan(w.p90(w.all))
  })
})
