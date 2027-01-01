/**
 * Road subways under the railway (#122): the Khar subway, Milan Subway, the
 * Malad underpass and the rest OSM maps as a road `tunnel=yes` crossing the
 * rails. Each is a cut: the road dips under the line between retaining walls,
 * through a concrete box whose deck carries the tracks, and climbs back to
 * the ground on ramps either side. The terrain drops its pixels over the cut
 * (Terrain.tsx), the city lays the roads in it on its floor (city-geometry.ts),
 * and Subways.tsx draws the floor, walls and deck.
 */
import { clamp } from 'es-toolkit'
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

/**
 * The subways: every road tunnel crossing the rails, its ways joined end to
 * end; and every road at ground level passing under a rail OSM maps on a
 * bridge (`bridged`: the Andheri subway is a plain road under seven tracks
 * mapped as a bridge, with no tunnel of its own).
 */
export function findSubways(
  roads: ContextCollection,
  rails: Grid,
  projection: Projection,
  width: (p: ContextProperties) => number,
  bridged?: Grid,
): Subway[] {
  const toScene = (c: number[][]) => c.map((q) => projection.toScene([q[0], q[1]]) as XZ)
  const ways = roads.features.flatMap((f) =>
    f.geometry.type === 'LineString' && f.properties.highway && isUnder(f.properties) ? [{ p: f.properties, pts: toScene(f.geometry.coordinates) }] : [],
  )
  // Chains of ways meeting end to end.
  const near = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]) < SUBWAY.JOIN_M
  const used = new Set<number>()
  const chains: { ps: ContextProperties[]; pts: XZ[]; under: Grid | null }[] = []
  for (let i = 0; i < ways.length; i++) {
    if (used.has(i)) continue
    used.add(i)
    const chain = { ps: [ways[i].p], pts: [...ways[i].pts], under: null }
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
  // Roads on the ground under a railway bridge: the cut is found from where they pass under it.
  if (bridged)
    for (const f of roads.features) {
      const p = f.properties
      if (f.geometry.type !== 'LineString' || !p.highway || isUnder(p) || p.bridge === 'yes') continue
      chains.push({ ps: [p], pts: toScene(f.geometry.coordinates), under: bridged })
    }

  const out: Subway[] = []
  for (const { ps, pts: raw, under } of chains) {
    // Short enough for the rail grid, which looks around each segment's ends.
    const pts = densify(raw, SAMPLE_M)
    // Distance along the road to each point.
    const along = [0]
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    const crossingsOf = (grid: Grid) =>
      pts.slice(1).flatMap((q, k) => grid.crossings(pts[k], q).map((c) => ({ d: along[k] + (along[k + 1] - along[k]) * c.t, y: c.y, seg: k })))
    // Under a bridge first: most roads on the ground pass under none, and the
    // bridged rails are few, so they are dropped before the whole railway is asked.
    const b = under ? crossingsOf(under) : null
    if (b && !b.length) continue
    let hits = crossingsOf(rails)
    if (b) {
      // Only the rails beside the bridged ones it passes under: a long road may cross others far off.
      const lo = Math.min(...b.map((h) => h.d)) - BESIDE_M
      const hi = Math.max(...b.map((h) => h.d)) + BESIDE_M
      hits = hits.filter((h) => h.d >= lo && h.d <= hi)
    }
    if (!hits.length) continue
    const at = (d: number): XZ => {
      let k = 1
      while (k < pts.length - 1 && along[k] < d) k++
      const t = along[k] > along[k - 1] ? (d - along[k - 1]) / (along[k] - along[k - 1]) : 0
      return [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * t, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * t]
    }
    const first = hits.reduce((m, h) => (h.d < m.d ? h : m))
    const last = hits.reduce((m, h) => (h.d > m.d ? h : m))
    const p0 = at(first.d)
    const p1 = at(last.d)
    let span = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    // Its way through: from the first rail it crosses to the last, or the road's own way where it crosses one.
    let dir: XZ
    if (span > 1) dir = [(p1[0] - p0[0]) / span, (p1[1] - p0[1]) / span]
    else {
      const [a, b] = [pts[first.seg], pts[first.seg + 1]]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      dir = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
      span = 0
    }
    const deckTop = Math.min(...hits.map((h) => h.y)) - SUBWAY.BALLAST_M
    const pedestrian = ps.every((p) => ['pedestrian', 'footway', 'path', 'steps', 'cycleway'].includes(p.highway))
    out.push({
      ids: ps.map((p) => p.id),
      name: ps.find((p) => p.name)?.name ?? null,
      pedestrian,
      centre: [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2],
      dir,
      covered: span / 2 + SUBWAY.PAST_M,
      halfWidth: Math.max(...ps.map(width)) / 2 + (pedestrian ? 0 : SUBWAY.SIDE_M),
      deckTop,
      deckBottom: deckTop - SUBWAY.DECK_M,
    })
  }
  return merged(out)
}

/** Roads are resampled to this before looking for the rails they cross. */
const SAMPLE_M = 20

function densify(pts: XZ[], step: number): XZ[] {
  const out: XZ[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

/** Under a railway bridge, the rails within this of the bridged ones (along the road) are the subway's too. */
const BESIDE_M = 30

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
  const t = clamp((cutHalfLength(s) - Math.abs(along)) / SUBWAY.RAMP_M, 0, 1)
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

/** Whether a railway bridge's way passes over a subway's box: the box's deck carries the tracks there, so the bridge kit leaves it out. */
export function overSubway(subways: Subway[], ways: XZ[][]): boolean {
  for (const way of ways)
    for (let i = 1; i < way.length; i++) {
      const [a, b] = [way[i - 1], way[i]]
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2))
      for (let k = 0; k <= n; k++) if (underDeck(subways, a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n)) return true
    }
  return false
}

/** The cuts for the terrain to drop its pixels over: centre, direction, half length and half width, outside the walls. */
export function subwayPits(subways: Subway[]): [number, number, number, number, number, number][] {
  return subways.map((s) => [s.centre[0], s.centre[1], s.dir[0], s.dir[1], cutHalfLength(s), s.halfWidth + SUBWAY.WALL_M])
}
