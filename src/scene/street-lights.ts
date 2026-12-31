/**
 * Where the city's street lights stand (#117), from its roads (city-geometry.ts):
 * a pole every so often along each road, spaced by its class; on a main road
 * one each side, staggered, and down the median of a wide one a pole with an
 * arm over each carriageway; on a lane one side only. Footways and the narrowest
 * lanes get none. A high mast stands beside each junction where main roads meet.
 * Every pole stands clear of the rails. The spacings come from the kit
 * (scripts/streetlights/layout.json's PLACE), so the sim reads them from kit.json.
 */
import { clamp } from 'es-toolkit'
import type { CityRoad } from './city-geometry'

type XZ = [number, number]

export interface StreetLightPlace {
  MAIN_STEP: number
  MINOR_STEP: number
  LANE_STEP: number
  /** At least this wide: a main road, both sides lit. */
  MAIN_WIDTH: number
  /** At least this wide: one side lit every MINOR_STEP; narrower, every LANE_STEP. */
  MINOR_WIDTH: number
  /** Narrower than this: no lights. */
  MIN_WIDTH: number
  /** A pole stands this far out beyond the road's edge. */
  KERB: number
  /** At least this wide: one double-armed pole down the middle instead. */
  MEDIAN_WIDTH: number
  /** Road ends this near one another are one junction. */
  JUNCTION_R: number
  /** A junction has a high mast where this many road ends meet ... */
  JUNCTION_ENDS: number
  /** ... at least two of them of this rank. */
  JUNCTION_RANK: number
  /** The mast stands this far off the junction's middle. */
  MAST_OUT: number
  /** No two masts nearer than this. */
  MAST_GAP: number
}

export type StreetLightKind = 'single' | 'double' | 'mast'

export interface StreetLight {
  kind: StreetLightKind
  x: number
  z: number
  /** The foot's height: the ground, or a bridge's deck. */
  y: number
  /** Which way its arm reaches, toward the road (the kit's +x), as an angle about +y from +x toward -z. */
  heading: number
}

/** No pole this near a rail. */
export const RAIL_CLEAR_M = 4

/** A stable fraction from a point, so a road's poles start at the same place each load. */
function phase(x: number, z: number): number {
  const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return h - Math.floor(h)
}

/** Along a road: the point at arc length s, its height, and its direction. */
function along(points: XZ[], ys: number[], cum: number[], s: number): { p: XZ; y: number; d: XZ } {
  let i = 1
  while (i < cum.length - 1 && cum[i] < s) i++
  const a = points[i - 1]
  const b = points[i]
  const len = cum[i] - cum[i - 1] || 1
  const t = clamp((s - cum[i - 1]) / len, 0, 1)
  return {
    p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    y: ys[i - 1] + (ys[i] - ys[i - 1]) * t,
    d: [(b[0] - a[0]) / len, (b[1] - a[1]) / len],
  }
}

/** A bridge's deck this high over the ground stands clear of the overhead wires, metres. */
export const DECK_OVER_WIRES_M = 6

/** The heading (about +y, from +x toward -z) of a direction in the ground plane. */
const headingOf = ([dx, dz]: XZ) => Math.atan2(-dz, dx)

/**
 * The poles along one road. `ground` gives the ground's height (a bridge's poles
 * stand on its deck instead), `railDistance` how near the nearest rail passes.
 */
