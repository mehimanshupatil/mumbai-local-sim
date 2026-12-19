import { describe, expect, it } from 'vitest'
import { computeDaylight, type DayPhase } from './daylight'

const JAN_15 = Date.UTC(2026, 0, 15) / 86_400_000

describe('the day over Mumbai', () => {
  it('passes through every part of the day in turn, each once, from midnight to midnight', () => {
    const seen: DayPhase[] = []
    for (let h = 0; h < 24; h += 1 / 60) {
      const p = computeDaylight(h, JAN_15).phase
      if (seen[seen.length - 1] !== p) seen.push(p)
    }
    expect(seen).toEqual(['night', 'blue hour', 'sunrise', 'morning', 'day', 'evening', 'sunset', 'blue hour', 'night'])
  })

  it('turns the lights on a little before sunset and off a little after sunrise (18:20 and 07:14 in mid January)', () => {
    const on = (h: number) => computeDaylight(h, JAN_15).night > 0.03
    expect(on(7.0)).toBe(true)
    expect(on(7.75)).toBe(false)
    expect(on(17.5)).toBe(false)
    expect(on(18.5)).toBe(true)
  })

  it('lights the scene from above even in twilight, never from below the ground', () => {
    for (let h = 0; h < 24; h += 0.25) expect(computeDaylight(h, JAN_15).sunPos[1]).toBeGreaterThan(0)
  })

  it('is brightest at noon and never pitch black at night', () => {
    const noon = computeDaylight(12.75, JAN_15)
    const midnight = computeDaylight(0, JAN_15)
    expect(noon.sunIntensity).toBeGreaterThan(1.2)
    expect(midnight.sunIntensity + midnight.ambientIntensity).toBeGreaterThan(0.5)
  })
})
