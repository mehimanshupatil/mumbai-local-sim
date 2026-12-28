/**
 * The mangroves along the creeks (#197): OSM's `wetland=mangrove` areas near
 * the railway, as our own grey mangroves (`pnpm bake:flora`'s `mangrove`).
 * Pure: the areas' rings in scene metres in, trees and a canopy surface out;
 * Mangroves.tsx draws them.
 *
 * A mangrove forest is a wall of low trees at the water's edge and one dense
 * canopy behind it, so: two rows of trees along each area's edge (where they
 * are seen, from the train and across the creek), and inside a canopy surface
 * a few metres up, lumpy, rising from the ground over its first metres in, on
 * a grid filled row by row, so a square kilometre of swamp costs a few
 * thousand triangles rather than tens of thousands of trees.
 */
import type { Tree } from './tree-layout'

type XZ = [number, number]

/** The fringe's trees: a step along the edge, and each row's distance in from it. */
const FRINGE_STEP_M = 4.2
const FRINGE_ROWS_M = [1.4, 4.6]
/** The canopy's grid, its height over the ground, how far its lumps rise and fall, and how far in from the edge it reaches its height. */
export const CANOPY_CELL_M = 6
const CANOPY_HIGH_M = 3.6
const CANOPY_LUMP_M = 1.5
const CANOPY_RAMP_M = 9
/** Where the canopy is outside the area, it tucks this far under the ground. */
const TUCK_M = 0.4
/** Nothing within this of a rail: the railway's embankment crosses the creeks. */
const RAIL_CLEAR_M = 8

function hash(a: number, b: number, c = 0): number {
  let h = Math.imul(Math.floor(a) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.floor(b), 0xc2b2ae35) ^ Math.imul(c + 1, 0x27d4eb2f)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  return (h >>> 0) / 4294967296
}

/** Smooth value noise, 0–1, a cell `size` metres across. */
function noise(x: number, z: number, size: number, seed: number): number {
  const fx = x / size
  const fz = z / size
  const ix = Math.floor(fx)
  const iz = Math.floor(fz)
  const tx = fx - ix
  const tz = fz - iz
  const sx = tx * tx * (3 - 2 * tx)
  const sz = tz * tz * (3 - 2 * tz)
  const a = hash(ix, iz, seed)
  const b = hash(ix + 1, iz, seed)
  const c = hash(ix, iz + 1, seed)
  const d = hash(ix + 1, iz + 1, seed)
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz
}

function inRings(p: XZ, rings: XZ[][]): boolean {
  let inside = false
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i]
      const [xj, zj] = ring[j]
      if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside
    }
  return inside
}

export interface MangroveSite {
  /** Outer ring first, then its holes. */
  rings: XZ[][]
}

export interface MangroveCanopy {
  positions: number[]
  /** Each vertex's shade, about 1, for the canopy's own variation. */
  shade: number[]
  indices: number[]
}

/**
 * Two rows of trees along an area's edge, each just inside it, on land
 * (`ground` is -Infinity over water) and clear of the rails.
 */
export function fringeTrees(site: MangroveSite, kind: number, ground: (x: number, z: number) => number, railDistance: (p: XZ) => number): Tree[] {
  const out: Tree[] = []
  for (const ring of site.rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len < 1e-6) continue
      const ux = (b[0] - a[0]) / len
      const uz = (b[1] - a[1]) / len
      // Which side is in: the area's own, tried a metre off the edge's middle.
      const mid: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const side = inRings([mid[0] - uz, mid[1] + ux], site.rings) ? 1 : -1
      FRINGE_ROWS_M.forEach((inset, row) => {
        const first = (hash(a[0], a[1], row) + row * 0.5) * FRINGE_STEP_M
        for (let s = first; s < len; s += FRINGE_STEP_M) {
          const seed = hash(a[0] + s, a[1] - s, 7 + row)
          const jitter = (seed - 0.5) * 1.6
          const p: XZ = [a[0] + ux * s - uz * side * (inset + jitter), a[1] + uz * s + ux * side * (inset + jitter)]
          if (!inRings(p, site.rings) || railDistance(p) < RAIL_CLEAR_M) continue
          const y = ground(p[0], p[1])
          if (!Number.isFinite(y)) continue
          out.push({ kind, x: p[0], y, z: p[1], scale: 0.7 + hash(seed * 1e4, 1) * 0.6, heading: hash(seed * 1e4, 2) * Math.PI * 2, tint: 0.85 + hash(seed * 1e4, 3) * 0.25 })
        }
      })
    }
  return out
}

