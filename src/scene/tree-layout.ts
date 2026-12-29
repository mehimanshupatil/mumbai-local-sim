/**
 * Where the city's trees stand (#197): our own kit's species (`pnpm bake:flora`)
 * along its streets and through its green areas. Pure: a tile and its
 * neighbours in, trees out; TreeMeshes.ts draws them.
 *
 * Along a road, on both sides just past its footpath (or its edge, a lane with
 * none), a slot every STREET_STEP_M kept by chance by the road's class, one
 * species to a stretch as avenues are planted, none at a junction or on a deck.
 * Through a green area, a jittered grid at a spacing and a mix of species by its
 * kind (a park, a wood, scrub, grass). Every tree stands clear of every building,
 * every road and its footpaths, the rails and the water.
 */
import { clamp } from 'es-toolkit'
import { ROAD_KIT } from './road-kit'
import type { CityRoad, CityTile } from './city-geometry'

type XZ = [number, number]

/** The kit's species, in the order the sim draws them. */
export const TREE_KINDS = ['raintree', 'gulmohar', 'peepal', 'banyan', 'ashoka', 'coconut', 'shrub', 'mangrove'] as const
export type TreeKind = (typeof TREE_KINDS)[number]

export interface Tree {
  /** Index into TREE_KINDS. */
  kind: number
  x: number
  y: number
  z: number
  scale: number
  heading: number
  /** Its leaves' shade, about 1. */
  tint: number
}

/** A street tree's slot along a road, and the chance a slot is planted, by the road's rank (0 none). */
const STREET_STEP_M = 13
const STREET_CHANCE = [0, 0.35, 0.55, 0.6, 0.6, 0.5, 0.4, 0.2]
/** A street tree's trunk past the footpath's outer edge, or a lane's edge. */
const STREET_PAST_M = 1.0
const LANE_PAST_M = 1.4
/** A stretch of road planted with one species, metres; and the chance a tree is another. */
const AVENUE_M = 160
const AVENUE_ODD = 0.2
const STREET_MIX: Partial<Record<TreeKind, number>> = { raintree: 0.28, gulmohar: 0.2, ashoka: 0.24, peepal: 0.1, coconut: 0.12, banyan: 0.06 }

interface GreenRule {
  spacing: number
  mix: Partial<Record<TreeKind, number>>
}
/** What grows on each kind of green area: a tree every spacing metres (jittered), of the mix. */
const GREEN: Record<string, GreenRule> = {
  park: { spacing: 12, mix: { raintree: 0.24, gulmohar: 0.14, peepal: 0.1, banyan: 0.08, coconut: 0.14, ashoka: 0.08, shrub: 0.22 } },
  garden: { spacing: 10, mix: { coconut: 0.2, gulmohar: 0.15, ashoka: 0.15, raintree: 0.1, shrub: 0.4 } },
  recreation_ground: { spacing: 22, mix: { raintree: 0.4, gulmohar: 0.3, coconut: 0.3 } },
  village_green: { spacing: 22, mix: { raintree: 0.4, peepal: 0.3, coconut: 0.3 } },
  playground: { spacing: 18, mix: { raintree: 0.4, gulmohar: 0.4, shrub: 0.2 } },
  cemetery: { spacing: 13, mix: { raintree: 0.3, peepal: 0.25, banyan: 0.15, ashoka: 0.15, shrub: 0.15 } },
  forest: { spacing: 10, mix: { raintree: 0.28, peepal: 0.2, banyan: 0.15, gulmohar: 0.1, shrub: 0.27 } },
  wood: { spacing: 10, mix: { raintree: 0.28, peepal: 0.2, banyan: 0.15, gulmohar: 0.1, shrub: 0.27 } },
  orchard: { spacing: 9, mix: { coconut: 0.7, raintree: 0.1, shrub: 0.2 } },
  scrub: { spacing: 8, mix: { shrub: 0.8, gulmohar: 0.1, raintree: 0.1 } },
  grass: { spacing: 30, mix: { raintree: 0.4, coconut: 0.3, gulmohar: 0.3 } },
  meadow: { spacing: 30, mix: { raintree: 0.4, coconut: 0.3, gulmohar: 0.3 } },
  grassland: { spacing: 30, mix: { raintree: 0.4, shrub: 0.6 } },
  garden_default: { spacing: 16, mix: { raintree: 0.3, coconut: 0.3, shrub: 0.4 } },
}
/** Most trees one green area grows: a big wood thins out rather than drowning the frame. */
const GREEN_MOST = 2500

