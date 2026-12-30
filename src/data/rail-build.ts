/**
 * Every rail of the railway, built from OSM's centrelines so that the joins
 * meet exactly (#70). Pure geometry, no three.js; run by `pnpm bake:rails`.
 *
 * 1. Routes. The OSM ways are joined into routes, each one continuous track:
 *    at a turnout the two most nearly opposite branches carry on as one route
 *    (the through road), the third starts or ends there (the diverging road);
 *    at a crossing each pair carries on.
 * 2. Smoothing. OSM draws a track as chords; each route is rounded (Chaikin
 *    corner-cutting), and a diverging road leaves its through road tangent
 *    to it, on a lead curve, as a turnout's road does.
 * 3. Rails, both of every route, a gauge apart; the switch blades at a toe
 *    set as a switch lies (the straight blade closed against its stock rail,
 *    the curved one open).
 * 4. Crossings, as the track kit builds them (scripts/track/kit.py): where two
 *    rails cross, the rays on each other's field side run to the point (a
 *    nose, or an obtuse crossing's knuckle), the other two stop a flangeway
 *    short; at an acute crossing those bend into wing rails, with a check rail
 *    opposite on each road's other rail.
 * 5. Sleepers stay with the sim, which lays them per route; through a turnout
 *    the through road's sleepers are lengthened under both roads (`zones`)
 *    and the diverging road's own are left out (`skip`).
 */

import { clamp } from 'es-toolkit'

export type P = [number, number]

export interface Way {
  /** Vertices in scene metres (x, z), as OSM has them. */
  points: P[]
  service?: string
  /** OSM's layer (a bridge 1 and up): rails on different layers pass over each other, and do not cross. */
  layer?: number
}

export interface RailProfile {
  gauge: number
  /** Half the rail head's width. */
  headHalf: number
  flangeway: number
}

export interface TurnoutZone {
  /** Along the through route, where the toe is and which way the roads part (+1 up its arc). */
  s0: number
  dir: 1 | -1
  /** The diverging road's centre, right of the through road (+) or left, every metre from the toe. */
  lateral: number[]
}

export interface BuiltRoute {
  points: P[]
  service?: string
  /** Lengths along it where a turnout's long sleepers carry another road. */
  zones: TurnoutZone[]
  /** Arc ranges where its own sleepers are left out, under another road's. */
  skip: [number, number][]
}

export interface Built {
  routes: BuiltRoute[]
  /** Every rail piece: running rails cut at crossings, wings, check rails. */
  rails: P[][]
  /** Turnouts: the toe, the through road's heading there, and the side it diverges to. */
  turnouts: { x: number; z: number; heading: P; side: 1 | -1; n: 8.5 | 12 }[]
  /** Siding ends: where the track stops and the heading into the stop. */
  buffers: { x: number; z: number; heading: P }[]
  /** Crossings, for checking: where two rails cross and whether acute. */
  crossings: { x: number; z: number; acute: boolean; routes: [number, number]; sin: number }[]
  /** Per turnout, the routes it joins (for checking). */
  toeInfo?: { through: number; div: number; toe: P }[]
}

const NODE_CM = 100
/** Direction of a branch measured this far along it. */
const BRANCH_DIR_M = 15
/** Flatter than this is a 1 in 12, steeper a 1 in 8.5. */
const TURNOUT_12_MAX = (5.6 * Math.PI) / 180
/**
 * A lead curve's radius (centre line), as published for Indian broad gauge
 * (scripts/track/layout.json): the diverging road is a circular arc of it,
 * tangent to the through road at the toe and to OSM's diverging line beyond.
 */
const LEAD_R = { 12: 485, 8.5: 232.3 } as const
/** Switch blades' length. */
const SWITCH_M = { 12: 10.1, 8.5: 6.4 } as const
const CLOSED_BLADE_M = 0.07
const OPEN_BLADE_M = 0.16
/** Flatter than this (about 1 in 25) two rails are not crossing but running together. */
const MIN_CROSSING_SIN = 0.04
const WING_M = 3
const CHECK_M = 4
const CHECK_FLARE_M = 0.06
/** Roads this far apart (centres) are laid on sleepers of their own. */
const OWN_SLEEPERS_M = 3.4
/** Points no further apart than this, before the rails are offset. */
const RESAMPLE_M = 2
/** Longest segment smoothed as it is (see densify). */
const SMOOTH_SEG_M = 40
const BUFFER_SERVICES = new Set(['siding', 'yard', 'spur'])

