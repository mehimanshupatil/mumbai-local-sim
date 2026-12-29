import { describe, expect, it } from 'vitest'
import { flightSeconds, planFlight, type CameraPose } from './station-flight'
import type { TrainTrack } from './track-geometry'

// A made-up line: 20 km due north, then 20 km east.
const points: [number, number][] = [
  [0, 0],
  [0, -20000],
  [20000, -20000],
]
const track: TrainTrack = { points, lengths: [0, 20000, 40000], scale: 1 }
const at = (x: number, z: number): CameraPose => ({ position: [x, 220, z + 320], target: [x, 0, z] })

describe('the flight between Stations', () => {
  it('starts and ends exactly at the two views', () => {
    const f = planFlight(track, at(0, 0), at(20000, -20000))
    expect(f.at(0)).toEqual(at(0, 0))
    const end = f.at(1)
    end.position.concat(end.target).forEach((v, i) => expect(v).toBeCloseTo(at(20000, -20000).position.concat(at(20000, -20000).target)[i], 6))
  })

  it('looks along the line on the way, not across country', () => {
    // Halfway along 40 km of line is its corner, 28 km from the straight path between.
    const mid = planFlight(track, at(0, 0), at(20000, -20000)).at(0.5).target
    expect(mid[0]).toBeCloseTo(0, 0)
    expect(mid[2]).toBeCloseTo(-20000, 0)
  })

  it('climbs out and comes back down, highest halfway', () => {
    const f = planFlight(track, at(0, 0), at(0, -10000))
    const h = [0, 0.25, 0.5, 0.75, 1].map((u) => f.at(u).position[1])
    expect(h[2]).toBeGreaterThan(220 + 0.45 * 10000 * 0.6)
    expect(h[1]).toBeGreaterThan(h[0])
    expect(h[2]).toBeGreaterThan(h[1])
    expect(h[3]).toBeLessThan(h[2])
    expect(h[4]).toBeCloseTo(220, 6)
  })

  it('takes longer the further it goes, a few seconds at most', () => {
    expect(flightSeconds(2000)).toBeLessThan(flightSeconds(20000))
    expect(flightSeconds(120000)).toBeLessThanOrEqual(5.5)
  })
})