/** A trunk's clearance: from a wall, a road's or footpath's edge, the nearest rail. */
const WALL_CLEAR_M = 1.0
const ROAD_CLEAR_M = 0.8
const RAIL_CLEAR_M = 7

function hash(a: number, b: number, c = 0): number {
  let h = Math.imul(Math.floor(a * 7.13) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.floor(b * 3.71), 0xc2b2ae35) ^ Math.imul(Math.floor(c * 11.3) + 1, 0x27d4eb2f)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  return (h >>> 0) / 4294967296
}

function pickKind(mix: Partial<Record<TreeKind, number>>, u: number): number {
  let total = 0
  for (const v of Object.values(mix)) total += v ?? 0
  let t = u * total
  for (const [k, v] of Object.entries(mix)) {
    t -= v ?? 0
    if (t <= 0) return TREE_KINDS.indexOf(k as TreeKind)
  }
  return 0
}

function inRing(p: XZ, ring: XZ[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

function segDistance(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len2 = dx * dx + dz * dz || 1
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2, 0, 1)
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)
}

/** What a tree must keep clear of near a tile: walls and roads, filed in cells for quick lookup. */
class Obstacles {
  private cells = new Map<string, { walls: XZ[][]; segs: [XZ, XZ, number][] }>()
  private readonly cell = 25
  private key(x: number, z: number) {
    return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`
  }
  private at(x: number, z: number) {
    const k = this.key(x, z)
    let c = this.cells.get(k)
    if (!c) this.cells.set(k, (c = { walls: [], segs: [] }))
    return c
  }
  private cover(minX: number, minZ: number, maxX: number, maxZ: number, f: (c: { walls: XZ[][]; segs: [XZ, XZ, number][] }) => void) {
    for (let x = Math.floor(minX / this.cell); x <= Math.floor(maxX / this.cell); x++)
      for (let z = Math.floor(minZ / this.cell); z <= Math.floor(maxZ / this.cell); z++) f(this.at(x * this.cell, z * this.cell))
  }
  addBuilding(ring: XZ[]) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
    for (const [x, z] of ring) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z)
      maxZ = Math.max(maxZ, z)
    }
    const m = WALL_CLEAR_M
    this.cover(minX - m, minZ - m, maxX + m, maxZ + m, (c) => c.walls.push(ring))
  }
  /** A road's footprint: its half width and footpaths. */
  addRoad(r: CityRoad) {
    const half = r.width / 2 + (r.rank >= ROAD_KIT.paintRank ? ROAD_KIT.walkMain : r.rank >= ROAD_KIT.walkRank ? ROAD_KIT.walk : 0)
    for (let i = 0; i + 1 < r.points.length; i++) {
      const a = r.points[i]
      const b = r.points[i + 1]
      const m = half + ROAD_CLEAR_M
      this.cover(Math.min(a[0], b[0]) - m, Math.min(a[1], b[1]) - m, Math.max(a[0], b[0]) + m, Math.max(a[1], b[1]) + m, (c) => c.segs.push([a, b, half]))
    }
  }
  clear(p: XZ): boolean {
    const c = this.cells.get(this.key(p[0], p[1]))
    if (!c) return true
    for (const [a, b, half] of c.segs) if (segDistance(p, a, b) < half + ROAD_CLEAR_M) return false
    for (const ring of c.walls) {
      if (inRing(p, ring)) return false
      for (let i = 0; i < ring.length; i++) if (segDistance(p, ring[i], ring[(i + 1) % ring.length]) < WALL_CLEAR_M) return false
    }
    return true
  }
}

/**
 * A tile's trees. `near` are the tiles round it (itself included), whose roads
 * and buildings its trees keep clear of; `ground` the terrain's height (at or
 * under `shore` over water), `railDistance` how far the nearest rail is.
 */
export function tileTrees(tile: CityTile, near: CityTile[], ground: (x: number, z: number) => number, shore: number, railDistance: (p: XZ) => number): Tree[] {
  const obstacles = new Obstacles()
  for (const t of near) {
    for (const b of t.buildings) obstacles.addBuilding(b.rings[0])
    for (const r of t.roads) obstacles.addRoad(r)
  }
  const out: Tree[] = []
  const stand = (kind: number, p: XZ, seed: number) => {
    if (!obstacles.clear(p) || railDistance(p) < RAIL_CLEAR_M) return
    const y = ground(p[0], p[1])
    if (y <= shore + 0.05) return
    out.push({
      kind,
      x: p[0],
      y,
      z: p[1],
      scale: 0.78 + hash(seed, 1) * 0.42,
      heading: hash(seed, 2) * Math.PI * 2,
      tint: 0.86 + hash(seed, 3) * 0.24,
    })
  }

  // Along the streets.
  for (const r of tile.roads) {
    const chance = STREET_CHANCE[r.rank] ?? 0
    if (!chance || r.bridge || r.shade || r.points.length < 2) continue
    const walk = r.rank >= ROAD_KIT.paintRank ? ROAD_KIT.walkMain : r.rank >= ROAD_KIT.walkRank ? ROAD_KIT.walk : 0
    const off = r.width / 2 + (walk ? walk + STREET_PAST_M : LANE_PAST_M)
    const al = [r.along0 ?? 0]
    for (let i = 1; i < r.points.length; i++) al.push(al[i - 1] + Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]))
    const [x0, z0] = r.points[0]
    let i = 0
    for (let s = Math.ceil(al[0] / STREET_STEP_M) * STREET_STEP_M; s <= al[al.length - 1]; s += STREET_STEP_M) {
      while (i < al.length - 2 && al[i + 1] < s) i++
      if (r.junctions?.some((j) => Math.abs(s - j.at) < j.reach + 4)) continue
      const f = (s - al[i]) / (al[i + 1] - al[i] || 1)
      const a = r.points[i]
      const b = r.points[i + 1]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const rx = -(b[1] - a[1]) / len
      const rz = (b[0] - a[0]) / len
      const cx = a[0] + (b[0] - a[0]) * f
      const cz = a[1] + (b[1] - a[1]) * f
      for (const side of [-1, 1]) {
        // The road's own seed: its first point, so a road keeps its trees whichever tile builds it.
        const seed = hash(x0 + s * 0.37, z0 + side * 17.3, r.rank)
        if (seed > chance) continue
        const avenue = pickKind(STREET_MIX, hash(x0 + Math.floor(s / AVENUE_M), z0 + side, 5))
        const kind = hash(seed * 1000, 7) < AVENUE_ODD ? pickKind(STREET_MIX, hash(seed * 1000, 8)) : avenue
        stand(kind, [cx + rx * off * side, cz + rz * off * side], seed * 1e4)
      }
    }
  }

  // Through the green areas.
  for (const g of tile.green) {
    const rule = GREEN[g.kind ?? ''] ?? GREEN.garden_default
    const ring = g.rings[0]
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
    for (const [x, z] of ring) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z)
      maxZ = Math.max(maxZ, z)
    }
    let area = 0
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1])
    area = Math.abs(area) / 2
    const spacing = Math.max(rule.spacing, Math.sqrt(area / GREEN_MOST))
    for (let x = Math.floor(minX / spacing) * spacing; x < maxX; x += spacing)
      for (let z = Math.floor(minZ / spacing) * spacing; z < maxZ; z += spacing) {
        const u = hash(x, z, 11)
        const p: XZ = [x + (hash(x, z, 12) - 0.5) * spacing * 0.9, z + (hash(x, z, 13) - 0.5) * spacing * 0.9]
        if (!inRing(p, ring) || g.rings.slice(1).some((h) => inRing(p, h))) continue
        stand(pickKind(rule.mix, u), p, u * 1e4)
      }
  }
  return out
}
