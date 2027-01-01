/**
 * Level crossings (#127): where a road crosses the Western line's tracks on
 * the level, as OSM maps them (`railway=level_crossing`, one node per track
 * the road crosses), and when each one's barriers are down.
 *
 * A crossing's nodes are gathered by the road they lie on into one site: the
 * road's line through them, every rail that line crosses, and the stretch of
 * road from the first rail to the last. The site is laid out from our own kit
 * (pnpm bake:crossing): a road slab level with the rail heads over the whole
 * stretch, each track's panels, a barrier each side BARRIER_OUT beyond the
 * outermost rail spanning the road, the road's warning lights beside each
 * barrier and a warning sign further back, and the gateman's lodge beside the
 * road. Every piece but the slab and the panels keeps RAIL_CLEAR from every
 * rail, or is left out.
 */
import { clamp } from 'es-toolkit'
import type { ContextCollection } from '../data/context'
import type { TrainState } from '../sim/types'
import { roadWidth } from './city-geometry'
import { RailIndex, type Pt } from './platform-layout'
import type { Projection } from './projection'

/** The level crossing kit's measurements the layout needs (public/models/crossing/kit.json). */
export interface CrossingKitInfo {
  gauge: number
  /** The road's ramps down to the ground: 1 in this. */
  rampGrade: number
  /** Half a track's panels across, from its centre. */
  panelHalf: number
  boom: { length: number; pivot: number }
  post: { w: number }
  lodge: { l: number; d: number }
  place: {
    BARRIER_OUT: number
    SIGN_BACK: number
    LODGE_OFF: number
    ROAD_W: number
    RAIL_CLEAR: number
    APPROACH_M: number
    APPROACH_S: number
    TAIL_M: number
    DWELL_M: number
    SWING_S: number
  }
}

/** A road from OSM, in scene metres, and its width. */
export interface RoadWay {
  points: Pt[]
  width: number
}

/** One piece of a crossing, in the sim's frame: yaw turns the piece's +x to the direction (cos yaw, -sin yaw). */
export interface CrossingPiece {
  piece: 'lc-road' | 'lc-ramp' | 'lc-panel' | 'lc-post' | 'lc-lights' | 'lc-sign' | 'lc-lodge'
  x: number
  z: number
  yaw: number
  /** Stretch along the piece's own x and its own y (Blender's; three's -z). */
  sx: number
  sy: number
  /** Stands at the rail heads' level at the site's middle, not on the ground. */
  onRails: boolean
}

/** A barrier: its post's place, which way its boom reaches, and how long. */
export interface Barrier {
  x: number
  z: number
  /** The boom reaches along (cos yaw, -sin yaw). */
  yaw: number
  /** The boom's stretch: the road's width over the kit's boom. */
  sx: number
}

export interface CrossingSite {
  id: string
  /** Middle of the stretch over the tracks. */
  x: number
  z: number
  /** Where along the corridor, metres from Churchgate. */
  chainageM: number
  /** The road's direction across the line. */
  road: Pt
  width: number
  pieces: CrossingPiece[]
  barriers: Barrier[]
  /** The warning lights' places, flashed while the barriers are down. */
  lights: Pt[]
}

const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1]
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
const along = (o: Pt, d: Pt, s: number): Pt => [o[0] + d[0] * s, o[1] + d[1] * s]
const unit = (v: Pt): Pt => {
  const l = Math.hypot(v[0], v[1]) || 1
  return [v[0] / l, v[1] / l]
}
/** The yaw that turns a piece's +x to v. */
const yawTo = (v: Pt) => Math.atan2(-v[1], v[0])

/** OSM's crossing nodes and its roads, in scene metres: what crossingSites reads. */
export function crossingInputs(crossings: ContextCollection, roads: ContextCollection, projection: Projection) {
  const points: { id: string; p: Pt }[] = []
  for (const f of crossings.features)
    if (f.geometry.type === 'Point') points.push({ id: String(f.properties.id), p: projection.toScene(f.geometry.coordinates as [number, number]) })
  const ways: RoadWay[] = []
  for (const f of roads.features) {
    if (f.properties.bridge && f.properties.bridge !== 'no') continue
    const g = f.geometry
    const runs = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []
    for (const run of runs) ways.push({ points: run.map((c) => projection.toScene(c as [number, number])), width: roadWidth(f.properties) })
  }
  return { points, roads: ways }
}