/**
 * The canopy over an area: a grid CANOPY_CELL_M across over its box, each
 * vertex inside the area (scanline-filled) at its height over the ground by
 * how far in it is (a two-pass distance on the grid), with lumps; vertices
 * outside it, over water or by a rail, tucked under the ground. Only the
 * cells touching the area are kept.
 */
export function canopy(site: MangroveSite, ground: (x: number, z: number) => number, railDistance: (p: XZ) => number): MangroveCanopy {
  const C = CANOPY_CELL_M
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
  for (const [x, z] of site.rings[0]) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }
  const x0 = Math.floor(minX / C) * C - C
  const z0 = Math.floor(minZ / C) * C - C
  const nx = Math.ceil((maxX - x0) / C) + 2
  const nz = Math.ceil((maxZ - z0) / C) + 2
  const inside = new Uint8Array(nx * nz)
  // Scanline fill: each row of vertices, the rings' crossings sorted, inside between pairs.
  for (let j = 0; j < nz; j++) {
    const z = z0 + j * C
    const xs: number[] = []
    for (const ring of site.rings)
      for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const [xi, zi] = ring[i]
        const [xk, zk] = ring[k]
        if (zi > z !== zk > z) xs.push(xi + ((z - zi) * (xk - xi)) / (zk - zi))
      }
    xs.sort((a, b) => a - b)
    for (let q = 0; q + 1 < xs.length; q += 2) {
      const i0 = Math.max(0, Math.ceil((xs[q] - x0) / C))
      const i1 = Math.min(nx - 1, Math.floor((xs[q + 1] - x0) / C))
      for (let i = i0; i <= i1; i++) inside[j * nx + i] = 1
    }
  }
  const heights = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const v = j * nx + i
      if (!inside[v]) continue
      const x = x0 + i * C
      const z = z0 + j * C
      const y = ground(x, z)
      if (!Number.isFinite(y) || railDistance([x, z]) < RAIL_CLEAR_M) inside[v] = 0
      else heights[v] = y
    }
  // Distance in from the edge, in cells (chamfer, two passes).
  const far = 1e6
  const dist = new Float32Array(nx * nz)
  for (let v = 0; v < nx * nz; v++) dist[v] = inside[v] ? far : 0
  const D = Math.SQRT2
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const v = j * nx + i
      if (!dist[v]) continue
      if (i > 0) dist[v] = Math.min(dist[v], dist[v - 1] + 1)
      if (j > 0) {
        dist[v] = Math.min(dist[v], dist[v - nx] + 1)
        if (i > 0) dist[v] = Math.min(dist[v], dist[v - nx - 1] + D)
        if (i < nx - 1) dist[v] = Math.min(dist[v], dist[v - nx + 1] + D)
      }
    }
  for (let j = nz - 1; j >= 0; j--)
    for (let i = nx - 1; i >= 0; i--) {
      const v = j * nx + i
      if (!dist[v]) continue
      if (i < nx - 1) dist[v] = Math.min(dist[v], dist[v + 1] + 1)
      if (j < nz - 1) {
        dist[v] = Math.min(dist[v], dist[v + nx] + 1)
        if (i < nx - 1) dist[v] = Math.min(dist[v], dist[v + nx + 1] + D)
        if (i > 0) dist[v] = Math.min(dist[v], dist[v + nx - 1] + D)
      }
    }
  const out: MangroveCanopy = { positions: [], shade: [], indices: [] }
  const index = new Int32Array(nx * nz).fill(-1)
  const vertex = (i: number, j: number) => {
    const v = j * nx + i
    if (index[v] >= 0) return index[v]
    const x = x0 + i * C
    const z = z0 + j * C
    let y: number
    let shade = 1
    if (inside[v]) {
      const ramp = Math.min(1, ((dist[v] - 0.5) * C) / CANOPY_RAMP_M)
      const lump = noise(x, z, 16, 1) * 0.65 + noise(x, z, 7, 2) * 0.35
      y = heights[v] + Math.max(0.6, ramp * CANOPY_HIGH_M + (lump - 0.5) * 2 * CANOPY_LUMP_M * ramp)
      shade = 0.82 + lump * 0.3
    } else {
      const g = ground(x, z)
      y = (Number.isFinite(g) ? g : heights[v]) - TUCK_M
      shade = 0.7
    }
    index[v] = out.positions.length / 3
    out.positions.push(x, y, z)
    out.shade.push(shade)
    return index[v]
  }
  for (let j = 0; j + 1 < nz; j++)
    for (let i = 0; i + 1 < nx; i++) {
      const vs = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i]
      const n = vs.reduce((s, v) => s + inside[v], 0)
      if (!n) continue
      const a = vertex(i, j)
      const b = vertex(i + 1, j)
      const c = vertex(i + 1, j + 1)
      const d = vertex(i, j + 1)
      // Wound to face up (+y) with x east and z south.
      out.indices.push(a, c, b, a, d, c)
    }
  return out
}

