/**
 * The street animals (#197): pariah dogs, cows and cats along the city's
 * streets, apart from three.js so it can be tested. Dogs lie about on the
 * footpaths, a few together, or trot along them; cows stand or lie at the
 * edge of the smaller roads, now and then ambling along; cats sit by the
 * walls or walk. A walker goes back and forth along its stretch of road,
 * stopping at each end to turn, all a function of the clock.
 */
import type { CityTile } from './city-geometry'
import { ROAD_KIT } from './road-kit'

export const ANIMAL_KINDS = ['dog', 'cow', 'cat'] as const
export type AnimalKind = (typeof ANIMAL_KINDS)[number]
type XZ = [number, number]

export interface Animal {
  /** Index into ANIMAL_KINDS. */
  kind: number
  pose: 'lie' | 'stand' | 'walk'
  x: number
  y: number
  z: number
  heading: number
  /** Index into its kind's coats. */
  coat: number
  /** A walker's stretch: from (x, z) `span` metres along `dir`, and back; its ground at the far end; its speed. */
  dir: XZ
  span: number
  y1: number
  speed: number
  seed: number
}

/** A spot every STEP_M along a road, taken by chance by the road's rank (0 a footway). */
const STEP_M = 19
const CHANCE = [0.05, 0.13, 0.11, 0.08, 0.05, 0.03, 0.01, 0]
/** Cows only on the smaller roads, up to this rank; and how many of the spots they and the cats take. */
const COW_RANK = 3
const COW_SHARE = 0.14
const CAT_SHARE = 0.16
/** How often a dog has company (up to two more lying beside it). */
const PACK = 0.4
const POSES: Record<AnimalKind, [number, number]> = {
  // Shares lying and standing; the rest walk.
  dog: [0.5, 0.15],
  cow: [0.35, 0.5],
  cat: [0.45, 0.2],
}
/** Walking speeds (m/s) and the stretch they walk (m). */
const SPEED: Record<AnimalKind, number> = { dog: 1.3, cow: 0.55, cat: 0.8 }
const SPAN: Record<AnimalKind, [number, number]> = { dog: [10, 35], cow: [6, 18], cat: [5, 14] }
export const COATS: Record<AnimalKind, string[]> = {
  // Pariah dogs: fawn and ginger most, some brown, black, cream.
  dog: ['c4945c', 'b9824c', 'd2a874', '7d5232', '2c2623', 'e2d3b6'],
  // Zebu cows: white, grey, fawn, brown.
  cow: ['eeeae2', 'd6d0c4', 'b8ac98', 'c9a27a', '8a6a4c'],
  cat: ['8c7c68', '3a3430', 'c88f58', 'e6ded2', '9a9a96'],
}
/** Seconds a walker stands at each end before turning back. */
export const PAUSE_S: [number, number] = [2, 9]
const RAIL_CLEAR_M = 6
const JUNCTION_CLEAR_M = 2

export function hash(a: number, b: number, c = 0): number {
  let h = Math.imul(Math.round(a * 97) | 0, 0x27d4eb2d) ^ Math.imul(Math.round(b * 89) | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca77)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae3d)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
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

/**
 * A tile's animals. `near` are the tiles round it (itself included), whose
 * buildings they keep out of; `ground` the terrain's height (at or under
 * `shore` over water), `railDistance` how far the nearest rail is.
 */