// ---------------------------------------------------------------- geometry

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]]
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1]
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1])
const unit = (a: P): P => {
  const l = Math.hypot(a[0], a[1]) || 1
  return [a[0] / l, a[1] / l]
}
/** Right of a heading, seen from above (x right, z down the screen). */
export const right = (t: P): P => [-t[1], t[0]]

export function cumulative(path: P[]): number[] {
  const c = [0]
  for (let i = 1; i < path.length; i++) c.push(c[i - 1] + dist(path[i - 1], path[i]))
  return c
}

/** Point and unit tangent at arc length s. */
export function at(path: P[], cum: number[], s: number): { p: P; t: P } {
  const n = path.length
  if (n < 2) return { p: path[0], t: [0, 1] }
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= s) lo = mid
    else hi = mid
  }
  const d = cum[hi] - cum[lo] || 1e-9
  const u = clamp((s - cum[lo]) / d, 0, 1)
  const a = path[lo]
  const b = path[hi]
  return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], t: unit(sub(b, a)) }
}

/** The part of a path between arc lengths s0 and s1, with exact ends. */
export function slice(path: P[], cum: number[], s0: number, s1: number): P[] {
  if (s1 <= s0) return []
  const out: P[] = [at(path, cum, s0).p]
  for (let i = 0; i < path.length; i++) if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) out.push(path[i])
  out.push(at(path, cum, s1).p)
  return out
}

/** Nearest point's arc length and signed lateral (right +). */
export function project(path: P[], cum: number[], q: P): { s: number; lateral: number; d: number } {
  let best = { s: 0, lateral: 0, d: Infinity }
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const ab = sub(path[i], a)
    const l2 = dot(ab, ab) || 1e-12
    const u = clamp(dot(sub(q, a), ab) / l2, 0, 1)
    const p: P = [a[0] + ab[0] * u, a[1] + ab[1] * u]
    const d = dist(p, q)
    if (d < best.d) best = { s: cum[i - 1] + u * Math.sqrt(l2), lateral: dot(sub(q, p), right(unit(ab))), d }
  }
  return best
}

/** A path moved d to its right (negative: left), each point along its own normal. */
export function offset(path: P[], d: number): P[] {
  return path.map((p, i) => {
    const t = unit(sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)]))
    const r = right(t)
    return [p[0] + r[0] * d, p[1] + r[1] * d]
  })
}

function resample(path: P[], step: number): P[] {
  const out: P[] = [path[0]]
  for (let i = 1; i < path.length; i++) {
    const n = Math.max(1, Math.ceil(dist(path[i - 1], path[i]) / step))
    for (let k = 1; k <= n; k++)
      out.push([path[i - 1][0] + ((path[i][0] - path[i - 1][0]) * k) / n, path[i - 1][1] + ((path[i][1] - path[i - 1][1]) * k) / n])
  }
  return out
}

/**
 * OSM's points kept, and a point added every SMOOTH_SEG_M between them: Chaikin
 * cuts a quarter of a segment at each corner, which on a sparsely mapped main
 * line (a node every 300 m) pulls the track metres inside OSM's.
 */
function densify(path: P[], maxM: number): P[] {
  const out: P[] = [path[0]]
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]]
    const n = Math.ceil(dist(a, b) / maxM)
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

/** Corner-cut (Chaikin), ends kept where they are. */
function chaikin(path: P[], rounds: number): P[] {
  let p = path
  for (let r = 0; r < rounds && p.length > 2; r++) {
    const out: P[] = [p[0]]
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b] = [p[i], p[i + 1]]
      if (i > 0) out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
      if (i < p.length - 2) out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    out.push(p[p.length - 1])
    p = out
  }
  return p
}

/** Drop points within tol of the chord between their neighbours (segments kept under maxM). */
export function simplify(path: P[], tol = 0.003, maxM = 8): P[] {
  if (path.length < 3) return path
  const out: P[] = [path[0]]
  for (let i = 1; i < path.length - 1; i++) {
    const a = out[out.length - 1]
    const b = path[i + 1]
    const ab = sub(b, a)
    const n = Math.hypot(ab[0], ab[1]) || 1e-9
    const off = Math.abs((path[i][0] - a[0]) * ab[1] - (path[i][1] - a[1]) * ab[0]) / n
    if (off > tol || n > maxM) out.push(path[i])
  }
  out.push(path[path.length - 1])
  return out
}

