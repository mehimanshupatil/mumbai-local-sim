import { describe, expect, it } from 'vitest'
import realJson from '../data/western-real-timetable.json'
import { network, timetablesFor } from '../app-data'
import { blockBoundaries } from './block-working'
import { trackForLineAt } from './lines'
import { trainStates } from './simulate'

// #223: one train to a block on a Track. A train waits at the signal until the
// train ahead has cleared the next block, and runs late from there; the peaks'
// delays roll on and the quieter hours soak them up.
const bounds = blockBoundaries(network)
const blockOf = (c: number) => {
  let lo = 0, hi = bounds.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (bounds[m] <= c) lo = m + 1
    else hi = m
  }
  return lo - 1
}
const hm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`

function sharedBlocks(epochDay: number): string[] {
  const out = new Set<string>()
  const tts = timetablesFor(epochDay).filter((t) => t.def.serviceType !== 'express')
  for (let t = 4 * 3600; t < 24 * 3600; t += 10) {
    const seen = new Map<string, string>()
    for (const s of trainStates(tts, t)) {
      if (s.parkedYardId || s.dwelling || s.turning || s.speedMps < 0.5) continue
      const key = `${trackForLineAt(network.sections, s.lineId, s.chainageM)}:${blockOf(s.chainageM)}`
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
  it('never has two running trains in one block on one Track, all weekday', () => {
    expect(sharedBlocks(20815).slice(0, 8)).toEqual([])
  })

  it('never has two running trains in one block on one Track, all Sunday', () => {
    expect(sharedBlocks(20814).slice(0, 8)).toEqual([])
  })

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
