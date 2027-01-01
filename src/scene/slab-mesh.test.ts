import { describe, expect, it } from 'vitest'
import { densify, refine, slabTop, type XZ } from './slab-mesh'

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

  it('covers a whole platform in triangles of a few metres, not slivers split a thousand ways', () => {
    // A long platform tapering at both ends, as OSM draws many.
    const ring = densify([[0, 2], [20, 0], [380, 0], [400, 3], [380, 11], [20, 11]], 4)
    const { points, triangles } = slabTop(ring, 6)
    const want = Math.abs(ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0)) / 2
    // Face up: clockwise in x/z.
    expect(triangles.every((t) => area(points, t) < 0)).toBe(true)
    expect(-triangles.reduce((s, t) => s + area(points, t), 0)).toBeCloseTo(want, 6)
    for (const t of triangles) for (let k = 0; k < 3; k++) expect(len(points, t[k], t[(k + 1) % 3])).toBeLessThanOrEqual(6)
    // No more than one triangle per 5 m²; earcut's slivers halved made twenty times as many.
    expect(triangles.length).toBeLessThan(want / 5)
    // Joined: every edge off the outline is shared by two triangles, one each way.
    const edges = new Set<string>()
    for (const t of triangles) for (let k = 0; k < 3; k++) edges.add(`${t[k]},${t[(k + 1) % 3]}`)
    const rim = new Set(ring.map((_, i) => `${(i + 1) % ring.length},${i}`))
    for (const e of edges) {
      const [a, b] = e.split(',').map(Number)
      if (!rim.has(e)) expect(edges.has(`${b},${a}`)).toBe(true)
    }
  })
})
