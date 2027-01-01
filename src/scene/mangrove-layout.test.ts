import { describe, expect, it } from 'vitest'
import { CANOPY_CELL_M, canopy, fringeTrees, innerTrees, type MangroveSite } from './mangrove-layout'

type XZ = [number, number]
// A 300 × 200 m swamp, with a 40 m pool in it.
const site: MangroveSite = {
  rings: [
    [[0, 0], [300, 0], [300, 200], [0, 200]],
    [[100, 80], [140, 80], [140, 120], [100, 120]],
  ],
}
const flat = () => 1
const noRails = () => false
const inside = (p: XZ) => p[0] > 0 && p[0] < 300 && p[1] > 0 && p[1] < 200 && !(p[0] > 100 && p[0] < 140 && p[1] > 80 && p[1] < 120)

describe('the mangroves along the creeks (#197)', () => {
  it('lines every edge, holes too, with trees just inside it', () => {
    const trees = fringeTrees(site, 7, flat, noRails)
    // Two rows along 1160 m of edge, a tree every 4.2 m or so.
    expect(trees.length).toBeGreaterThan(400)
    for (const t of trees) {
      expect(inside([t.x, t.z])).toBe(true)
      expect(t.kind).toBe(7)
    }
    // Round the pool as well as the outside.
    expect(trees.some((t) => t.x > 90 && t.x < 150 && t.z > 70 && t.z < 130)).toBe(true)
    // None deep inside: the canopy is there.
    expect(trees.some((t) => t.x > 40 && t.x < 260 && t.z > 40 && t.z < 60)).toBe(false)
  })

  it('keeps clear of the rails and the water', () => {
    expect(fringeTrees(site, 7, flat, () => true)).toHaveLength(0)
    expect(fringeTrees(site, 7, () => -Infinity, noRails)).toHaveLength(0)
    expect(innerTrees(site, 7, flat, () => true)).toHaveLength(0)
  })

  it('covers the inside with a canopy that rises from the edge and faces up', () => {
    const c = canopy(site, flat, noRails)
    const ys = (x: number, z: number) => {
      // The canopy's vertex nearest (x, z).
      let best = Infinity
      let y = NaN
      for (let i = 0; i < c.positions.length; i += 3) {
        const d = Math.hypot(c.positions[i] - x, c.positions[i + 2] - z)
        if (d < best) {
          best = d
          y = c.positions[i + 1]
        }
      }
      return y
    }
    expect(ys(200, 50)).toBeGreaterThan(1 + 2)
    expect(ys(200, 50)).toBeLessThan(1 + 6)
    // Tucked under the ground outside, and over the pool.
    expect(ys(-CANOPY_CELL_M, 100)).toBeLessThan(1)
    expect(ys(120, 100)).toBeLessThan(1)
    // Every triangle faces up.
    for (let i = 0; i < c.indices.length; i += 3) {
      const [a, b, d] = [c.indices[i], c.indices[i + 1], c.indices[i + 2]].map((k) => [c.positions[3 * k], c.positions[3 * k + 1], c.positions[3 * k + 2]])
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
      expect(u[2] * v[0] - u[0] * v[2]).toBeGreaterThan(0)
    }
    // Over the water there is none to tuck: nothing but a thin skin.
    expect(canopy(site, () => -Infinity, noRails).indices).toHaveLength(0)
  })

  it('plants the inside a box at a time, the boxes meeting without a seam', () => {
    const whole = innerTrees(site, 7, flat, noRails)
    const parts = [
      ...innerTrees(site, 7, flat, noRails, [0, 0, 150, 100]),
      ...innerTrees(site, 7, flat, noRails, [150, 0, 300, 100]),
      ...innerTrees(site, 7, flat, noRails, [0, 100, 150, 200]),
      ...innerTrees(site, 7, flat, noRails, [150, 100, 300, 200]),
    ]
    expect(parts.length).toBe(whole.length)
    expect(whole.length).toBeGreaterThan(800)
    for (const t of whole) expect(inside([t.x, t.z])).toBe(true)
  })
})