/** The rails' segments filed in 50 m cells by their boxes, each as [rail, index of its end]. */
class SegmentCells {
  private cells = new Map<number, [number, number][]>()
  private static M = 50
  constructor(rails: Pt[][]) {
    const M = SegmentCells.M
    rails.forEach((r, ri) => {
      for (let i = 1; i < r.length; i++) {
        const a = r[i - 1], b = r[i]
        for (let kx = Math.floor(Math.min(a[0], b[0]) / M); kx <= Math.floor(Math.max(a[0], b[0]) / M); kx++)
          for (let kz = Math.floor(Math.min(a[1], b[1]) / M); kz <= Math.floor(Math.max(a[1], b[1]) / M); kz++) {
            const k = cellKey(kx, kz)
            const list = this.cells.get(k)
            if (list) list.push([ri, i])
            else this.cells.set(k, [[ri, i]])
          }
      }
    })
  }
  /** Every segment filed within `reach` of p, once each, in the rails' order. */
  near(p: Pt, reach: number): [number, number][] {
    const M = SegmentCells.M
    const seen = new Set<[number, number]>()
    for (let kx = Math.floor((p[0] - reach) / M); kx <= Math.floor((p[0] + reach) / M); kx++)
      for (let kz = Math.floor((p[1] - reach) / M); kz <= Math.floor((p[1] + reach) / M); kz++)
        for (const s of this.cells.get(cellKey(kx, kz)) ?? []) seen.add(s)
    return [...seen].sort((u, v) => u[0] - v[0] || u[1] - v[1])
  }
}

/** Where segment a–b crosses the line o + t·d, as t and the segment's direction, if it does. */
function crossLine(o: Pt, d: Pt, a: Pt, b: Pt): { t: number; dir: Pt } | null {
  const n: Pt = [-d[1], d[0]]
  const sa = dot(sub(a, o), n)
  const sb = dot(sub(b, o), n)
  if (sa === sb || sa * sb > 0) return null
  const p = along(a, sub(b, a), sa / (sa - sb))
  return { t: dot(sub(p, o), d), dir: unit(sub(b, a)) }
}

/** The road's direction at p: of the road with a vertex nearest p (within 3 m), and its width. */
/** Each road vertex filed in a 10 m cell, as [road, index], made once per set of roads. */
const vertexCells = new WeakMap<RoadWay[], Map<number, [number, number][]>>()
const VERTEX_CELL_M = 10
const cellKey = (kx: number, kz: number) => (kx + 0x80000) * 0x100000 + (kz + 0x80000)

function roadAt(p: Pt, roads: RoadWay[]): { dir: Pt; width: number } | null {
  let cells = vertexCells.get(roads)
  if (!cells) {
    const made = new Map<number, [number, number][]>()
    roads.forEach((r, ri) =>
      r.points.forEach(([x, z], i) => {
        const k = cellKey(Math.floor(x / VERTEX_CELL_M), Math.floor(z / VERTEX_CELL_M))
        const list = made.get(k)
        if (list) list.push([ri, i])
        else made.set(k, [[ri, i]])
      }),
    )
    vertexCells.set(roads, (cells = made))
  }
  // The vertices within 3 m, in the roads' order, so the nearest (the first of equals) is as a scan of all would find.
  const near: [number, number][] = []
  for (let kx = Math.floor((p[0] - 3) / VERTEX_CELL_M); kx <= Math.floor((p[0] + 3) / VERTEX_CELL_M); kx++)
    for (let kz = Math.floor((p[1] - 3) / VERTEX_CELL_M); kz <= Math.floor((p[1] + 3) / VERTEX_CELL_M); kz++) near.push(...(cells.get(cellKey(kx, kz)) ?? []))
  near.sort((u, v) => u[0] - v[0] || u[1] - v[1])
  let best: { dir: Pt; width: number; d: number } | null = null
  for (const [ri, i] of near) {
    const r = roads[ri]
    const d = Math.hypot(r.points[i][0] - p[0], r.points[i][1] - p[1])
    if (d > 3 || (best && d >= best.d)) continue
    const a = r.points[Math.max(0, i - 1)]
    const b = r.points[Math.min(r.points.length - 1, i + 1)]
    if (a === b) continue
    best = { dir: unit(sub(b, a)), width: r.width, d }
  }
  return best
}

