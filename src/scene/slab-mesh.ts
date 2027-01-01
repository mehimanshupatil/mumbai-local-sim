/**
 * A platform slab's top as triangles no longer than a few metres, so that a
 * height given at each vertex (the rail height, which is the terrain's, smooth
 * but not flat) is followed across the whole top, not just at OSM's corners.
 * The floor band and the furniture stand on that height; a slab top of long
 * triangles strays from it by tens of centimetres and covers the band.
 */

import { ShapeUtils, Vector2 } from 'three'

export type XZ = [number, number]

/**
 * Points on a `step` grid inside the ring, none nearer its outline than
 * `CLEAR` steps: given to the triangulation, they make its triangles about
 * that size from the start rather than slivers to be split.
 */
export function interiorPoints(ring: XZ[], step: number): XZ[] {
  const clear = CLEAR * step
  const n = ring.length
  // Each edge filed in every cell its box, grown by the clearance, touches.
  const cells = new Map<number, number[]>()
  const key = (cx: number, cz: number) => (cx + 0x80000) * 0x100000 + (cz + 0x80000)
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    for (let cx = Math.floor((Math.min(a[0], b[0]) - clear) / step); cx <= Math.floor((Math.max(a[0], b[0]) + clear) / step); cx++)
      for (let cz = Math.floor((Math.min(a[1], b[1]) - clear) / step); cz <= Math.floor((Math.max(a[1], b[1]) + clear) / step); cz++) {
        const list = cells.get(key(cx, cz))
        if (list) list.push(i)
        else cells.set(key(cx, cz), [i])
      }
  }
  const near = (x: number, z: number) => {
    const list = cells.get(key(Math.floor(x / step), Math.floor(z / step)))
    if (list)
      for (const i of list) {
        const a = ring[i]
        const b = ring[(i + 1) % n]
        const dx = b[0] - a[0], dz = b[1] - a[1]
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
        if (Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) < clear) return true
      }
    return false
  }
  let x0 = Infinity, x1 = -Infinity
  for (const [x] of ring) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
  }
  const out: XZ[] = []
  // Column by column, inside between each pair of the outline's crossings (even-odd, as polygonContains).
  for (let x = Math.ceil(x0 / step) * step; x < x1; x += step) {
    const zs: number[] = []
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      if (a[0] > x !== b[0] > x) zs.push(a[1] + ((x - a[0]) * (b[1] - a[1])) / (b[0] - a[0]))
    }
    zs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < zs.length; k += 2)
      for (let z = Math.ceil(zs[k] / step) * step; z < zs[k + 1]; z += step) if (!near(x, z)) out.push([x, z])
  }
  return out
}
const CLEAR = 0.4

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

/**
 * Triangles over `points` kept Delaunay as they change (Lawson's flips): an
 * edge with one triangle (on the outline) never flips, so the outline stays.
 * Triangles are kept counter-clockwise in x/z.
 */