/** A cubic from a (tangent ta) to b (tangent tb), each tangent scaled by the chord. */
function hermite(a: P, ta: P, b: P, tb: P, step = 0.5): P[] {
  const L = dist(a, b)
  const n = Math.max(2, Math.ceil(L / step))
  const out: P[] = []
  for (let k = 0; k <= n; k++) {
    const t = k / n
    const h00 = 2 * t ** 3 - 3 * t ** 2 + 1
    const h10 = t ** 3 - 2 * t ** 2 + t
    const h01 = -2 * t ** 3 + 3 * t ** 2
    const h11 = t ** 3 - t ** 2
    out.push([
      h00 * a[0] + h10 * ta[0] * L + h01 * b[0] + h11 * tb[0] * L,
      h00 * a[1] + h10 * ta[1] * L + h01 * b[1] + h11 * tb[1] * L,
    ])
  }
  return out
}

/** Every crossing between segments of different rails: (rail, arc, rail, arc, sin). */
function crossingsAmong(rails: { path: P[]; cum: number[]; route: number }[], cell = 6) {
  const grid = new Map<string, [number, number][]>()
  rails.forEach((r, i) => {
    for (let k = 1; k < r.path.length; k++) {
      const [a, b] = [r.path[k - 1], r.path[k]]
      const x0 = Math.floor(Math.min(a[0], b[0]) / cell)
      const x1 = Math.floor(Math.max(a[0], b[0]) / cell)
      const z0 = Math.floor(Math.min(a[1], b[1]) / cell)
      const z1 = Math.floor(Math.max(a[1], b[1]) / cell)
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const key = `${x},${z}`
          const list = grid.get(key)
          if (list) list.push([i, k])
          else grid.set(key, [[i, k]])
        }
    }
  })
  const seen = new Set<string>()
  const out: [number, number, number, number, number][] = []
  for (const list of grid.values())
    for (let m = 0; m < list.length; m++)
      for (let n = m + 1; n < list.length; n++) {
        let [i, k] = list[m]
        let [j, l] = list[n]
        if (rails[i].route === rails[j].route) continue
        if (i > j) [i, k, j, l] = [j, l, i, k]
        const id = `${i},${k},${j},${l}`
        if (seen.has(id)) continue
        seen.add(id)
        const [a, b] = [rails[i].path[k - 1], rails[i].path[k]]
        const [c, d] = [rails[j].path[l - 1], rails[j].path[l]]
        const r = sub(b, a)
        const s = sub(d, c)
        const den = r[0] * s[1] - r[1] * s[0]
        if (Math.abs(den) < 1e-12) continue
        const ca = sub(c, a)
        const t = (ca[0] * s[1] - ca[1] * s[0]) / den
        const u = (ca[0] * r[1] - ca[1] * r[0]) / den
        if (t < 0 || t >= 1 || u < 0 || u >= 1) continue
        const lr = Math.hypot(r[0], r[1])
        const ls = Math.hypot(s[0], s[1])
        out.push([i, rails[i].cum[k - 1] + t * lr, j, rails[j].cum[l - 1] + u * ls, Math.abs(den) / (lr * ls)])
      }
  return out
}

// ---------------------------------------------------------------- the build

interface Branch {
  way: number
  at: number
  step: 1 | -1
}

/** Where else the railway ends: OSM's own buffer stops, and the platforms a terminal road runs into. */
export interface Ends {
  /** OSM's railway=buffer_stop points. */
  stops?: P[]
  /** Platform outlines. */
  platforms?: P[][]
}

/** An OSM buffer stop this close to a dead end is that end's. */
const STOP_AT_END_M = 6
/** A dead end this close to a platform is a terminal road's. */
const END_BY_PLATFORM_M = 12
/**
 * Another track's end this close ahead, in line (within GAP_ACROSS_M of the
 * dead end's heading), is a gap in the map, not the railway ending. One
 * beside it is the next road of a terminus (Churchgate's end 12 m apart).
 */
const GAP_END_M = 15
const GAP_ACROSS_M = 3

function nearRing(q: P, rings: P[][], m: number): boolean {
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const ex = b[0] - a[0]
      const ez = b[1] - a[1]
      const l2 = ex * ex + ez * ez || 1
      const t = clamp(((q[0] - a[0]) * ex + (q[1] - a[1]) * ez) / l2, 0, 1)
      if (Math.hypot(q[0] - a[0] - ex * t, q[1] - a[1] - ez * t) < m) return true
    }
  return false
}

/** How near an added rail's end must lie to the line it joins. */
const ADDED_SNAP_M = 0.5

/**
 * The ways with rails of our own laid in (src/data/added-rails.ts): each end
 * put onto the nearest running line within ADDED_SNAP_M as a vertex of it,
 * so the build joins them there as it joins OSM's own, with a turnout.
 */