export function roadLights(
  road: CityRoad,
  place: StreetLightPlace,
  ground: (x: number, z: number) => number,
  railDistance: (p: XZ) => number,
  out: StreetLight[] = [],
): StreetLight[] {
  const { points, ys, width, rank } = road
  if (rank === 0 || width < place.MIN_WIDTH || points.length < 2) return out
  const cum = [0]
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  const total = cum[cum.length - 1]
  const main = width >= place.MAIN_WIDTH
  const median = width >= place.MEDIAN_WIDTH
  const step = main ? place.MAIN_STEP : width >= place.MINOR_WIDTH ? place.MINOR_STEP : place.LANE_STEP
  const off = width / 2 + place.KERB
  let k = 0
  for (let s = phase(points[0][0], points[0][1]) * step; s < total; s += step, k++) {
    const { p, y, d } = along(points, ys, cum, s)
    // Left of the direction of travel: (dz, -dx) in x, z.
    const left: XZ = [d[1], -d[0]]
    const stand = (kind: StreetLightKind, at: XZ, toward: XZ) => {
      const foot = ground(at[0], at[1])
      // A deck standing clear over the wires carries its lamps across the rails, as the road bridges over the line do.
      const over = road.bridge && y - foot >= DECK_OVER_WIRES_M
      if (!over && railDistance(at) < RAIL_CLEAR_M) return
      out.push({ kind, x: at[0], z: at[1], y: road.bridge ? y : foot, heading: headingOf(toward) })
    }
    if (median) stand('double', p, left)
    else {
      // A main road both sides, staggered; any other its left side.
      const side = main && k % 2 === 1 ? -1 : 1
      stand('single', [p[0] + left[0] * off * side, p[1] + left[1] * off * side], [-left[0] * side, -left[1] * side])
    }
  }
  return out
}

/** High masts at the junctions where main roads meet, each beside its junction, away from the roads. */
export function junctionMasts(
  roads: CityRoad[],
  place: StreetLightPlace,
  ground: (x: number, z: number) => number,
  railDistance: (p: XZ) => number,
  out: StreetLight[] = [],
): StreetLight[] {
  // Every road end, with the way the road leaves it.
  const ends: { p: XZ; d: XZ; rank: number }[] = []
  for (const r of roads) {
    if (r.points.length < 2 || r.bridge) continue
    const n = r.points.length
    for (const [a, b] of [
      [r.points[0], r.points[1]],
      [r.points[n - 1], r.points[n - 2]],
    ]) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      ends.push({ p: a, d: [(b[0] - a[0]) / len, (b[1] - a[1]) / len], rank: r.rank })
    }
  }
  const used = new Set<number>()
  const masts: XZ[] = []
  for (let i = 0; i < ends.length; i++) {
    if (used.has(i)) continue
    const group = [i]
    for (let j = i + 1; j < ends.length; j++)
      if (!used.has(j) && Math.hypot(ends[j].p[0] - ends[i].p[0], ends[j].p[1] - ends[i].p[1]) <= place.JUNCTION_R) group.push(j)
    group.forEach((g) => used.add(g))
    if (group.length < place.JUNCTION_ENDS || group.filter((g) => ends[g].rank >= place.JUNCTION_RANK).length < 2) continue
    const mid: XZ = [0, 0]
    for (const g of group) {
      mid[0] += ends[g].p[0] / group.length
      mid[1] += ends[g].p[1] / group.length
    }
    // Off the middle in the widest gap between the roads leaving it.
    const angles = group.map((g) => Math.atan2(ends[g].d[1], ends[g].d[0])).sort((a, b) => a - b)
    let best = 0
    let at = 0
    for (let a = 0; a < angles.length; a++) {
      const next = a + 1 < angles.length ? angles[a + 1] : angles[0] + 2 * Math.PI
      if (next - angles[a] > best) {
        best = next - angles[a]
        at = angles[a] + best / 2
      }
    }
    const p: XZ = [mid[0] + Math.cos(at) * place.MAST_OUT, mid[1] + Math.sin(at) * place.MAST_OUT]
    if (masts.some((m) => Math.hypot(m[0] - p[0], m[1] - p[1]) < place.MAST_GAP)) continue
    if (railDistance(p) < RAIL_CLEAR_M) continue
    masts.push(p)
    out.push({ kind: 'mast', x: p[0], z: p[1], y: ground(p[0], p[1]), heading: headingOf([-Math.cos(at), -Math.sin(at)]) })
  }
  return out
}
