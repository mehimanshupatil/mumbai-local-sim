/**
 * The people waiting on a platform: where each could stand, ranked, so the
 * scene shows the first few late at night and nearly all of them in the peak.
 *
 * Along each side with a track, a spot every PEOPLE_STEP_M in LANES lanes back
 * from the edge (a platform with a track along one side only takes more lanes,
 * its back too), each jittered, facing the track or a little off it; none
 * within OBSTACLE_M of anything standing on the platform (columns, benches,
 * stalls, boards), none where a stair comes down, none off the platform.
 * Ranked by chance, weighted toward the middle of the platform and the feet
 * of its stairs, where crowds bunch, and the front lane; ranks are
 * shares, 0 to 1 within their side, so a side showing share x shows the
 * spots ranked under x.
 *
 * `peopleShare` says how much of a side to show from how full its Line's
 * trains are (src/sim/crowding.ts).
 */
import { mix3 } from './hash'
import { at, inside, right, spine, type Pt } from './platform-layout'

export interface PersonSpot {
  x: number
  z: number
  /** The way the person faces, unit. */
  face: Pt
  /** Which side of the platform: the outward unit vector of that side, and its edge at the middle. */
  side: number
  /** 0 to 1 within its side: shown when the side's share is above it. */
  rank: number
  /** Seeds for what the scene picks: figure, colours, height. */
  seed: number
}

export interface PlatformSide {
  /** The side's outward unit vector at its middle, and a point on its edge there. */
  out: Pt
  at: Pt
}

const PEOPLE_STEP_M = 1.05
/** How far back from the edge each lane stands: the yellow line is about 1 m in. */
const LANES = [1.2, 2.0, 2.8]
/** Kept this far from anything standing on the platform. */
const OBSTACLE_M = 0.6
/** None nearer the platform's ends than this. */
const END_M = 4
/** How far a crowd bunches round a stair's foot. */
const STAIR_PULL_M = 25

/** Placements' positions in 4 m cells, to ask what is near a spot. */
class PointGrid {
  private cells = new Map<string, Pt[]>()
  constructor(points: Pt[], private cell = 4) {
    for (const p of points) {
      const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`
      const list = this.cells.get(k)
      if (list) list.push(p)
      else this.cells.set(k, [p])
    }
  }
  near(p: Pt, r: number): boolean {
    const cx = Math.floor(p[0] / this.cell)
    const cz = Math.floor(p[1] / this.cell)
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cz - 1; j <= cz + 1; j++)
        for (const q of this.cells.get(`${i},${j}`) ?? []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < r) return true
    return false
  }
}

/**
 * Every spot on one platform. `facing`: the sides with a track (-1, 1, as
 * dressPlatform's); `clear`: stretches along it where a stair comes down;
 * `obstacles`: where things stand on it; `seed`: the platform's own number.
 */
export function platformPeople(ring: Pt[], facing: number[], clear: [number, number][], obstacles: Pt[], seed: number): { spots: PersonSpot[]; sides: PlatformSide[] } {
  const sp = spine(ring)
  if (sp.length < 3 || !facing.length) return { spots: [], sides: [] }
  const length = sp[sp.length - 1].s
  const grid = new PointGrid(obstacles)
  const cleared = (s: number) => clear.some(([a, b]) => s > a - 1 && s < b + 1)
  const stairs = clear.flatMap(([a, b]) => [a, b])
  const mid = at(sp, length / 2)
  const sides: PlatformSide[] = []
  const spots: PersonSpot[] = []
  // A platform with a track one side only fills deeper: its back too.
  const lanes = facing.length === 1 ? [...LANES, 3.6, 4.4] : LANES
  facing.forEach((side, si) => {
    const r = right(mid.d)
    sides.push({ out: [r[0] * side, r[1] * side], at: [mid.c[0] + r[0] * side * (mid.w / 2), mid.c[1] + r[1] * side * (mid.w / 2)] })
    const mine: { spot: PersonSpot; weight: number }[] = []
    let k = 0
    for (let s = END_M; s <= length - END_M; s += PEOPLE_STEP_M) {
      const q = at(sp, s)
      const n = right(q.d)
      lanes.forEach((back, li) => {
        k++
        const h = (c: number) => mix3(seed, si * 100_003 + k, c)
        // Never past the middle of an island: the other side's people stand there.
        const room = facing.length === 2 ? q.w / 2 - 0.4 : q.w - 0.6
        if (back > room) return
        const ss = s + (h(1) - 0.5) * PEOPLE_STEP_M * 0.7
        if (cleared(ss)) return
        const off = q.w / 2 - back + (h(2) - 0.5) * 0.4
        const p: Pt = [q.c[0] + n[0] * side * off + q.d[0] * (ss - s), q.c[1] + n[1] * side * off + q.d[1] * (ss - s)]
        if (!inside(ring, p) || grid.near(p, OBSTACLE_M)) return
        // Facing the track, turned a little; one in five looks along the platform.
        const turn = h(3) < 0.2 ? (h(4) < 0.5 ? 1 : -1) * (Math.PI / 2) : (h(4) - 0.5) * 0.9
        const ox = n[0] * side
        const oz = n[1] * side
        const face: Pt = [ox * Math.cos(turn) - oz * Math.sin(turn), ox * Math.sin(turn) + oz * Math.cos(turn)]
        const middle = Math.exp(-(((ss - length / 2) / (0.3 * length)) ** 2))
        const stair = stairs.reduce((m, a) => Math.max(m, Math.exp(-(((ss - a) / STAIR_PULL_M) ** 2))), 0)
        const weight = (0.45 + 0.55 * Math.max(middle, stair)) * (1 - 0.12 * li)
        mine.push({ spot: { x: p[0], z: p[1], face, side: si, rank: 0, seed: Math.floor(h(5) * 2 ** 31) }, weight })
      })
    }
    // Ranked by chance over weight, as shares of the side.
    const keyed = mine.map((m, i) => ({ m, key: mix3(seed, si * 7919 + i, 9) / m.weight }))
    keyed.sort((a, b) => a.key - b.key)
    keyed.forEach(({ m }, i) => {
      m.spot.rank = (i + 0.5) / keyed.length
      spots.push(m.spot)
    })
  })
  return { spots, sides }
}

/** How much of a side to show for how full its trains are (crowding, 0–1): a few late at night, most of it in the peak. */
export function peopleShare(crowd: number): number {
  return Math.min(0.85, Math.max(0.03, (crowd - 0.05) * 1.05))
}
