/**
 * The city's traffic (#118). The main and middling roads are chained into
 * long paths, a path each way on a two-way road and its own way on a one-way
 * road, on the left (Mumbai drives on the left). Two kinds of lane:
 *
 * - On a main road (BUS_RANK up) the kerb lane is the buses': stops near the
 *   stations and between them, a bus driving off from its path's start,
 *   stopping at each stop and gone at the end, the next one a headway behind.
 * - The inner lane of a main road, and the lane of a middling road
 *   (FLOW_RANK up), is a steady stream of cars, taxis, autos, scooters and
 *   motorbikes at the road's speed (no autos in the island city, south of
 *   Mahim Creek, where they may not ply: taxis in their place), each in a slot a few seconds apart, so
 *   none ever catches another; the buses' lane is kept clear of theirs.
 *
 * No traffic simulation: they pass through each other at junctions. Every
 * position is a pure function of the sim's clock, so the traffic stands still
 * with it and a replay is the same.
 */
import { mix1 } from './hash'
import { clamp } from 'es-toolkit'
import type { CityRoad, CityTile } from './city-geometry'

type XZ = [number, number]

/** Roads of this rank and up carry buses: secondary (4), primary, trunk. */
export const BUS_RANK = 4
/** Roads of this rank and up carry the stream of small vehicles: unclassified (2), tertiary and the main roads. */
export const FLOW_RANK = 2
/** The bus lane's middle this far in from the kerb, and the small vehicles' inner lane on a main road this far. */
const BUS_LANE_IN_M = 1.5
const INNER_LANE_IN_M = 3.9
/** The stream's slots, this far apart in time; the share of slots taken, and the speed, by rank. */
const SLOT_S = 2.8
const FLOW_SHARE: Record<number, number> = { 2: 0.22, 3: 0.38 }
const FLOW_SHARE_MAIN = 0.55
const FLOW_SPEED: Record<number, number> = { 2: 6.5, 3: 8 }
const FLOW_SPEED_MAIN = 9.5
/** The small vehicles, and how often each comes: autos most. */
export const SMALL_KINDS = ['auto', 'car', 'taxi', 'scooter', 'motorbike'] as const
const SMALL_SHARE = [0.32, 0.27, 0.13, 0.16, 0.12]
const AUTO = SMALL_KINDS.indexOf('auto')
const TAXI = SMALL_KINDS.indexOf('taxi')
/** A path shorter than this is left without buses. */
const MIN_PATH_M = 300
/** Pieces carry on into each other when they turn by no more than this (cos). */
const CARRY_ON_COS = 0.75
/** A stop near every station within this of the path, and others no further apart than STOP_GAP_M. */
const STATION_M = 500
const STOP_GAP_M = 650
const STOP_MIN_M = 150
const END_CLEAR_M = 60
/** Cruising speed, acceleration and braking. */
export const CRUISE_MS = 8.5
const ACCEL = 0.9
const BRAKE = 1.2
/** A stop's dwell, between these. */
const DWELL_S: [number, number] = [12, 28]
/** Headway on a path, between these, seconds. */
const HEADWAY_S: [number, number] = [70, 150]
/** A bus grows in and shrinks away over this at its path's ends. */
export const FADE_S = 2

export interface BusLeg {
  /** When it starts, from the start of the trip. */
  t0: number
  /** Where it starts, along the path. */
  s0: number
  /** How far it goes: 0 for a dwell. */
  d: number
  /** How long: a dwell's, or a drive's accelerating, cruising and braking times. */
  ta: number
  tc: number
  tb: number
  /** The top speed it reaches. */
  v: number
}

export interface BusPath {
  id: number
  points: XZ[]
  ys: number[]
  /** Distance along to each point. */
  cum: number[]
  length: number
  /** Where it stops, along the path. */
  stops: number[]
  legs: BusLeg[]
  /** How long a trip takes. */
  trip: number
  headway: number
  /** When the first trip of the day sets off, seconds. */
  phase: number
  /** Which board it shows: the station nearest its end. */
  board: number
  /** Its middle and how far its points reach from it, to skip it when it is far. */
  mid: XZ
  radius: number
}

