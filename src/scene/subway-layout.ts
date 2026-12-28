/**
 * Road subways under the railway (#122): the Khar subway, Milan Subway, the
 * Malad underpass and the rest OSM maps as a road `tunnel=yes` crossing the
 * rails. Each is a cut: the road dips under the line between retaining walls,
 * through a concrete box whose deck carries the tracks, and climbs back to
 * the ground on ramps either side. The terrain drops its pixels over the cut
 * (Terrain.tsx), the city lays the roads in it on its floor (city-geometry.ts),
 * and Subways.tsx draws the floor, walls and deck.
 */
import type { ContextCollection, ContextProperties } from '../data/context'
import type { Projection } from './projection'

type XZ = [number, number]

/** What the subways are cut to. */
export const SUBWAY = {
  /** The covered box runs this far along the road past the first and last rail it crosses. */
  PAST_M: 4,
  /** The road's dip under the line, below the ground: with the deck, about 4.5 m clear under the box. */
  DIP_M: 2.5,
  /** Each ramp down, along the road. */
  RAMP_M: 25,
  /** Beside the road, a footpath this wide each side inside the walls. */
  SIDE_M: 0.8,
  /** The retaining walls' thickness, and the parapet along their top. */
  WALL_M: 0.35,
  PARAPET_M: 1,
  /** The deck carrying the tracks, under their ballast bed (which reaches this far below rail top). */
  DECK_M: 0.7,
  BALLAST_M: 0.8,
  /** Ways of one subway meeting end to end within this are joined. */
  JOIN_M: 1,
}

export interface Subway {
  /** The OSM ways it is made of. */
  ids: string[]
  name: string | null
  pedestrian: boolean
  /** The middle of the covered box, and the road's way through, a unit vector. */
  centre: XZ
  dir: XZ
  /** Half the covered box's length along the road, and the cut's half width inside its walls. */
  covered: number
  halfWidth: number
  /** The deck's top (under the ballast) and its underside. */
  deckTop: number
  deckBottom: number
}

interface Grid {
  crossings(p: XZ, q: XZ): { t: number; y: number }[]
}

/** Whether a road is a subway's: a tunnel, or a road a layer down. */
export const isUnder = (p: ContextProperties) => p.tunnel === 'yes' || Number(p.layer) < 0

/** The subways: every road tunnel crossing the rails, its ways joined end to end. */
export function findSubways(roads: ContextCollection, rails: Grid, projection: Projection, width: (p: ContextProperties) => number): Subway[] {
  const ways = roads.features.flatMap((f) =>
    f.geometry.type === 'LineString' && f.properties.highway && isUnder(f.properties)
      ? [{ p: f.properties, pts: f.geometry.coordinates.map((q) => projection.toScene([q[0], q[1]]) as XZ) }]
      : [],
  )
  // Chains of ways meeting end to end.
  const near = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]) < SUBWAY.JOIN_M
  const used = new Set<number>()
  const chains: { ps: ContextProperties[]; pts: XZ[] }[] = []
  for (let i = 0; i < ways.length; i++) {
    if (used.has(i)) continue
    used.add(i)
    const chain = { ps: [ways[i].p], pts: [...ways[i].pts] }
    for (let grew = true; grew; ) {
      grew = false
      for (let j = 0; j < ways.length; j++) {
        if (used.has(j)) continue
        const w = ways[j].pts
        const head = chain.pts[0]
        const tail = chain.pts[chain.pts.length - 1]
        let joined: XZ[] | null = null
        if (near(tail, w[0])) joined = [...chain.pts, ...w.slice(1)]
        else if (near(tail, w[w.length - 1])) joined = [...chain.pts, ...[...w].reverse().slice(1)]
        else if (near(head, w[w.length - 1])) joined = [...w, ...chain.pts.slice(1)]
        else if (near(head, w[0])) joined = [...[...w].reverse(), ...chain.pts.slice(1)]
        if (!joined) continue
        chain.pts = joined
        chain.ps.push(ways[j].p)
        used.add(j)
        grew = true
      }
    }
    chains.push(chain)
  }

  const out: Subway[] = []
  for (const { ps, pts } of chains) {
    const a = pts[0]
    const b = pts[pts.length - 1]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 1) continue
    const dir: XZ = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
    // Where it crosses the rails, along its way from a.
    const at: number[] = []
    let top = Infinity
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1]
      const q = pts[i]
      for (const c of rails.crossings(p, q)) {
        const x = p[0] + (q[0] - p[0]) * c.t
        const z = p[1] + (q[1] - p[1]) * c.t
        at.push((x - a[0]) * dir[0] + (z - a[1]) * dir[1])
        top = Math.min(top, c.y)
      }
    }
    if (!at.length) continue
    const from = Math.min(...at) - SUBWAY.PAST_M
    const to = Math.max(...at) + SUBWAY.PAST_M
    const mid = (from + to) / 2
    const deckTop = top - SUBWAY.BALLAST_M
    const pedestrian = ps.every((p) => ['pedestrian', 'footway', 'path', 'steps', 'cycleway'].includes(p.highway))
    out.push({
      ids: ps.map((p) => p.id),
      name: ps.find((p) => p.name)?.name ?? null,
      pedestrian,
      centre: [a[0] + dir[0] * mid, a[1] + dir[1] * mid],
      dir,
      covered: (to - from) / 2,
      halfWidth: Math.max(...ps.map(width)) / 2 + (pedestrian ? 0 : SUBWAY.SIDE_M),
      deckTop,
      deckBottom: deckTop - SUBWAY.DECK_M,
    })
  }
  return merged(out)
}