/** Trees through an area's inside, every INNER_STEP_M (jittered): drawn only near the camera, their tops through the canopy. */
const INNER_STEP_M = 6.5

/** An area's box: min x, min z, max x, max z. */
export function siteBox(site: MangroveSite): [number, number, number, number] {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
  for (const [x, z] of site.rings[0]) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }
  return [minX, minZ, maxX, maxZ]
}

/**
 * The trees inside an area within `box` (min x, min z, max x, max z; the whole
 * area if left out): a box at a time, so only those near the camera need exist.
 * The grid is the world's, so neighbouring boxes meet without a seam.
 */
export function innerTrees(site: MangroveSite, kind: number, ground: (x: number, z: number) => number, railDistance: (p: XZ) => number, box?: [number, number, number, number]): Tree[] {
  const S = INNER_STEP_M
  let [minX, minZ, maxX, maxZ] = siteBox(site)
  if (box) {
    minX = Math.max(minX, box[0])
    minZ = Math.max(minZ, box[1])
    maxX = Math.min(maxX, box[2])
    maxZ = Math.min(maxZ, box[3])
  }
  const out: Tree[] = []
  for (let z = Math.ceil(minZ / S) * S; z < maxZ; z += S) {
    // The row's crossings, as the canopy's scanlines.
    const xs: number[] = []
    for (const ring of site.rings)
      for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const [xi, zi] = ring[i]
        const [xk, zk] = ring[k]
        if (zi > z !== zk > z) xs.push(xi + ((z - zi) * (xk - xi)) / (zk - zi))
      }
    xs.sort((a, b) => a - b)
    for (let q = 0; q + 1 < xs.length; q += 2)
      // Starting FRINGE_ROWS_M's outer row in, where the fringe stops.
      for (let x = Math.ceil(Math.max(xs[q] + 6, minX) / S) * S; x < Math.min(xs[q + 1] - 6, maxX); x += S) {
        const seed = hash(x, z, 21)
        const p: XZ = [x + (seed - 0.5) * S * 0.8, z + (hash(x, z, 22) - 0.5) * S * 0.8]
        // The jitter can carry it over an edge running along its row.
        if (!inRings(p, site.rings) || railDistance(p) < RAIL_CLEAR_M) continue
        const y = ground(p[0], p[1])
        if (!Number.isFinite(y)) continue
        out.push({ kind, x: p[0], y, z: p[1], scale: 0.75 + hash(x, z, 23) * 0.55, heading: seed * Math.PI * 2, tint: 0.85 + hash(x, z, 24) * 0.25 })
      }
  }
  return out
}