export interface FlowPath {
  id: number
  points: XZ[]
  ys: number[]
  cum: number[]
  length: number
  speed: number
  /** Share of the stream's slots taken by day. */
  share: number
  /** In the island city, south of Mahim Creek, where autos may not ply: its taxis take their place. */
  island: boolean
  mid: XZ
  radius: number
}

/** One vehicle on a path: how far along, and 0 … 1 as it grows in at the start and shrinks away at the end. */
export interface OnPath {
  s: number
  scale: number
  /** A small vehicle's kind (SMALL_KINDS), and a number to pick its colours by. */
  kind: number
  seed: number
}

const hash = mix1

const key = ([x, z]: XZ) => `${Math.round(x * 2)},${Math.round(z * 2)}`

interface Piece {
  points: XZ[]
  ys: number[]
  rank: number
  width: number
  oneway: boolean
}

function direction(points: XZ[], atEnd: boolean): XZ {
  const n = points.length
  const [a, b] = atEnd ? [points[n - 2], points[n - 1]] : [points[0], points[1]]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
}

/** The main roads' pieces, joined end to end where one carries straight on into another. */
export function chainRoads(roads: CityRoad[], minRank = BUS_RANK): Piece[] {
  const pieces: Piece[] = roads
    .filter((r) => r.rank >= minRank && r.points.length >= 2)
    .map((r) => ({ points: r.points, ys: r.ys, rank: r.rank, width: r.width, oneway: !!r.oneway }))
  const ends = new Map<string, { p: number; atStart: boolean }[]>()
  pieces.forEach((p, i) => {
    for (const atStart of [true, false]) {
      const k = key(atStart ? p.points[0] : p.points[p.points.length - 1])
      let list = ends.get(k)
      if (!list) ends.set(k, (list = []))
      list.push({ p: i, atStart })
    }
  })
  const used = new Uint8Array(pieces.length)
  const order = pieces.map((_, i) => i).sort((a, b) => pieces[b].rank - pieces[a].rank || pieces[b].points.length - pieces[a].points.length)
  const chains: Piece[] = []
  for (const seed of order) {
    if (used[seed]) continue
    used[seed] = 1
    const s = pieces[seed]
    let points = s.points.slice()
    let ys = s.ys.slice()
    // Forwards from its end, then backwards from its start (a one-way road only the way it runs).
    for (const forward of [true, false]) {
      for (;;) {
        const tip = forward ? points[points.length - 1] : points[0]
        const d = forward ? direction(points, true) : direction(points, false)
        let best: { p: number; reversed: boolean; score: number } | null = null
        for (const c of ends.get(key(tip)) ?? []) {
          if (used[c.p]) continue
          const o = pieces[c.p]
          if (o.oneway !== s.oneway) continue
          // Carrying on forwards, the next piece starts here (or ends here, run backwards); backwards, the reverse.
          const reversed = forward ? !c.atStart : c.atStart
          if (reversed && s.oneway) continue
          const pts = reversed ? o.points.slice().reverse() : o.points
          const e = forward ? direction(pts, false) : direction(pts, true)
          const cos = d[0] * e[0] + d[1] * e[1]
          if (cos < CARRY_ON_COS) continue
          const score = cos + (o.rank === s.rank ? 1 : 0)
          if (!best || score > best.score) best = { p: c.p, reversed, score }
        }
        if (!best) break
        used[best.p] = 1
        const o = pieces[best.p]
        const pts = best.reversed ? o.points.slice().reverse() : o.points.slice()
        const oy = best.reversed ? o.ys.slice().reverse() : o.ys.slice()
        if (forward) {
          points = points.concat(pts.slice(1))
          ys = ys.concat(oy.slice(1))
        } else {
          points = pts.slice(0, -1).concat(points)
          ys = oy.slice(0, -1).concat(ys)
        }
      }
    }
    chains.push({ points, ys, rank: s.rank, width: s.width, oneway: s.oneway })
  }
  return chains
}

