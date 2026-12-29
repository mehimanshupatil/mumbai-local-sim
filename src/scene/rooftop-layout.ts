/**
 * What stands on the city's flat roofs (#116), apart from three.js so it can be
 * tested: rows of black plastic water tanks, a stair head where the stairs come
 * up, and on a tower its lift machine room with the overhead tank on it (as on
 * Mumbai's roofs in the reference photos). Laid along each building's longest
 * wall, every piece kept inside its outline, all from the building's own seed.
 */
import { FACADE_FAMILIES, type CityBuilding, type CityTile } from './city-geometry'

export const ROOF_PIECES = ['tank', 'stair-head', 'tower-head'] as const
export type RoofPiece = (typeof ROOF_PIECES)[number]
type XZ = [number, number]

export interface RoofProp {
  /** Index into ROOF_PIECES. */
  piece: number
  x: number
  y: number
  z: number
  /** Turn about up, so the piece's +x (its door) points along the building's longest wall. */
  yaw: number
  /** Its building's wall colour, for a stair head's or tower head's walls. */
  tint: [number, number, number]
}

/** Each piece's footprint, metres (scripts/rooftops/layout.json, with the slab's overhang). */
const SIZE: Record<RoofPiece, XZ> = { tank: [1.15, 1.15], 'stair-head': [3.0, 3.6], 'tower-head': [4.6, 5.6] }
/** Tanks stand this far apart, centre to centre, and this far in from the parapet. */
const TANK_PITCH_M = 1.35
const EDGE_M = 0.6
/** Smallest roof that gets a stair head, and the most tanks per family. */
const STAIR_AREA_M2 = 45
const FAMILY = Object.fromEntries(FACADE_FAMILIES.map((f, i) => [f, i])) as Record<(typeof FACADE_FAMILIES)[number], number>

function rng(seed: number) {
  let s = Math.floor(seed * 4294967296) >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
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

/** The props on one building's roof; none on a canopy, a building with no façade, or a sloping-roofed chawl too small to walk on. */
export function roofProps(b: CityBuilding): RoofProp[] {
  if (b.raised || !b.facade) return []
  const ring = b.rings[0] as XZ[]
  const holes = b.rings.slice(1) as XZ[][]
  if (ring.length < 3) return []
  let area = 0
  let cx = 0
  let cz = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const c = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
    area += c
    cx += (ring[j][0] + ring[i][0]) * c
    cz += (ring[j][1] + ring[i][1]) * c
  }
  if (Math.abs(area) < 1e-6) return []
  cx /= 3 * area
  cz /= 3 * area
  area = Math.abs(area) / 2
  // The longest wall sets the roof's axes: u along it, v across.
  let best = 0
  let d: XZ = [1, 0]
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ex = ring[i][0] - ring[j][0]
    const ez = ring[i][1] - ring[j][1]
    const l = Math.hypot(ex, ez)
    if (l > best) {
      best = l
      d = [ex / l, ez / l]
    }
  }
  const n: XZ = [-d[1], d[0]]
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
  for (const [x, z] of ring) {
    const u = (x - cx) * d[0] + (z - cz) * d[1]
    const v = (x - cx) * n[0] + (z - cz) * n[1]
    u0 = Math.min(u0, u)
    u1 = Math.max(u1, u)
    v0 = Math.min(v0, v)
    v1 = Math.max(v1, v)
  }
  const at = (u: number, v: number): XZ => [cx + d[0] * u + n[0] * v, cz + d[1] * u + n[1] * v]
  const inside = (p: XZ) => inRing(p, ring) && !holes.some((h) => inRing(p, h))
  /** Whether a piece of footprint (along, across) at (u, v) stands wholly on the roof. */
  const fits = (u: number, v: number, [a, c]: XZ) => {
    const ha = a / 2 + EDGE_M
    const hc = c / 2 + EDGE_M
    return inside(at(u, v)) && inside(at(u - ha, v - hc)) && inside(at(u + ha, v - hc)) && inside(at(u + ha, v + hc)) && inside(at(u - ha, v + hc))
  }
  const yaw = Math.atan2(-d[1], d[0])
  const out: RoofProp[] = []
  const add = (piece: RoofPiece, [x, z]: XZ) => out.push({ piece: ROOF_PIECES.indexOf(piece), x, y: b.topY, z, yaw, tint: b.wall })
  const r = rng(b.facade.seed)
  const family = b.facade.family

  // What stands on the roof: towers their machine room; flats and blocks a stair head and tanks; chawls and sheds a few tanks.
  let tanks = 0
  let head: RoofPiece | null = null
  if (family === FAMILY.tower) head = 'tower-head'
  else if (family === FAMILY.society) {
    head = area >= STAIR_AREA_M2 ? 'stair-head' : null
    tanks = Math.min(10, 3 + Math.floor(area / 160) + Math.floor(r() * 3))
  } else if (family === FAMILY.lowrise) {
    head = area >= STAIR_AREA_M2 && r() < 0.85 ? 'stair-head' : null
    tanks = Math.min(8, 2 + Math.floor(area / 90) + Math.floor(r() * 3))
  } else if (family === FAMILY.chawl) tanks = area >= 30 ? 1 + Math.floor(r() * 3) : 0
  else if (family === FAMILY.industrial) tanks = r() < 0.5 ? 1 + Math.floor(r() * 2) : 0

  // The head at one end of the roof (a tower's in its middle), the tanks in a row from the other end.
  let headU: number | null = null
  if (head) {
    const size = SIZE[head]
    const spots = head === 'tower-head' ? [0] : [u0 + size[0] / 2 + EDGE_M + 0.5, u1 - size[0] / 2 - EDGE_M - 0.5]
    const from = head === 'tower-head' ? 0 : Math.floor(r() * 2)
    for (let k = 0; k < spots.length && headU === null; k++) {
      const u = spots[(from + k) % spots.length]
      if (fits(u, 0, size)) {
        add(head, at(u, 0))
        headU = u
      }
    }
  }
  if (tanks) {
    const t = SIZE.tank
    // Away from the head: start at the roof's far end from it and work back, one row near a long wall, then the other.
    const fromLow = headU === null ? r() < 0.5 : headU > (u0 + u1) / 2
    const rows = [v1 - t[1] / 2 - EDGE_M, v0 + t[1] / 2 + EDGE_M]
    const clear = headU === null ? null : headU + (fromLow ? -1 : 1) * (SIZE[head!][0] / 2 + 0.6)
    let placed = 0
    for (const v of rows) {
      for (let k = 0; placed < tanks; k++) {
        const u = fromLow ? u0 + t[0] / 2 + EDGE_M + k * TANK_PITCH_M : u1 - t[0] / 2 - EDGE_M - k * TANK_PITCH_M
        if (fromLow ? u > u1 : u < u0) break
        if (clear !== null && (fromLow ? u + t[0] / 2 > clear : u - t[0] / 2 < clear)) break
        if (!fits(u, v, t)) continue
        add('tank', at(u, v))
        placed++
      }
      if (placed >= tanks) break
    }
  }
  return out
}

/** Every roof prop in a tile. */
export function tileRoofProps(tile: CityTile): RoofProp[] {
  return tile.buildings.flatMap(roofProps)
}