export function withAddedRails(ways: Way[], added: { points: P[]; service: string; ontoSidings?: boolean }[]): Way[] {
  const out = ways.map((w) => ({ ...w, points: w.points.slice() }))
  for (const rail of added) {
    const ends = [rail.points[0], rail.points[rail.points.length - 1]].map((q) => {
      let best: { way: number; at: number; p: P; d: number } | null = null
      for (let way = 0; way < out.length; way++) {
        const w = out[way]
        if (w.service && !rail.ontoSidings) continue
        for (let i = 1; i < w.points.length; i++) {
          const a = w.points[i - 1], b = w.points[i]
          const ab = sub(b, a)
          const t = clamp(dot(sub(q, a), ab) / dot(ab, ab), 0, 1)
          const p: P = [a[0] + ab[0] * t, a[1] + ab[1] * t]
          const d = dist(p, q)
          if (!best || d < best.d) best = { way, at: i, p, d }
        }
      }
      if (!best || best.d > ADDED_SNAP_M) throw new Error(`an added rail's end, at ${q.map((v) => v.toFixed(1))}, is on no running line`)
      const { way, at, p } = best
      const pts = out[way].points
      if (dist(pts[at - 1], p) > 0.01 && dist(pts[at], p) > 0.01) pts.splice(at, 0, p)
      return dist(pts[at - 1], p) <= 0.01 ? pts[at - 1] : pts[at]
    })
    out.push({ points: [ends[0], ...rail.points.slice(1, -1), ends[1]], service: rail.service })
  }
  return out
}

/** How far apart the two buffer stops of a cut stand, in metres. */
export const CUT_GAP_M = 20

/**
 * The ways with OSM's rails cut where the real track ends (src/data/added-rails.ts'
 * CUT_RAILS): the way passing within ADDED_SNAP_M of each point split there,
 * `CUT_GAP_M` dropped beyond it, and a buffer stop at each new end (`stops`).
 */
export function withCuts(ways: Way[], cuts: P[]): { ways: Way[]; stops: P[] } {
  let out = ways.map((w) => ({ ...w, points: w.points.slice() }))
  const stops: P[] = []
  for (const q of cuts) {
    let best: { way: number; at: number; t: number; d: number } | null = null
    out.forEach((w, way) => {
      for (let i = 1; i < w.points.length; i++) {
        const a = w.points[i - 1], ab = sub(w.points[i], a)
        const t = clamp(dot(sub(q, a), ab) / dot(ab, ab), 0, 1)
        const d = dist([a[0] + ab[0] * t, a[1] + ab[1] * t], q)
        if (!best || d < best.d) best = { way, at: i, t, d }
      }
    })
    const hit = best as { way: number; at: number; t: number; d: number } | null
    if (!hit || hit.d > ADDED_SNAP_M) throw new Error(`a cut, at ${q.map((v) => v.toFixed(1))}, is on no rail`)
    const pts = out[hit.way].points
    // Arc length along the way to each vertex, and the point at a given arc length.
    const arc = [0]
    for (let i = 1; i < pts.length; i++) arc.push(arc[i - 1] + dist(pts[i - 1], pts[i]))
    const s0 = arc[hit.at - 1] + hit.t * (arc[hit.at] - arc[hit.at - 1])
    const s1 = Math.min(arc[arc.length - 1], s0 + CUT_GAP_M)
    const pointAt = (s: number): P => {
      const i = Math.max(1, arc.findIndex((v) => v >= s))
      const f = (s - arc[i - 1]) / (arc[i] - arc[i - 1] || 1)
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]
    }
    const before = [...pts.filter((_, i) => arc[i] < s0 - 0.01), pointAt(s0)]
    const after = [pointAt(s1), ...pts.filter((_, i) => arc[i] > s1 + 0.01)]
    const pieces = [before, after].filter((p) => p.length >= 2).map((points) => ({ ...out[hit.way], points }))
    out = [...out.slice(0, hit.way), ...pieces, ...out.slice(hit.way + 1)]
    stops.push(pointAt(s0), pointAt(s1))
  }
  return { ways: out, stops }
}

/** A route's layer at X: its OSM segment's nearest X. */
function layerAt(route: { points: P[]; layers: number[] }, X: P): number {
  if (!route.layers.some((l) => l !== 0)) return 0
  let best = Infinity
  let layer = 0
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1]
    const ab = sub(route.points[i], a)
    const t = clamp(dot(sub(X, a), ab) / (dot(ab, ab) || 1), 0, 1)
    const d = dist(X, [a[0] + ab[0] * t, a[1] + ab[1] * t])
    if (d < best) [best, layer] = [d, route.layers[i - 1]]
  }
  return layer
}

