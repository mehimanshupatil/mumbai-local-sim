import { describe, expect, it } from 'vitest'
import { network, timetablesFor } from '../app-data'
import type { Timetable } from './simulate'
import { trainStates } from './simulate'
import { onRoadLeg } from './road-legs-for-tests'

// #205: out on the open line, two trains on one Line never run through each
// other, nor come within a few hundred metres: where the timetable has a
// later train catch an earlier one, one of them runs that stretch on the
// other Line of its direction, as WR crosses them over (src/sim/line-switch.ts).
// The Harbour trains (98xxx) are left out: they run on tracks of their own.
const CLOSE_M = 300
const STATION_M = 400
const STEP_S = 15
// A train crosses over only where the baked rails join its two Lines near
// its stops (TrackLayout.transfers), and where that is not enough the signals
// hold the one behind (src/sim/block-working.ts, #223). Without either, on the
// weekday 121 pairs too close and 56 through each other; on the Sunday 81 and
// 39; with crossing over alone, 107 and 47, 72 and 33.
const CLOSE_WEEKDAY = 0
const PASS_WEEKDAY = 0
const CLOSE_SUNDAY = 0
const PASS_SUNDAY = 0
const hm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`
const stations = network.stations.map((s) => s.chainageM)
const open = (c: number) => !stations.some((x) => Math.abs(x - c) < STATION_M)

/** The pairs of trains that come too close, and that run through each other, over a day. */
function meetings(timetables: Timetable[]) {
  const close = new Map<string, string>()
  const passes = new Map<string, string>()
  let before = new Map<string, { c: number; line: number }>()
  for (let t = 4 * 3600; t < 24 * 3600; t += STEP_S) {
    // Off its terminal road's throat (road-legs-for-tests.ts).
    const moving = trainStates(timetables, t).filter((s) => !s.parkedYardId && s.speedMps > 1 && !/^98/.test(s.id) && !onRoadLeg(s, timetables))
    const byLine = new Map<string, typeof moving>()
    for (const s of moving) {
      const key = `${s.lineId}:${s.direction}`
      ;(byLine.get(key) ?? byLine.set(key, []).get(key)!).push(s)
    }
    for (const group of byLine.values()) {
      group.sort((a, b) => a.chainageM - b.chainageM)
      for (let i = 0; i < group.length; i++)
        for (let j = i + 1; j < group.length && group[j].chainageM - group[i].chainageM < 2 * CLOSE_M; j++) {
          const a = group[i], b = group[j]
          if (!open(a.chainageM) || !open(b.chainageM)) continue
          const pair = [a.id, b.id].sort().join('/')
          if (b.chainageM - a.chainageM < CLOSE_M && !close.has(pair)) close.set(pair, `${hm(t)} Line ${a.lineId} ${pair} ${Math.round(b.chainageM - a.chainageM)} m apart`)
          const pa = before.get(a.id), pb = before.get(b.id)
          if (pa && pb && pa.line === a.lineId && pb.line === b.lineId && pa.c > pb.c && !passes.has(pair)) passes.set(pair, `${hm(t)} Line ${a.lineId} ${pair}`)
        }
    }
    before = new Map(moving.map((s) => [s.id, { c: s.chainageM, line: s.lineId }]))
  }
  return { close, passes }
}

/** Monday 28 December 2026 and Sunday 27 December 2026. */
const weekday = meetings(timetablesFor(20815))
const sunday = meetings(timetablesFor(20814))

describe('trains on one Line out on the open line', () => {
  it('cross over rather than run through each other: the all-stops 92016 from Virar and the fast 90074 behind it', () => {
    expect([weekday.close.get('90074/92016'), weekday.passes.get('90074/92016')]).toEqual([undefined, undefined])
  })

  // Those no crossover could part (two slow trains a minute apart, both calling
  // everywhere, as 90610 and 90612 at Vile Parle at 16:22) the signals keep apart.
  for (const [name, day, closeMax, passMax] of [['a weekday', weekday, CLOSE_WEEKDAY, PASS_WEEKDAY], ['a Sunday', sunday, CLOSE_SUNDAY, PASS_SUNDAY]] as const) {
    it(`come within ${CLOSE_M} m on ${name}: at most ${closeMax} pairs`, () => {
      expect(day.close.size, [...day.close.values()].join('\n')).toBeLessThanOrEqual(closeMax)
    })
    it(`run through each other on ${name}: at most ${passMax} pairs`, () => {
      expect(day.passes.size, [...day.passes.values()].join('\n')).toBeLessThanOrEqual(passMax)
    })
  }
})