class DelaunayMesh {
  readonly tris: [number, number, number][] = []
  private edges = new Map<number, number[]>()
  private last = 0
  constructor(private points: XZ[]) {}
  private key(a: number, b: number) {
    const n = this.points.length
    return a < b ? a * n + b : b * n + a
  }
  cross([a, b, c]: readonly number[]) {
    const p = this.points
    return (p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0])
  }
  ccw(t: [number, number, number]): [number, number, number] {
    return this.cross(t) < 0 ? [t[0], t[2], t[1]] : t
  }
  private link(i: number, on: boolean) {
    const t = this.tris[i]
    for (let k = 0; k < 3; k++) {
      const e = this.key(t[k], t[(k + 1) % 3])
      const list = this.edges.get(e)
      if (on) {
        if (list) list.push(i)
        else this.edges.set(e, [i])
      } else if (list) list.splice(list.indexOf(i), 1)
    }
  }
  add(t: [number, number, number]): number {
    this.tris.push(this.ccw(t))
    this.link(this.tris.length - 1, true)
    return this.tris.length - 1
  }
  private set(i: number, t: [number, number, number]) {
    this.link(i, false)
    this.tris[i] = this.ccw(t)
    this.link(i, true)
  }
  /** The triangle across edge a–b from triangle i, if any. */
  private across(i: number, a: number, b: number): number | undefined {
    return this.edges.get(this.key(a, b))?.find((j) => j !== i)
  }
  /** d strictly inside the circle through counter-clockwise a, b, c. */
  private inCircle([a, b, c]: [number, number, number], d: number) {
    const p = this.points
    const [dx, dz] = p[d]
    const ax = p[a][0] - dx, az = p[a][1] - dz
    const bx = p[b][0] - dx, bz = p[b][1] - dz
    const cx = p[c][0] - dx, cz = p[c][1] - dz
    const det = (ax * ax + az * az) * (bx * cz - cx * bz) - (bx * bx + bz * bz) * (ax * cz - cx * az) + (cx * cx + cz * cz) * (ax * bz - bx * az)
    return det > 1e-12 * (ax * ax + az * az + bx * bx + bz * bz + cx * cx + cz * cz) ** 2
  }
  /** Flips each of these edges, and those it uncovers, until all are Delaunay. */
  flip(stack: [number, number][]) {
    // Lawson's flips end, but from earcut's fans can take as many as the triangles squared.
    for (let guard = 0; stack.length && guard < 4 * this.tris.length ** 2 + 1000; guard++) {
      const [a, b] = stack.pop()!
      const list = this.edges.get(this.key(a, b))
      if (!list || list.length !== 2) continue
      const [i, j] = list
      const c = this.tris[i].find((v) => v !== a && v !== b)!
      const d = this.tris[j].find((v) => v !== a && v !== b)!
      if (!this.inCircle(this.tris[i], d)) continue
      // Only across a convex quad, so both new triangles face the same way.
      const t1 = this.ccw([a, d, c])
      const t2 = this.ccw([b, c, d])
      if (this.cross(t1) <= 0 || this.cross(t2) <= 0) continue
      this.set(i, t1)
      this.set(j, t2)
      stack.push([a, c], [c, b], [b, d], [d, a])
    }
  }
  flipAll() {
    this.flip([...this.edges.keys()].map((e) => [Math.floor(e / this.points.length), e % this.points.length]))
  }
  /** Where q lies against the line u→v: its distance, left positive. */
  private side(u: number, v: number, q: number) {
    const p = this.points
    const l = Math.hypot(p[v][0] - p[u][0], p[v][1] - p[u][1]) || 1
    return ((p[v][0] - p[u][0]) * (p[q][1] - p[u][1]) - (p[v][1] - p[u][1]) * (p[q][0] - p[u][0])) / l
  }
  /** The triangle q is in, and the edge it lies on if any (its first corner's place), walking from the last found; else searching all. */
  private locate(q: number): { t: number; on: number } | null {
    // The edge q is outside of (as 3 + k), or the edge it lies on (k), or -1 inside.
    const test = (t: number) => {
      let on = -1
      const T = this.tris[t]
      for (let k = 0; k < 3; k++) {
        const s = this.side(T[k], T[(k + 1) % 3], q)
        if (s < -ON_M) return 3 + k
        if (s < ON_M) on = k
      }
      return on
    }
    let t = this.last
    for (let step = 0; step < this.tris.length; step++) {
      const r = test(t)
      if (r < 3) return { t, on: r }
      const T = this.tris[t]
      const next = this.across(t, T[r - 3], T[(r - 2) % 3])
      if (next === undefined) break
      t = next
    }
    for (let t = 0; t < this.tris.length; t++) {
      const r = test(t)
      if (r < 3) return { t, on: r }
    }
    return null
  }
  /** Puts point q in: its triangle split in three, or in two each side of the edge it lies on. */
  insert(q: number) {
    const at = this.locate(q)
    if (!at) return
    const T = this.tris[at.t]
    const stack: [number, number][] = []
    if (at.on < 0) {
      const [a, b, c] = T
      this.set(at.t, [a, b, q])
      this.add([b, c, q])
      this.add([c, a, q])
      stack.push([a, b], [b, c], [c, a])
    } else {
      const u = T[at.on], v = T[(at.on + 1) % 3], w = T[(at.on + 2) % 3]
      const nb = this.across(at.t, u, v)
      this.set(at.t, [u, q, w])
      this.add([q, v, w])
      stack.push([v, w], [w, u])
      if (nb !== undefined) {
        const x = this.tris[nb].find((k) => k !== u && k !== v)!
        this.set(nb, [v, q, x])
        this.add([q, u, x])
        stack.push([u, x], [x, v])
      }
    }
    this.last = at.t
    this.flip(stack)
  }
}
/** A point this near an edge lies on it. */
const ON_M = 1e-6

/**
 * Flips inner edges until every pair of triangles sharing one is Delaunay:
 * the same area and outline, no slivers. Each triangle comes back wound as it
 * went in: counter-clockwise or clockwise in x/z, all alike.
 */
export function flipToDelaunay(points: XZ[], triangles: [number, number, number][]): [number, number, number][] {
  const mesh = new DelaunayMesh(points)
  const sum = triangles.reduce((s, t) => s + mesh.cross(t), 0)
  for (const t of triangles) mesh.add(t)
  mesh.flipAll()
  return sum < 0 ? mesh.tris.map(([a, b, c]) => [a, c, b]) : mesh.tris
}

/**
 * A slab's top over a ring (its points every few metres): the ring's points
 * first, then a grid inside it, in Delaunay triangles split until no edge is
 * over `step`; each triangle wound to face up (+y: clockwise in x/z). Earcut
 * takes the corners (it drops a point in line with its neighbours, as every
 * point a straight edge is divided at is, and the grid's rows); every other
 * point is put in after, splitting its triangle or the edge it lies on.
 * Earcut's triangles alone across a long platform are slivers from end to
 * end, and halving them to a few metres made two million triangles of the
 * platforms' tops.
 */
export function slabTop(ring: XZ[], step: number): { points: XZ[]; triangles: [number, number, number][] } {
  const inner = interiorPoints(ring, step)
  const points: XZ[] = [...ring, ...inner]
  const mesh = new DelaunayMesh(points)
  const used = new Set<number>()
  for (const t of ShapeUtils.triangulateShape(ring.map(([x, z]) => new Vector2(x, z)), [])) {
    mesh.add(t as [number, number, number])
    t.forEach((k) => used.add(k))
  }
  mesh.flipAll()
  for (let k = 0; k < points.length; k++) if (!used.has(k)) mesh.insert(k)
  const up = mesh.tris.map(([a, b, c]): [number, number, number] => [a, c, b])
  return { points, triangles: refine(points, up, step) }
}