/** A polyline moved sideways by `off` (positive to the left of its direction). */
function offset(points: XZ[], off: number): XZ[] {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)]
    const b = points[Math.min(points.length - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const dx = (b[0] - a[0]) / len
    const dz = (b[1] - a[1]) / len
    // Left of (dx, dz), up being +y: (dz, -dx).
    return [p[0] + dz * off, p[1] - dx * off]
  })
}

function cumulative(points: XZ[]): number[] {
  const cum = [0]
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  return cum
}

/** Point i's index and fraction at distance s along. */
function locate(cum: number[], s: number): [number, number] {
  let lo = 0
  let hi = cum.length - 1
  if (s <= 0) return [0, 0]
  if (s >= cum[hi]) return [hi - 1, 1]
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (cum[m] <= s) lo = m
    else hi = m
  }
  return [lo, (s - cum[lo]) / (cum[lo + 1] - cum[lo] || 1)]
}

/** A drive of d metres from rest to rest. */
function drive(t0: number, s0: number, d: number): BusLeg {
  const full = (CRUISE_MS * CRUISE_MS) / (2 * ACCEL) + (CRUISE_MS * CRUISE_MS) / (2 * BRAKE)
  const v = d >= full ? CRUISE_MS : Math.sqrt((2 * d * ACCEL * BRAKE) / (ACCEL + BRAKE))
  const ta = v / ACCEL
  const tb = v / BRAKE
  const tc = (d - (v * v) / (2 * ACCEL) - (v * v) / (2 * BRAKE)) / v
  return { t0, s0, d, ta, tc: Math.max(0, tc), tb, v }
}

/** The stops along a path: near each station, and in between no more than STOP_GAP_M apart. */
export function stopsAlong(points: XZ[], cum: number[], stations: XZ[]): number[] {
  const length = cum[cum.length - 1]
  const near: number[] = []
  for (const st of stations) {
    let best = Infinity
    let at = 0
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, az] = points[i]
      const [bx, bz] = points[i + 1]
      const ex = bx - ax
      const ez = bz - az
      const l2 = ex * ex + ez * ez || 1
      const t = clamp(((st[0] - ax) * ex + (st[1] - az) * ez) / l2, 0, 1)
      const d = Math.hypot(ax + ex * t - st[0], az + ez * t - st[1])
      if (d < best) {
        best = d
        at = cum[i] + (cum[i + 1] - cum[i]) * t
      }
    }
    if (best <= STATION_M && at > END_CLEAR_M && at < length - END_CLEAR_M) near.push(at)
  }
  near.sort((a, b) => a - b)
  const stops: number[] = []
  for (const s of near) if (!stops.length || s - stops[stops.length - 1] >= STOP_MIN_M) stops.push(s)
  // Fill the gaps, the path's ends counted as stops.
  const out: number[] = []
  const marks = [0, ...stops, length]
  for (let i = 0; i + 1 < marks.length; i++) {
    const a = marks[i]
    const b = marks[i + 1]
    if (i > 0) out.push(a)
    const n = Math.ceil((b - a) / STOP_GAP_M) - 1
    for (let k = 1; k <= n; k++) {
      const s = a + ((b - a) * k) / (n + 1)
      if (s > END_CLEAR_M && s < length - END_CLEAR_M) out.push(s)
    }
  }
  return out
}

function bounds(points: XZ[]): { mid: XZ; radius: number } {
  let mx = 0
  let mz = 0
  for (const p of points) {
    mx += p[0]
    mz += p[1]
  }
  mx /= points.length
  mz /= points.length
  let radius = 0
  for (const p of points) radius = Math.max(radius, Math.hypot(p[0] - mx, p[1] - mz))
  return { mid: [mx, mz], radius }
}

/** A chain's lanes, each way it runs, moved `off(half width)` to the left of the road's middle (the left kerb at +half, one-way or two). */
function lanes(c: Piece, off: (half: number) => number): { points: XZ[]; ys: number[] }[] {
  if (c.oneway) return [{ points: offset(c.points, off(c.width / 2)), ys: c.ys }]
  return [
    { points: offset(c.points, off(c.width / 2)), ys: c.ys },
    { points: offset(c.points.slice().reverse(), off(c.width / 2)), ys: c.ys.slice().reverse() },
  ]
}