/**
 * The level crossings on the line: OSM's crossing nodes `points`, kept where
 * one lies on a rail and `locate` puts it within the corridor, gathered into
 * sites and laid out. None south of `fromM` (the caller passes Virar's
 * chainage): Churchgate to Virar has no level crossings left, the roads
 * crossing it on bridges and in subways; the nodes OSM still maps there sit
 * on yards and sidings, or are stale.
 */
export function crossingSites(
  points: { id: string; p: Pt }[],
  rails: Pt[][],
  roads: RoadWay[],
  kit: CrossingKitInfo,
  locate: (x: number, z: number) => { chainageM: number; lateralM: number } | null,
  fromM = -Infinity,
): CrossingSite[] {
  const P = kit.place
  const index = new RailIndex(rails)
  const segments = new SegmentCells(rails)
  const near = points.filter(({ p }) => {
    const at = locate(p[0], p[1])
    return index.nearest(p) < 2 && !!at && Math.abs(at.lateralM) < 80 && at.chainageM >= fromM
  })
  // Gather the nodes into sites: those within 40 m of each other.
  const groups: { id: string; p: Pt }[][] = []
  for (const n of near) {
    const g = groups.find((g) => g.some((m) => Math.hypot(m.p[0] - n.p[0], m.p[1] - n.p[1]) < 40))
    if (g) g.push(n)
    else groups.push([n])
  }
  const out: CrossingSite[] = []
  for (const g of groups) {
    const c: Pt = [g.reduce((s, n) => s + n.p[0], 0) / g.length, g.reduce((s, n) => s + n.p[1], 0) / g.length]
    const road = g.map((n) => roadAt(n.p, roads)).find((r) => r) ?? null
    // Without a road, square across the nearest rail.
    let dir: Pt
    if (road) dir = road.dir
    else {
      const hit = rails.flatMap((r) => r.slice(1).map((b, i) => ({ a: r[i], b }))).reduce<{ a: Pt; b: Pt; d: number } | null>((best, s) => {
        const d = Math.hypot((s.a[0] + s.b[0]) / 2 - c[0], (s.a[1] + s.b[1]) / 2 - c[1])
        return !best || d < best.d ? { ...s, d } : best
      }, null)
      if (!hit) continue
      const t = unit(sub(hit.b, hit.a))
      dir = [-t[1], t[0]]
    }
    const width = clamp(road?.width ?? P.ROAD_W, 4, 12)
    // Every rail the road's line crosses between the site's first node and its last (OSM puts one on each rail it crosses).
    const ts = g.map((n) => dot(sub(n.p, c), dir))
    const lo = Math.min(...ts) - 3
    const hi = Math.max(...ts) + 3
    const hits: { t: number; dir: Pt }[] = []
    // A hit is within max(|lo|, |hi|) of c, so only the segments filed near c can make one; taken in the rails' order.
    for (const [r, i] of segments.near(c, Math.max(Math.abs(lo), Math.abs(hi)))) {
      const h = crossLine(c, dir, rails[r][i - 1], rails[r][i])
      if (h && h.t >= lo && h.t <= hi && !hits.some((o) => Math.abs(o.t - h.t) < 0.5)) hits.push(h)
    }
    if (!hits.length) continue
    hits.sort((a, b) => a.t - b.t)
    const t0 = hits[0].t
    const t1 = hits[hits.length - 1].t
    const mid = along(c, dir, (t0 + t1) / 2)
    const pieces: CrossingPiece[] = []
    // The slab, over the whole stretch, a little beyond each barrier.
    const reach = kit.panelHalf + P.BARRIER_OUT + 1
    pieces.push({ piece: 'lc-road', x: mid[0], z: mid[1], yaw: yawTo([-dir[1], dir[0]]), sx: width, sy: t1 - t0 + 2 * reach, onRails: true })
    // A ramp down to the ground off each end; the sim sets its drop and length from the heights there.
    for (const e of [-1, 1]) {
      const end = along(mid, dir, e * ((t1 - t0) / 2 + reach))
      pieces.push({ piece: 'lc-ramp', x: end[0], z: end[1], yaw: yawTo(e > 0 ? [-dir[1], dir[0]] : [dir[1], -dir[0]]), sx: width, sy: 1, onRails: true })
    }
    // Each track's panels, along its rails, stretched to cover the road's width at the angle it crosses.
    for (const h of hits) {
      const p = along(c, dir, h.t)
      const sin = Math.max(0.3, Math.abs(h.dir[0] * dir[1] - h.dir[1] * dir[0]))
      pieces.push({ piece: 'lc-panel', x: p[0], z: p[1], yaw: yawTo([h.dir[1], -h.dir[0]]), sx: 1, sy: width / sin, onRails: true })
    }
    const side: Pt = [-dir[1], dir[0]]
    const clear = (q: Pt, r = 0) => index.nearest(q) > P.RAIL_CLEAR + r
    const barriers: Barrier[] = []
    const lights: Pt[] = []
    for (const [t, s] of [
      [t0, -1],
      [t1, 1],
    ] as const) {
      // Facing the traffic coming toward the line along -s·dir: its post on that driver's left, the boom across the road.
      const back = t + s * (kit.panelHalf + P.BARRIER_OUT)
      // On the driver's left if it clears the rails there, else on the right (a siding alongside, say).
      const sides = ([1, -1] as const).map((k): Pt => [side[0] * s * k, side[1] * s * k])
      const left = sides.find((l) => clear(along(along(c, dir, back), l, width / 2 + 0.5)))
      if (!left) continue
      const postAt = along(along(c, dir, back), left, width / 2 + 0.5)
      const reachDir: Pt = [-left[0], -left[1]]
      barriers.push({ x: postAt[0], z: postAt[1], yaw: yawTo(reachDir), sx: (width + 0.6) / kit.boom.length })
      pieces.push({ piece: 'lc-post', x: postAt[0], z: postAt[1], yaw: yawTo(reachDir), sx: 1, sy: 1, onRails: true })
      const toTraffic: Pt = [dir[0] * s, dir[1] * s]
      const lightAt = along(postAt, toTraffic, 1.2)
      if (clear(lightAt)) {
        pieces.push({ piece: 'lc-lights', x: lightAt[0], z: lightAt[1], yaw: yawTo(toTraffic), sx: 1, sy: 1, onRails: true })
        lights.push(lightAt)
      }
      const signAt = along(postAt, toTraffic, P.SIGN_BACK)
      if (clear(signAt)) pieces.push({ piece: 'lc-sign', x: signAt[0], z: signAt[1], yaw: yawTo(toTraffic), sx: 1, sy: 1, onRails: false })
    }
    // The lodge beside the road, by the first barrier, facing the road.
    for (const [t, s] of [
      [t0, -1],
      [t1, 1],
    ] as const) {
      const at = along(along(c, dir, t + s * (kit.panelHalf + P.BARRIER_OUT + kit.lodge.l / 2)), side, -(width / 2 + P.LODGE_OFF + kit.lodge.d / 2))
      if (!clear(at, Math.hypot(kit.lodge.l, kit.lodge.d) / 2)) continue
      pieces.push({ piece: 'lc-lodge', x: at[0], z: at[1], yaw: yawTo(side), sx: 1, sy: 1, onRails: false })
      break
    }
    out.push({ id: g[0].id, x: mid[0], z: mid[1], chainageM: locate(mid[0], mid[1])?.chainageM ?? 0, road: dir, width, pieces, barriers, lights })
  }
  return out.sort((a, b) => a.chainageM - b.chainageM)
}

/**
 * Whether a crossing at `chainageM` has its barriers down: while a train is
 * APPROACH_M away (or APPROACH_S at its speed, whichever is further) until
 * TAIL_M after its last coach has passed. A train standing at a platform
 * closes it only within DWELL_M ahead of its cab.
 */
export function crossingClosed(chainageM: number, trains: TrainState[], lengthM: (cars: TrainState['cars']) => number, place: CrossingKitInfo['place']): boolean {
  for (const t of trains) {
    if (t.parkedYardId) continue
    const sign = t.direction === 'down' ? 1 : -1
    const ahead = sign * (chainageM - t.chainageM)
    const approach = t.dwelling ? place.DWELL_M : Math.max(place.APPROACH_M, t.speedMps * place.APPROACH_S)
    if (ahead <= approach && ahead >= -(lengthM(t.cars) + place.TAIL_M)) return true
  }
  return false
}
