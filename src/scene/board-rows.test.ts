import { describe, expect, it } from 'vitest'
import { timetablesFor } from '../app-data'
import { nextArrivals } from '../sim/arrivals'
import { boardLines, boardTrains, entranceTrains, stationTrains } from './board-rows'

/** Monday 28 December 2026: a weekday's trains. */
const timetables = timetablesFor(20815)

describe('the live station boards', () => {
  // A platform's edge along z at x = 0, its track to the east (+x).
  const beside = { at: [0, 0] as [number, number], out: [1, 0] as [number, number] }

  it("serve the Lines whose path runs beside the board's side of the platform", () => {
    // Each Line's path along its platform, every 10 m, from z = -100 to 100.
    const run = (x: number, bend = 0) => Array.from({ length: 21 }, (_, i) => [x + bend * ((i - 10) / 10) ** 2, (i - 10) * 10] as [number, number])
    const marks = [
      { lineId: 0, run: run(2.4, 30) }, // beside it, on a platform curving away further along
      { lineId: 2, run: run(7.5) }, // the next track over
      { lineId: 1, run: run(-8) }, // the platform's other side
      { lineId: 3, run: run(2.4).map(([x, z]) => [x, z + 900] as [number, number]) }, // another platform, far along
      { lineId: 4, run: [] }, // no real platform there
    ]
    expect(boardLines(beside, marks)).toEqual([0])
  })

  it("list a Station's next trains as the overlay's board does, soonest first, still to leave", () => {
    const t = 9 * 3600
    const trains = stationTrains(timetables, 'dadar', t)
    const overlay = nextArrivals(timetables, 'dadar', t, 8)
    expect(trains.slice(0, 8).map((tr) => tr.serviceId)).toEqual(overlay.map((a) => a.serviceId))
    expect(trains.every((tr, i) => i === 0 || tr.due >= trains[i - 1].due)).toBe(true)
    expect(trains[0].halts.length).toBeGreaterThan(0)
    expect(trains[0].halts).not.toContain('dadar')
  })

  it("show a platform only its own Lines' trains, and an entrance trains each way", () => {
    const trains = stationTrains(timetables, 'andheri', 18 * 3600)
    const slowDown = boardTrains(trains, [0], 2)
    expect(slowDown).toHaveLength(2)
    expect(slowDown.every((tr) => tr.lineId === 0)).toBe(true)
    const rows = entranceTrains(trains, 3)
    expect(rows.filter((tr) => tr.direction === 'down')).toHaveLength(3)
    expect(rows.filter((tr) => tr.direction === 'up')).toHaveLength(3)
  })
})