export function buildRails(ways: Way[], profile: RailProfile, ends: Ends = {}): Built {
  const G = profile.gauge
  const key = (p: P) => `${Math.round(p[0] * NODE_CM)},${Math.round(p[1] * NODE_CM)}`
  const bid = (b: Branch) => `${b.way}:${b.at}:${b.step}`

  // 1. The graph: every vertex and the branches leaving it.
  const branches = new Map<string, Branch[]>()
  const nodeAt = new Map<string, P>()
  ways.forEach((w, way) =>
    w.points.forEach((p, at) => {
      const k = key(p)
      nodeAt.set(k, p)
      const list = branches.get(k) ?? []
      if (at > 0) list.push({ way, at, step: -1 })
      if (at < w.points.length - 1) list.push({ way, at, step: 1 })
      branches.set(k, list)
    }),
  )
  const walkDir = (from: P, b: Branch): P => {
    const pts = ways[b.way].points
    let i = b.at
    let m = 0
    while (i + b.step >= 0 && i + b.step < pts.length && m < BRANCH_DIR_M) {
      m += dist(pts[i], pts[i + b.step])
      i += b.step
    }
    return unit(sub(pts[i], from))
  }

  // Pair the branches at each vertex: each with the one most nearly opposite it.
  const pair = new Map<string, Branch>()
  const turnoutAt = new Map<string, { through: [Branch, Branch]; diverging: Branch; heel: P; alpha: number }>()
  for (const [k, bs] of branches) {
    if (bs.length < 2) continue
    if (bs.length === 2) {
      pair.set(bid(bs[0]), bs[1])
      pair.set(bid(bs[1]), bs[0])
      continue
    }
    const at = nodeAt.get(k)!
    const dirs = bs.map((b) => walkDir(at, b))
    const free = new Set(bs.map((_, i) => i))
    const pairs: [number, number][] = []
    while (free.size >= 2) {
      let best: [number, number, number] | null = null
      for (const i of free) for (const j of free) if (i < j && (!best || dot(dirs[i], dirs[j]) < best[2])) best = [i, j, dot(dirs[i], dirs[j])]
      if (!best || best[2] > -0.85) break // nothing left runs on through
      pairs.push([best[0], best[1]])
      free.delete(best[0])
      free.delete(best[1])
    }
    for (const [i, j] of pairs) {
      pair.set(bid(bs[i]), bs[j])
      pair.set(bid(bs[j]), bs[i])
    }
    if (bs.length === 3 && pairs.length === 1) {
      const [i, j] = pairs[0]
      const d = [...free][0]
      const heelIdx = dot(dirs[i], dirs[d]) > dot(dirs[j], dirs[d]) ? i : j
      turnoutAt.set(k, {
        through: [bs[i], bs[j]],
        diverging: bs[d],
        heel: dirs[heelIdx],
        alpha: Math.acos(Math.min(1, dot(dirs[heelIdx], dirs[d]))),
      })
    }
  }

  // Routes: walk from every branch with no pair, then round whatever loops remain.
  const used = new Set<string>()
  const routes: { points: P[]; layers: number[]; service?: string; nodes: Map<string, number>; startKey: string; endKey: string }[] = []
  const walkRoute = (b0: Branch) => {
    const points: P[] = []
    // Each segment's layer: layers[i] for points[i] to points[i + 1].
    const layers: number[] = []
    const nodes = new Map<string, number>()
    let b: Branch | undefined = b0
    const startKey = key(ways[b0.way].points[b0.at])
    let endKey = startKey
    while (b && !used.has(bid(b))) {
      used.add(bid(b))
      const pts = ways[b.way].points
      const from = pts[b.at]
      if (!points.length) points.push(from)
      const toAt = b.at + b.step
      const to = pts[toAt]
      const back: Branch = { way: b.way, at: toAt, step: (-b.step) as 1 | -1 }
      used.add(bid(back))
      points.push(to)
      layers.push(ways[b.way].layer ?? 0)
      endKey = key(to)
      if ((branches.get(endKey)?.length ?? 0) > 2) nodes.set(endKey, points.length - 1)
      b = pair.get(bid(back))
    }
    if (points.length > 1) routes.push({ points, layers, service: ways[b0.way].service, nodes, startKey, endKey })
  }
  for (const bs of branches.values()) for (const b of bs) if (!pair.has(bid(b)) && !used.has(bid(b))) walkRoute(b)
  for (const bs of branches.values()) for (const b of bs) if (!used.has(bid(b))) walkRoute(b)
  for (const r of routes) {
    const sk = (branches.get(r.startKey)?.length ?? 0) > 2
    if (sk) r.nodes.set(r.startKey, 0)
  }

  // 2. Round every route, then bend each diverging road onto its through road.
  const smooth = routes.map((r) => resample(chaikin(densify(r.points, SMOOTH_SEG_M), 3), RESAMPLE_M))
  const cums = smooth.map(cumulative)
  const turnouts: Built['turnouts'] = []
  type Toe = { through: number; s0: number; dir: 1 | -1; div: number; atStart: boolean; n: 8.5 | 12; side: 1 | -1; toe: P; heel: P }
  const toes: Toe[] = []
  const toeInfo: { through: number; div: number; toe: P }[] = []
  for (const [k, t] of turnoutAt) {
    const node = nodeAt.get(k)!
    const ri = routes.findIndex((r) => r.nodes.has(k) && r.startKey !== k && r.endKey !== k)
    const di = routes.findIndex((r) => (r.startKey === k || r.endKey === k) && r !== routes[ri])
    if (ri < 0 || di < 0) continue
    const n: 8.5 | 12 = t.alpha < TURNOUT_12_MAX ? 12 : 8.5
    // Where OSM's two lines meet, on the rounded through road, and its heading toward the heel.
    const pr = project(smooth[ri], cums[ri], node)
    const { t: tan } = at(smooth[ri], cums[ri], pr.s)
    const dir: 1 | -1 = dot(tan, t.heel) >= 0 ? 1 : -1
    const heel: P = [tan[0] * dir, tan[1] * dir]
    const atStart = routes[di].startKey === k
    let d = atStart ? smooth[di] : [...smooth[di]].reverse()
    let dc = cumulative(d)
    const total = dc[dc.length - 1]
    const lineDir = unit(sub(at(d, dc, Math.min(total, BRANCH_DIR_M)).p, d[0]))
    const alpha = Math.acos(Math.min(1, dot(heel, lineDir)))
    const side: 1 | -1 = dot(lineDir, right(heel)) > 0 ? 1 : -1
    // The arc fillets the two lines: it leaves the through road a tangent length
    // before they meet (the real toe) and joins the diverging line as far beyond.
    const R = LEAD_R[n]
    const throughLen = cums[ri][cums[ri].length - 1]
    let T = R * Math.tan(alpha / 2)
    T = Math.min(T, total * 0.45, dir > 0 ? pr.s : throughLen - pr.s)
    const s0 = pr.s - dir * T
    const toe = at(smooth[ri], cums[ri], s0).p
    if (alpha > 0.02 && T > 1) {
      // From the toe along the through road as it runs there (it may bend between
      // the toe and where OSM's lines meet), to the diverging line a tangent length
      // past the meeting point, along it: a cubic with chord-long tangents, which is
      // the circular fillet itself where the through road is straight.
      const t0 = at(smooth[ri], cums[ri], s0).t
      const startT: P = [t0[0] * dir, t0[1] * dir]
      const { p: end, t: endT } = at(d, dc, T)
      d = resample([...hermite(toe, startT, end, endT), ...d.filter((_, i) => dc[i] > T + 1e-6)], RESAMPLE_M)
      dc = cumulative(d)
    }
    smooth[di] = atStart ? d : [...d].reverse()
    cums[di] = cumulative(smooth[di])
    turnouts.push({ x: toe[0], z: toe[1], heading: heel, side, n })
    toeInfo.push({ through: ri, div: di, toe })
    toes.push({ through: ri, s0, dir, div: di, atStart, n, side, toe, heel })
  }

  // 3. Rails, both of every route; gauge side +1 is to the rail's right.
  type Rail = { path: P[]; cum: number[]; route: number; gauge: 1 | -1 }
  const rails: Rail[] = []
  smooth.forEach((path, route) => {
    for (const s of [-1, 1] as const) {
      const p = offset(path, (s * G) / 2)
      rails.push({ path: p, cum: cumulative(p), route, gauge: (-s) as 1 | -1 })
    }
  })
  const railOf = (route: number, side: 1 | -1) => rails[route * 2 + (side > 0 ? 1 : 0)]
  // Switch blades: the through road's rail on the turn side lies closed against the
  // curved stock rail; the diverging road's rail on the far side stands open.
  const blade = (r: Rail, s0: number, dir: 1 | -1, len: number, shift: number) => {
    r.path = r.path.map((p, i) => {
      const along = (r.cum[i] - s0) * dir
      if (along < 0 || along > len) return p
      const t = unit(sub(r.path[Math.min(r.path.length - 1, i + 1)], r.path[Math.max(0, i - 1)]))
      const g = right(t)
      const k = shift * (1 - along / len) * r.gauge
      return [p[0] + g[0] * k, p[1] + g[1] * k]
    })
    r.cum = cumulative(r.path)
  }
  for (const t of toes) {
    const sw = SWITCH_M[t.n]
    // Which of the through road's rails is on the turn side, in its own direction of travel.
    const turnSide = (t.side * t.dir) as 1 | -1
    blade(railOf(t.through, turnSide), t.s0, t.dir, sw, CLOSED_BLADE_M)
    const divLen = cums[t.div][cums[t.div].length - 1]
    const divSide = (t.atStart ? -t.side : t.side) as 1 | -1
    blade(railOf(t.div, divSide), t.atStart ? 0 : divLen, t.atStart ? 1 : -1, sw, OPEN_BLADE_M)
  }

  // 4. Crossings.
  const d = profile.flangeway + 2 * profile.headHalf
  type Ev = { s: number; f: 1 | -1; g: number; wing: P | null; gn: P }
  const events: Ev[][] = rails.map(() => [])
  const checks: { rail: number; s: number }[] = []
  const crossings: Built['crossings'] = []
  // A turnout's two roads cross only at its frog: where its switch blades leave
  // the stock rails, at the toe, they touch but do not cross.
  const atToe = (X: P, a: number, b: number) =>
    toes.some((t) => ((t.through === a && t.div === b) || (t.through === b && t.div === a)) && dist(t.toe, X) < SWITCH_M[t.n] + 1)
  for (const [i, si, j, sj, sin] of crossingsAmong(rails)) {
    if (sin < MIN_CROSSING_SIN) continue
    const { p: X, t: ti } = at(rails[i].path, rails[i].cum, si)
    if (atToe(X, rails[i].route, rails[j].route)) continue
    if (layerAt(routes[rails[i].route], X) !== layerAt(routes[rails[j].route], X)) continue // one passes over the other
    const { t: tj } = at(rails[j].path, rails[j].cum, sj)
    const gi = right(ti).map((v) => v * rails[i].gauge) as P
    const gj = right(tj).map((v) => v * rails[j].gauge) as P
    const fi: 1 | -1 = dot(ti, gj) < 0 ? 1 : -1
    const fj: 1 | -1 = dot(tj, gi) < 0 ? 1 : -1
    const ri: P = [ti[0] * fi, ti[1] * fi]
    const rj: P = [tj[0] * fj, tj[1] * fj]
    const acute = dot(ri, rj) > 0
    const g = Math.min(3, d / sin)
    events[i].push({ s: si, f: fi, g, wing: acute ? rj : null, gn: gj })
    events[j].push({ s: sj, f: fj, g, wing: acute ? ri : null, gn: gi })
    crossings.push({ x: X[0], z: X[1], acute, routes: [rails[i].route, rails[j].route], sin })
    if (acute)
      for (const k of [i, j]) {
        const partner = rails[k].route * 2 + (k % 2 ? 0 : 1)
        checks.push({ rail: partner, s: project(rails[partner].path, rails[partner].cum, X).s })
      }
  }
  const out: P[][] = []
  const flare = (k: P, w: P, gn: P, len: number): P => [k[0] + w[0] * len + gn[0] * CHECK_FLARE_M, k[1] + w[1] * len + gn[1] * CHECK_FLARE_M]
  rails.forEach((r, i) => {
    const total = r.cum[r.cum.length - 1]
    let start = 0
    let pre: P[] = []
    for (const e of events[i].sort((a, b) => a.s - b.s)) {
      const end = e.f > 0 ? e.s - e.g : e.s
      let post: P[] = []
      if (e.f > 0 && e.wing) {
        const k = at(r.path, r.cum, end).p
        const w = e.wing
        post = [
          [k[0] + w[0] * 0.5, k[1] + w[1] * 0.5],
          [k[0] + w[0] * (e.g + WING_M), k[1] + w[1] * (e.g + WING_M)],
          flare(k, w, e.gn, e.g + WING_M + 0.5),
        ]
      }
      const piece = [...pre, ...slice(r.path, r.cum, start, end), ...post]
      if (piece.length > 1 && end > start) out.push(piece)
      start = e.f > 0 ? e.s : e.s + e.g
      pre = []
      if (e.f < 0 && e.wing) {
        const k = at(r.path, r.cum, start).p
        const w = e.wing
        pre = [flare(k, w, e.gn, e.g + WING_M + 0.5), [k[0] + w[0] * (e.g + WING_M), k[1] + w[1] * (e.g + WING_M)], [k[0] + w[0] * 0.5, k[1] + w[1] * 0.5]]
      }
    }
    const last = [...pre, ...slice(r.path, r.cum, start, total)]
    if (last.length > 1 && total > start) out.push(last)
  })
  for (const c of checks) {
    const r = rails[c.rail]
    const total = r.cum[r.cum.length - 1]
    const s0 = Math.max(0, c.s - CHECK_M / 2)
    const s1 = Math.min(total, c.s + CHECK_M / 2)
    const core = offset(slice(r.path, r.cum, s0, s1), r.gauge * d)
    if (core.length < 2) continue
    const a = at(r.path, r.cum, s0)
    const b = at(r.path, r.cum, s1)
    const ga = right(a.t).map((v) => v * r.gauge) as P
    const gb = right(b.t).map((v) => v * r.gauge) as P
    out.push([
      [core[0][0] - a.t[0] * 0.6 + ga[0] * CHECK_FLARE_M, core[0][1] - a.t[1] * 0.6 + ga[1] * CHECK_FLARE_M],
      ...core,
      [core[core.length - 1][0] + b.t[0] * 0.6 + gb[0] * CHECK_FLARE_M, core[core.length - 1][1] + b.t[1] * 0.6 + gb[1] * CHECK_FLARE_M],
    ])
  }

  // 5. Sleepers through each turnout: the through road's carry both until the roads part.
  const built: BuiltRoute[] = smooth.map((points, i) => ({ points, service: routes[i].service, zones: [], skip: [] }))
  for (const t of toes) {
    const div = smooth[t.div]
    const dc = cums[t.div]
    const total = dc[dc.length - 1]
    const lateral: number[] = []
    let sep = 0
    for (let m = 0; m <= total; m += 1) {
      const q = at(div, dc, t.atStart ? m : total - m).p
      const pr = project(smooth[t.through], cums[t.through], q)
      if (Math.abs(pr.lateral) >= OWN_SLEEPERS_M) break
      sep = m
      const along = (pr.s - t.s0) * t.dir
      // Indexed by metre along the through road from the toe.
      const idx = Math.round(along)
      if (idx >= 0) lateral[idx] = pr.lateral
    }
    for (let k = 1; k < lateral.length; k++) if (lateral[k] === undefined) lateral[k] = lateral[k - 1] ?? 0
    if (lateral[0] === undefined) lateral[0] = 0
    built[t.through].zones.push({ s0: t.s0, dir: t.dir, lateral: lateral.map((v) => Math.round(v * 100) / 100) })
    built[t.div].skip.push(t.atStart ? [0, sep] : [total - sep, total])
  }

  // Buffer stops at dead ends: a siding's, yard's or spur's; where OSM maps
  // one; and where a running line ends beside a platform (a terminus, a bay),
  // unless another track starts just beyond (a gap in the map). Elsewhere a
  // dead end is where the map stops.
  const buffers: Built['buffers'] = []
  const deadEnds: { i: number; a: P; b: P }[] = []
  routes.forEach((r, i) => {
    for (const end of ['start', 'end'] as const) {
      const k = end === 'start' ? r.startKey : r.endKey
      if ((branches.get(k)?.length ?? 0) !== 1) continue
      const pts = smooth[i]
      const [a, b] = end === 'start' ? [pts[1], pts[0]] : [pts[pts.length - 2], pts[pts.length - 1]]
      deadEnds.push({ i, a, b })
    }
  })
  const stops = ends.stops ?? []
  const platforms = ends.platforms ?? []
  for (const { i, a, b } of deadEnds) {
    const siding = BUFFER_SERVICES.has(routes[i].service ?? '')
    const mapped = stops.some((q) => Math.hypot(q[0] - b[0], q[1] - b[1]) < STOP_AT_END_M)
    const terminal =
      nearRing(b, platforms, END_BY_PLATFORM_M) &&
      !deadEnds.some((e) => {
        if (e.b === b) return false
        const d = sub(e.b, b)
        const h = unit(sub(b, a))
        return Math.hypot(d[0], d[1]) < GAP_END_M && Math.abs(d[0] * h[1] - d[1] * h[0]) < GAP_ACROSS_M
      })
    if (siding || mapped || terminal) buffers.push({ x: b[0], z: b[1], heading: unit(sub(b, a)) })
  }

  return { routes: built, rails: out.map((r) => simplify(r)), turnouts, buffers, crossings, toeInfo }
}
