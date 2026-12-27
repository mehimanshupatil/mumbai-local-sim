/**
 * A platform slab's top as triangles no longer than a few metres, so that a
 * height given at each vertex (the rail height, which is the terrain's, smooth
 * but not flat) is followed across the whole top, not just at OSM's corners.
 * The floor band and the furniture stand on that height; a slab top of long
 * triangles strays from it by tens of centimetres and covers the band.
 */

export type XZ = [number, number]

/** A ring with points added along each edge, at most `step` apart. */
export function densify(ring: XZ[], step: number): XZ[] {
  const out: XZ[] = []
  ring.forEach(([x0, z0], i) => {
    const [x1, z1] = ring[(i + 1) % ring.length]
    const k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step))
    for (let j = 0; j < k; j++) out.push([x0 + ((x1 - x0) * j) / k, z0 + ((z1 - z0) * j) / k])
  })
  return out
}

/**
 * Split triangles until no edge is longer than `step`: each round halves every
 * long edge at a midpoint shared by both triangles on it (red-green refinement),
 * so neighbours stay joined. Points are appended to `points`; winding is kept.
 */
export function refine(points: XZ[], triangles: [number, number, number][], step: number): [number, number, number][] {
  const long = (a: number, b: number) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]) > step
  let tris = triangles
  for (let round = 0; round < 32; round++) {
    const mids = new Map<string, number>()
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`
      let m = mids.get(key)
      if (m === undefined) {
        m = points.length
        points.push([(points[a][0] + points[b][0]) / 2, (points[a][1] + points[b][1]) / 2])
        mids.set(key, m)
      }
      return m
    }
    let split = false
    const next: [number, number, number][] = []
    for (const t of tris) {
      const marks = [long(t[0], t[1]), long(t[1], t[2]), long(t[2], t[0])]
      const n = marks.filter(Boolean).length
      if (n === 0) {
        next.push(t)
        continue
      }
      split = true
      // Rotate so the marked edges come first: v0–v1 always marked, v1–v2 too when two are.
      let r = 0
      if (n === 1) r = marks.indexOf(true)
      else if (n === 2) r = (marks.indexOf(false) + 1) % 3
      const [v0, v1, v2] = [t[r], t[(r + 1) % 3], t[(r + 2) % 3]]
      const m0 = mid(v0, v1)
      if (n === 1) {
        next.push([v0, m0, v2], [m0, v1, v2])
      } else if (n === 2) {
        const m1 = mid(v1, v2)
        next.push([m0, v1, m1], [v0, m0, m1], [v0, m1, v2])
      } else {
        const m1 = mid(v1, v2)
        const m2 = mid(v2, v0)
        next.push([v0, m0, m2], [m0, v1, m1], [m2, m1, v2], [m0, m1, m2])
      }
    }
    tris = next
    if (!split) break
  }
  return tris
}
