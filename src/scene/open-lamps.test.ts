import { describe, expect, it } from 'vitest'
import { openLamps } from './tube-light'
import type { Pt } from './platform-layout'

// A platform 10 m wide and 200 m long, north–south, its roof's tubes over the middle 80 m.
const ring: Pt[] = [
  [-5, -100],
  [5, -100],
  [5, 100],
  [-5, 100],
]
const tubes = new Float32Array(Array.from({ length: 17 }, (_, i) => [0, 7, -40 + i * 5]).flat())

describe('openLamps', () => {
  const lamps = openLamps([ring], tubes)
  const zs = Array.from({ length: lamps.length / 3 }, (_, i) => lamps[i * 3 + 2]).sort((a, b) => a - b)

  it('lights only the open stretches, none under the roof', () => {
    expect(zs.length).toBeGreaterThan(6)
    for (const z of zs) expect(Math.abs(z)).toBeGreaterThan(40)
  })

  it('reaches both ends, about a lamp post apart', () => {
    expect(zs[0]).toBeLessThan(-85)
    expect(zs[zs.length - 1]).toBeGreaterThan(85)
    for (let i = 1; i < zs.length; i++) if (Math.sign(zs[i]) === Math.sign(zs[i - 1])) expect(zs[i] - zs[i - 1]).toBeCloseTo(12, 0)
  })

  it('stands down the middle of the platform, at the tubes’ height', () => {
    for (let i = 0; i < lamps.length; i += 3) {
      expect(Math.abs(lamps[i])).toBeLessThan(0.5)
      expect(lamps[i + 1]).toBe(7)
    }
  })
})