/**
 * Subways mapped twice over (two ways side by side whose cuts overlap, as at
 * Khar) are one cut, wide enough for both; two bores far enough apart for a
 * wall between them (Malad) stay two.
 */
function merged(subways: Subway[]): Subway[] {
  const out: Subway[] = []
  for (const s of subways) {
    const o = out.find((t) => {
      if (Math.abs(t.dir[0] * s.dir[0] + t.dir[1] * s.dir[1]) < 0.95) return false
      const { along, across } = inCut(t, ...s.centre)
      return Math.abs(across) < t.halfWidth + s.halfWidth && Math.abs(along) < t.covered + s.covered
    })
    if (!o) {
      out.push({ ...s })
      continue
    }
    const { along, across } = inCut(o, ...s.centre)
    // The union across and along, about the new middle.
    const lo = Math.min(-o.halfWidth, across - s.halfWidth)
    const hi = Math.max(o.halfWidth, across + s.halfWidth)
    const from = Math.min(-o.covered, along - s.covered)
    const to = Math.max(o.covered, along + s.covered)
    const mid = (lo + hi) / 2
    const midAlong = (from + to) / 2
    o.centre = [o.centre[0] + o.dir[0] * midAlong - o.dir[1] * mid, o.centre[1] + o.dir[1] * midAlong + o.dir[0] * mid]
    o.halfWidth = (hi - lo) / 2
    o.covered = (to - from) / 2
    o.ids = [...o.ids, ...s.ids]
    o.name = o.name ?? s.name
    o.pedestrian = o.pedestrian && s.pedestrian
    o.deckTop = Math.min(o.deckTop, s.deckTop)
    o.deckBottom = Math.min(o.deckBottom, s.deckBottom)
  }
  return out
}

/** A point's place in a subway's cut: along its road from the middle, and across. */
export function inCut(s: Subway, x: number, z: number): { along: number; across: number } {
  const dx = x - s.centre[0]
  const dz = z - s.centre[1]
  return { along: dx * s.dir[0] + dz * s.dir[1], across: -dx * s.dir[1] + dz * s.dir[0] }
}

/** Half the cut's length along its road: the covered box and a ramp each side. */
export const cutHalfLength = (s: Subway) => s.covered + SUBWAY.RAMP_M

/** How far below the ground the cut's floor is at `along`: the full dip under the box, easing to nothing up each ramp. */
export function dipAt(s: Subway, along: number): number {
  const t = Math.min(1, Math.max(0, (cutHalfLength(s) - Math.abs(along)) / SUBWAY.RAMP_M))
  return SUBWAY.DIP_M * t * t * (3 - 2 * t)
}

/** The floor of whichever cut holds (x, z), from the ground there; null outside every cut. */
export function subwayFloor(subways: Subway[], x: number, z: number, ground: number): number | null {
  for (const s of subways) {
    const { along, across } = inCut(s, x, z)
    if (Math.abs(along) <= cutHalfLength(s) && Math.abs(across) <= s.halfWidth + SUBWAY.WALL_M) return ground - dipAt(s, along)
  }
  return null
}

/** Whether (x, z) is under a subway's deck. */
export function underDeck(subways: Subway[], x: number, z: number): boolean {
  return subways.some((s) => {
    const { along, across } = inCut(s, x, z)
    return Math.abs(along) <= s.covered && Math.abs(across) <= s.halfWidth + SUBWAY.WALL_M
  })
}

/** The cuts for the terrain to drop its pixels over: centre, direction, half length and half width, outside the walls. */
export function subwayPits(subways: Subway[]): [number, number, number, number, number, number][] {
  return subways.map((s) => [s.centre[0], s.centre[1], s.dir[0], s.dir[1], cutHalfLength(s), s.halfWidth + SUBWAY.WALL_M])
}