function busPath(id: number, points: XZ[], ys: number[], cum: number[], stations: XZ[]): BusPath {
  const length = cum[cum.length - 1]
  const stops = stopsAlong(points, cum, stations)
  const legs: BusLeg[] = []
  let t = 0
  let s = 0
  stops.forEach((at, k) => {
    const leg = drive(t, s, at - s)
    legs.push(leg)
    t += leg.ta + leg.tc + leg.tb
    const dwell = DWELL_S[0] + (DWELL_S[1] - DWELL_S[0]) * hash(id * 977 + k)
    legs.push({ t0: t, s0: at, d: 0, ta: dwell, tc: 0, tb: 0, v: 0 })
    t += dwell
    s = at
  })
  const last = drive(t, s, length - s)
  legs.push(last)
  t += last.ta + last.tc + last.tb
  const end = points[points.length - 1]
  let board = 0
  let bestD = Infinity
  stations.forEach((st, i) => {
    const d = Math.hypot(st[0] - end[0], st[1] - end[1])
    if (d < bestD) {
      bestD = d
      board = i
    }
  })
  return {
    id,
    points,
    ys,
    cum,
    length,
    stops,
    legs,
    trip: t,
    headway: HEADWAY_S[0] + (HEADWAY_S[1] - HEADWAY_S[0]) * hash(id * 31 + 7),
    phase: hash(id * 131 + 3) * 600,
    board,
    ...bounds(points),
  }
}

/**
 * The traffic's paths through the tiles' roads: the buses' on the main roads,
 * and the small vehicles' stream on the main roads' inner lanes and the
 * middling roads. `stations` in scene metres, a bus board per station.
 */
export function trafficPaths(tiles: Iterable<CityTile>, stations: XZ[], island: (at: XZ) => boolean = () => false): { buses: BusPath[]; flows: FlowPath[] } {
  const main: CityRoad[] = []
  const middling: CityRoad[] = []
  for (const t of tiles)
    for (const r of t.roads) {
      if (r.rank >= BUS_RANK) main.push(r)
      else if (r.rank >= FLOW_RANK) middling.push(r)
    }
  const buses: BusPath[] = []
  const flows: FlowPath[] = []
  const flow = (points: XZ[], ys: number[], rank: number) => {
    const cum = cumulative(points)
    const length = cum[cum.length - 1]
    if (length < MIN_PATH_M) return
    const main = rank >= BUS_RANK
    const box = bounds(points)
    flows.push({ id: flows.length, points, ys, cum, length, speed: main ? FLOW_SPEED_MAIN : FLOW_SPEED[rank], share: main ? FLOW_SHARE_MAIN : FLOW_SHARE[rank], island: island(box.mid), ...box })
  }
  for (const c of chainRoads(main)) {
    for (const w of lanes(c, (half) => half - BUS_LANE_IN_M)) {
      const cum = cumulative(w.points)
      if (cum[cum.length - 1] >= MIN_PATH_M) buses.push(busPath(buses.length, w.points, w.ys, cum, stations))
    }
    // Two-way, the inner lane stays off the centre line; one-way, it is the right-hand lane.
    for (const w of lanes(c, (half) => (c.oneway ? half - INNER_LANE_IN_M : Math.max(0.9, half - INNER_LANE_IN_M)))) flow(w.points, w.ys, c.rank)
  }
  for (const c of chainRoads(middling, FLOW_RANK)) for (const w of lanes(c, (half) => (c.oneway ? 0 : half / 2))) flow(w.points, w.ys, c.rank)
  return { buses, flows }
}

/** How far along a trip is at `tau` seconds after it set off. */
export function tripDistance(path: BusPath, tau: number): number {
  const legs = path.legs
  let lo = 0
  let hi = legs.length - 1
  while (hi > lo) {
    const m = (lo + hi + 1) >> 1
    if (legs[m].t0 <= tau) lo = m
    else hi = m - 1
  }
  const g = legs[lo]
  const u = tau - g.t0
  if (g.d === 0) return g.s0
  if (u <= 0) return g.s0
  if (u < g.ta) return g.s0 + 0.5 * ACCEL * u * u
  const sa = (g.v * g.v) / (2 * ACCEL)
  if (u < g.ta + g.tc) return g.s0 + sa + g.v * (u - g.ta)
  const w = Math.min(u - g.ta - g.tc, g.tb)
  return Math.min(g.s0 + g.d, g.s0 + sa + g.v * g.tc + g.v * w - 0.5 * BRAKE * w * w)
}