export function tileAnimals(tile: CityTile, near: CityTile[], ground: (x: number, z: number) => number, shore: number, railDistance: (p: XZ) => number): Animal[] {
  // The buildings round about, with their boxes, to keep everyone out of them.
  const walls: { ring: XZ[]; box: [number, number, number, number] }[] = []
  for (const t of near)
    for (const b of t.buildings) {
      const ring = b.rings[0] as XZ[]
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
      for (const [x, z] of ring) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minZ = Math.min(minZ, z)
        maxZ = Math.max(maxZ, z)
      }
      walls.push({ ring, box: [minX, minZ, maxX, maxZ] })
    }
  const free = (p: XZ) => {
    if (railDistance(p) < RAIL_CLEAR_M) return false
    if (ground(p[0], p[1]) <= shore + 0.05) return false
    for (const w of walls) if (p[0] >= w.box[0] && p[0] <= w.box[2] && p[1] >= w.box[1] && p[1] <= w.box[3] && inRing(p, w.ring)) return false
    return true
  }

  const out: Animal[] = []
  for (const r of tile.roads) {
    const chance = CHANCE[r.rank] ?? 0
    if (!chance || r.bridge || r.shade || r.points.length < 2) continue
    const walk = r.rank >= ROAD_KIT.paintRank ? ROAD_KIT.walkMain : r.rank >= ROAD_KIT.walkRank ? ROAD_KIT.walk : 0
    const al = [r.along0 ?? 0]
    for (let i = 1; i < r.points.length; i++) al.push(al[i - 1] + Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]))
    const [x0, z0] = r.points[0]
    let i = 0
    for (let s = Math.ceil(al[0] / STEP_M) * STEP_M + STEP_M / 2; s <= al[al.length - 1]; s += STEP_M) {
      while (i < al.length - 2 && al[i + 1] < s) i++
      const seed = hash(x0 + s * 0.31, z0, 300 + r.rank)
      if (seed > chance) continue
      if (r.junctions?.some((j) => Math.abs(s - j.at) < j.reach + JUNCTION_CLEAR_M)) continue
      const a = r.points[i]
      const b = r.points[i + 1]
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const ux = (b[0] - a[0]) / segLen
      const uz = (b[1] - a[1]) / segLen
      const f = (s - al[i]) / (al[i + 1] - al[i] || 1)
      const side = hash(seed * 1e4, 1) < 0.5 ? -1 : 1
      const u = hash(seed * 1e4, 2)
      const kindName: AnimalKind = r.rank >= 1 && r.rank <= COW_RANK && u < COW_SHARE ? 'cow' : u > 1 - CAT_SHARE ? 'cat' : 'dog'
      // Cows stand in the road at its edge, dogs and cats on the footpath, or at a lane's edge.
      const off = kindName === 'cow' ? r.width / 2 - 0.7 : walk ? r.width / 2 + walk * (0.35 + hash(seed * 1e4, 3) * 0.4) : r.width / 2 + 0.2
      const cx = a[0] + (b[0] - a[0]) * f - uz * off * side
      const cz = a[1] + (b[1] - a[1]) * f + ux * off * side
      const pr = hash(seed * 1e4, 4)
      const [lie, stand] = POSES[kindName]
      let pose: Animal['pose'] = pr < lie ? 'lie' : pr < lie + stand ? 'stand' : 'walk'
      // A walker's stretch along the road, kept to this straight piece of it.
      const forward = hash(seed * 1e4, 5) < 0.5 ? 1 : -1
      const room = forward > 0 ? (1 - f) * segLen : f * segLen
      const [s0, s1] = SPAN[kindName]
      const span = Math.min(room - 1, s0 + hash(seed * 1e4, 6) * (s1 - s0))
      if (pose === 'walk' && span < 4) pose = 'stand'
      const dir: XZ = [ux * forward, uz * forward]
      const roadHeading = Math.atan2(-dir[1], dir[0])
      const kind = ANIMAL_KINDS.indexOf(kindName)
      const coats = COATS[kindName]
      const place = (p: XZ, k: number) => {
        if (!free(p)) return
        const sd = hash(seed * 1e4, 20 + k)
        const walks = pose === 'walk' && k === 0
        const end: XZ = [p[0] + dir[0] * span, p[1] + dir[1] * span]
        if (walks && !free(end)) return
        out.push({
          kind,
          pose: k === 0 ? pose : 'lie',
          x: p[0],
          y: ground(p[0], p[1]),
          z: p[1],
          // Lying about any way; standing or walking along the road, a little askew.
          heading: pose === 'lie' || k > 0 ? sd * Math.PI * 2 : roadHeading + (sd - 0.5) * 0.6 + (hash(seed * 1e4, 7) < 0.5 ? 0 : Math.PI),
          coat: Math.floor(hash(seed * 1e4, 30 + k) * coats.length),
          dir,
          span: walks ? span : 0,
          y1: walks ? ground(end[0], end[1]) : 0,
          speed: SPEED[kindName] * (0.8 + sd * 0.4),
          seed: sd,
        })
      }
      place([cx, cz], 0)
      // Some dogs lie with company, a metre or two off.
      if (kindName === 'dog' && hash(seed * 1e4, 8) < PACK) {
        const more = 1 + Math.floor(hash(seed * 1e4, 9) * 2)
        for (let k = 1; k <= more; k++) {
          const d = 1 + hash(seed * 1e4, 10 + k) * 1.5
          place([cx + ux * d * (k % 2 ? 1 : -1), cz + uz * d * (k % 2 ? 1 : -1)], k)
        }
      }
    }
  }
  return out
}

export interface AnimalPose {
  x: number
  y: number
  z: number
  heading: number
  /** Leg swing: phase (radians) and how far (0 still). */
  phase: number
  stride: number
}

/** Where an animal is at time t: still, or walking its stretch and back with a stop at each end. */
export function animalPose(a: Animal, t: number): AnimalPose {
  if (a.pose !== 'walk') return { x: a.x, y: a.y, z: a.z, heading: a.heading, phase: 0, stride: 0 }
  const pause = PAUSE_S[0] + a.seed * (PAUSE_S[1] - PAUSE_S[0])
  const leg = a.span / a.speed
  const cycle = 2 * (leg + pause)
  const c = (((t + a.seed * cycle) % cycle) + cycle) % cycle
  const out = Math.atan2(-a.dir[1], a.dir[0])
  let d: number
  let heading: number
  let moving = false
  if (c < leg) {
    d = c / leg
    heading = out
    moving = true
  } else if (c < leg + pause) {
    d = 1
    // Turning round, over the first second of the stop.
    heading = out + Math.PI * Math.min(1, (c - leg) / 1)
  } else if (c < 2 * leg + pause) {
    d = 1 - (c - leg - pause) / leg
    heading = out + Math.PI
    moving = true
  } else {
    d = 0
    heading = out + Math.PI + Math.PI * Math.min(1, (c - 2 * leg - pause) / 1)
  }
  // Paces a second, by stride: a trot's ~1.2 m a cycle for a dog, less for a cat, more for a cow.
  const stride = a.speed / (a.kind === 1 ? 1.6 : a.kind === 0 ? 1.1 : 0.55)
  return {
    x: a.x + a.dir[0] * a.span * d,
    y: a.y + (a.y1 - a.y) * d,
    z: a.z + a.dir[1] * a.span * d,
    heading,
    phase: t * stride * 2 * Math.PI + a.seed * 10,
    stride: moving ? 1 : 0,
  }
}
