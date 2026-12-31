import { describe, expect, it } from 'vitest'
import { hinterlandCover, hinterlandHeight, PLATEAU_Y, SCARP_CREST_M, SCARP_FROM_M } from './hinterland'

const EDGE = 16_000
/** Heights along a line north–south at `east` metres past the plate's edge, every 500 m over 120 km. */
const along = (east: number) => Array.from({ length: 240 }, (_, i) => hinterlandHeight(EDGE + east, -60_000 + i * 500, EDGE))
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length

describe('the land beyond the map (#269)', () => {
  it('is a low coastal plain by the plate, rising to the Sahyadri crest and the plateau beyond', () => {
    expect(mean(along(2_000))).toBeLessThan(120)
    expect(Math.max(...along(SCARP_CREST_M))).toBeGreaterThan(900)
    expect(mean(along(SCARP_CREST_M))).toBeGreaterThan(PLATEAU_Y)
    expect(Math.abs(mean(along(110_000)) - PLATEAU_Y)).toBeLessThan(150)
  })

  it('rises steeply at the escarpment, as the ghats do, not as a gentle tilt', () => {
    const foot = mean(along(SCARP_FROM_M - 4_000))
    const top = mean(along(SCARP_CREST_M + 4_000))
    expect(top - foot).toBeGreaterThan(400)
  })

  it('has no cliffs a skirt ring could tear: under 120 m between points 250 m apart', () => {
    let worst = 0
    for (let east = -10_000; east < 140_000; east += 250)
      for (let z = -40_000; z <= 40_000; z += 10_000)
        worst = Math.max(worst, Math.abs(hinterlandHeight(EDGE + east + 250, z, EDGE) - hinterlandHeight(EDGE + east, z, EDGE)))
    expect(worst).toBeLessThan(120)
  })

  it('is never below the sea and the same every load', () => {
    for (let i = 0; i < 500; i++) {
      const x = EDGE - 30_000 + i * 397
      const z = -90_000 + i * 811
      expect(hinterlandHeight(x, z, EDGE)).toBeGreaterThanOrEqual(0)
      expect(hinterlandHeight(x, z, EDGE)).toBe(hinterlandHeight(x, z, EDGE))
    }
  })

  it('wears forest on the high ground and dry grass on the plateau', () => {
    const plateau = hinterlandCover(EDGE + 120_000, 0, EDGE)
    const plain = hinterlandCover(EDGE + 2_000, 0, EDGE)
    expect(plateau.dry).toBe(1)
    expect(plain.dry).toBe(0)
    expect(plain.forest).toBeLessThan(0.3)
  })
})