/** Share of the day's trips running at this hour: none in the small hours, every one by day. */
export function serviceShare(t: number): number {
  const h = (((t / 3600) % 24) + 24) % 24
  if (h >= 1 && h < 5) return 0
  if (h >= 5 && h < 6.5) return (h - 5) / 1.5
  if (h >= 23 || h < 1) return h >= 23 ? 1 - ((h - 23) / 2) * 0.8 : 0.6 - h * 0.6
  return 1
}

/** The buses on a path at sim time t (seconds since midnight). */
export function busesOn(path: BusPath, t: number, out: OnPath[] = []): OnPath[] {
  const share = serviceShare(t)
  if (share <= 0) return out
  const since = t - path.phase
  const n = Math.floor(since / path.headway)
  for (let k = n; k >= 0 && since - k * path.headway < path.trip; k--) {
    const tau = since - k * path.headway
    if (hash(path.id * 7919 + k) >= share) continue
    const s = tripDistance(path, tau)
    out.push({ s, scale: Math.min(1, tau / FADE_S, (path.trip - tau) / FADE_S), kind: -1, seed: k })
  }
  return out
}

/** Share of the small vehicles out at this hour: a few all night, every one by day. */
export function streamShare(t: number): number {
  return 0.2 + 0.8 * serviceShare(t)
}

/** The small vehicles on a path at sim time t: slot k sets off at k·SLOT_S, if it is taken. */
export function flowOn(path: FlowPath, t: number, out: OnPath[] = []): OnPath[] {
  const share = path.share * streamShare(t)
  const trip = path.length / path.speed
  const last = Math.floor(t / SLOT_S)
  const first = Math.ceil((t - trip) / SLOT_S)
  for (let k = first; k <= last; k++) {
    const h = hash(path.id * 2654435761 + k)
    if (h >= share) continue
    const tau = t - k * SLOT_S
    // Which kind: the slot's own draw, spread over the kinds' shares.
    let u = hash(path.id * 40503 + k * 7)
    let kind = 0
    while (kind < SMALL_SHARE.length - 1 && u >= SMALL_SHARE[kind]) u -= SMALL_SHARE[kind++]
    if (path.island && kind === AUTO) kind = TAXI
    out.push({ s: tau * path.speed, scale: Math.min(1, tau / FADE_S, (trip - tau) / FADE_S), kind, seed: k })
  }
  return out
}

export interface Pose {
  x: number
  y: number
  z: number
  /** Radians about up, 0 along +x, turning toward -z. */
  heading: number
  /** Nose up, radians. */
  pitch: number
}

/** Where a vehicle `half` metres long each way from its middle stands, `s` along a path. */
export function poseAt(path: { points: XZ[]; ys: number[]; cum: number[]; length: number }, s: number, half: number, out: Pose): Pose {
  const at = (d: number) => {
    const [i, f] = locate(path.cum, Math.max(0, Math.min(path.length, d)))
    const a = path.points[i]
    const b = path.points[Math.min(i + 1, path.points.length - 1)]
    const y = path.ys[i] + (path.ys[Math.min(i + 1, path.ys.length - 1)] - path.ys[i]) * f
    return [a[0] + (b[0] - a[0]) * f, y, a[1] + (b[1] - a[1]) * f]
  }
  const front = at(s + half)
  const back = at(s - half)
  const mid = at(s)
  const dx = front[0] - back[0]
  const dz = front[2] - back[2]
  const len = Math.hypot(dx, dz) || 1
  out.x = mid[0]
  out.z = mid[2]
  // Wheels on the road at both ends: the middle sits on the line between them.
  out.y = (front[1] + back[1]) / 2
  out.heading = Math.atan2(-dz, dx)
  out.pitch = Math.atan2(front[1] - back[1], len)
  return out
}
