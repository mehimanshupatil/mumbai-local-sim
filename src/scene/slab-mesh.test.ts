import { describe, expect, it } from 'vitest'
import { densify, refine, type XZ } from './slab-mesh'

const len = (p: XZ[], a: number, b: number) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1])
const area = (p: XZ[], [a, b, c]: number[]) => ((p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0])) / 2

describe("a platform slab's top", () => {
  // A 300 m by 10 m platform, as OSM draws it: four corners.
  const outline: XZ[] = [[0, 0], [300, 0], [300, 10], [0, 10]]

  it('keeps a point on its outline at least every 4 m', () => {
    const ring = densify(outline, 4)
    for (let i = 0; i < ring.length; i++) expect(len(ring, i, (i + 1) % ring.length)).toBeLessThanOrEqual(4 + 1e-9)
    expect(ring.slice(0, 1)).toEqual([[0, 0]])
  })

  it('is split until no triangle has an edge over 6 m, covering the same area, wound the same way, with no cracks', () => {
    const points: XZ[] = [[0, 0], [300, 0], [300, 10], [0, 10]]
    const tris = refine(points, [[0, 1, 2], [0, 2, 3]], 6)
    for (const t of tris) for (let k = 0; k < 3; k++) expect(len(points, t[k], t[(k + 1) % 3])).toBeLessThanOrEqual(6)
    expect(tris.every((t) => area(points, t) > 0)).toBe(true)
    expect(tris.reduce((s, t) => s + area(points, t), 0)).toBeCloseTo(3000, 6)
    // Joined: every inner edge is shared by exactly two triangles, one each way.
    const edges = new Map<string, number>()
    for (const t of tris) for (let k = 0; k < 3; k++) edges.set(`${t[k]},${t[(k + 1) % 3]}`, 1)
    for (const key of edges.keys()) {
      const [a, b] = key.split(',').map(Number)
      const onRim = (p: XZ) => p[0] === 0 || p[0] === 300 || p[1] === 0 || p[1] === 10
      if (!(onRim(points[a]) && onRim(points[b]) && (points[a][0] === points[b][0] || points[a][1] === points[b][1]))) expect(edges.has(`${b},${a}`)).toBe(true)
    }
  })
})
