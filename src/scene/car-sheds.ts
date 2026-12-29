/**
 * The car sheds (#128): which OSM building is each shed, and how our own kit
 * (pnpm bake:carshed) stands on it.
 *
 * A shed is the building near its yard that yard tracks run through: OSM
 * tags Kandivali's `building=depot`, the others a plain `building`, and
 * Bhayandar maps none, so the rule is the tracks, with `depot` winning a tie.
 */
import { clamp } from 'es-toolkit'
import type { ContextCollection } from '../data/context'
import type { Pt } from './platform-layout'

/** A building's outline, in scene metres, and what OSM calls it. */
export interface Footprint {
  id: string
  building: string
  ring: Pt[]
}

/** How far from the yard's point a shed may stand. */
const SHED_REACH_M = 700
/** Smaller than this is a hut, not a shed. */
const MIN_SHED_AREA_M2 = 2000
/** Yard tracks are checked every this far along. */
const SAMPLE_M = 5

export function area(ring: Pt[]): number {
  let a = 0
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i]
    const [x1, z1] = ring[(i + 1) % ring.length]
    a += x0 * z1 - x1 * z0
  }
  return Math.abs(a) / 2
}

export function insideRing(ring: Pt[], p: Pt): boolean {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

/** A track's points every SAMPLE_M along it. */
export function samples(track: Pt[]): Pt[] {
  const out: Pt[] = []
  for (let i = 1; i < track.length; i++) {
    const [ax, az] = track[i - 1]
    const [bx, bz] = track[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / SAMPLE_M))
    for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  if (track.length) out.push(track[track.length - 1])
  return out
}

/** The buildings of a context layer as footprints, outer rings only. */
export function footprints(buildings: ContextCollection, project: (p: [number, number]) => Pt): Footprint[] {
  const out: Footprint[] = []
  for (const f of buildings.features) {
    const g = f.geometry
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
    for (const poly of polys) {
      const ring = poly[0].map((c) => project(c as [number, number]))
      if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop()
      if (ring.length >= 3) out.push({ id: String(f.properties.id), building: String(f.properties.building ?? 'yes'), ring })
    }
  }
  return out
}

/**
 * The shed at a yard: of the buildings within SHED_REACH_M of `centre`, the
 * one the most yard tracks run through (at least two), `depot` first, then
 * the larger. Null where OSM maps none.
 */
export function shedFootprint(centre: Pt, buildings: Footprint[], yardTracks: Pt[][]): Footprint | null {
  const near = buildings.filter((b) => {
    const [cx, cz] = b.ring.reduce(([x, z], p) => [x + p[0] / b.ring.length, z + p[1] / b.ring.length], [0, 0])
    return Math.hypot(cx - centre[0], cz - centre[1]) < SHED_REACH_M && area(b.ring) >= MIN_SHED_AREA_M2
  })
  const tracks = yardTracks
    .filter((t) => t.some((p) => Math.hypot(p[0] - centre[0], p[1] - centre[1]) < SHED_REACH_M + 1000))
    .map(samples)
  let best: { b: Footprint; n: number; a: number } | null = null
  for (const b of near) {
    const n = tracks.filter((t) => t.some((p) => insideRing(b.ring, p))).length
    // A depot is a shed whatever runs through it (OSM may draw its tracks beside it).
    if (n < 2 && b.building !== 'depot') continue
    const a = area(b.ring)
    if (!best || (Number(b.building === 'depot') - Number(best.b.building === 'depot') || n - best.n || a - best.a) > 0) best = { b, n, a }
  }
  return best?.b ?? null
}

/** A shed's box: its middle, the way its roads run, and its length along them and width across. */
export interface ShedFrame {
  centre: Pt
  axis: Pt
  length: number
  width: number
}

/**
 * The box round a footprint whose length runs along `along` (the yard's
 * tracks, where the caller knows them), else along the footprint's longest edge.
 */
export function shedFrame(ring: Pt[], along?: Pt): ShedFrame {
  let axis: Pt
  if (along) axis = along
  else {
    let best = 0
    axis = [1, 0]
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (l > best) [best, axis] = [l, [(b[0] - a[0]) / l, (b[1] - a[1]) / l]]
    }
  }
  const l = Math.hypot(axis[0], axis[1]) || 1
  axis = [axis[0] / l, axis[1] / l]
  const side: Pt = [-axis[1], axis[0]]
  const us = ring.map((p) => p[0] * axis[0] + p[1] * axis[1])
  const vs = ring.map((p) => p[0] * side[0] + p[1] * side[1])
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)]
  const u = (u0 + u1) / 2
  const v = (v0 + v1) / 2
  return { centre: [axis[0] * u + side[0] * v, axis[1] * u + side[1] * v], axis, length: u1 - u0, width: v1 - v0 }
}

/** The way the yard's tracks run near a point: the length-weighted mean direction of their segments within `reach`, folded to one sense. */
export function trackDirection(centre: Pt, tracks: Pt[][], reach = 150): Pt | undefined {
  let sx = 0
  let sz = 0
  for (const t of tracks)
    for (let i = 1; i < t.length; i++) {
      const [ax, az] = t[i - 1]
      const [bx, bz] = t[i]
      if (Math.hypot((ax + bx) / 2 - centre[0], (az + bz) / 2 - centre[1]) > reach) continue
      // Doubled angles, so opposite senses add up rather than cancel.
      const a = Math.atan2(bz - az, bx - ax)
      const w = Math.hypot(bx - ax, bz - az)
      sx += Math.cos(2 * a) * w
      sz += Math.sin(2 * a) * w
    }
  if (!sx && !sz) return undefined
  const a = Math.atan2(sz, sx) / 2
  return [Math.cos(a), Math.sin(a)]
}

/** Road centres across a shed, this far apart. */
export const SHED_ROAD_SPACING_M = 5.3
/** Most roads of our own laid through a shed. */
export const SHED_OWN_ROADS = 4

/**
 * Roads of our own through a shed whose tracks OSM doesn't run through it:
 * SHED_OWN_ROADS (fewer if it is narrow) along its length, centred across it.
 */
export function ownShedRoads(frame: ShedFrame): Pt[][] {
  const n = Math.max(1, Math.min(SHED_OWN_ROADS, Math.floor((frame.width - 4) / SHED_ROAD_SPACING_M)))
  const side: Pt = [-frame.axis[1], frame.axis[0]]
  const half = frame.length / 2 - 3
  return Array.from({ length: n }, (_, k) => {
    const v = (k - (n - 1) / 2) * SHED_ROAD_SPACING_M
    const c: Pt = [frame.centre[0] + side[0] * v, frame.centre[1] + side[1] * v]
    return [
      [c[0] - frame.axis[0] * half, c[1] - frame.axis[1] * half],
      [c[0] + frame.axis[0] * half, c[1] + frame.axis[1] * half],
    ]
  })
}

/** What the car shed kit's kit.json says (pnpm bake:carshed). */
export interface CarShedKitInfo {
  bay: { bay: number; span: number; eaves: number; column: number }
  railHeight: number
  wash: { l: number; w: number }
  office: { l: number; d: number }
  place: { OFFICE_OFF: number; RAIL_CLEAR: number; WASH_OUT: number }
}

export type CarShedPieceName =
  | 'shed-roof'
  | 'shed-truss'
  | 'shed-column'
  | 'shed-wall'
  | 'shed-floor'
  | 'shed-pit'
  | 'shed-rails'
  | 'wash-plant'
  | 'yard-office'

/**
 * One piece where it stands: its origin, its turn about the vertical (three's
 * yaw: its own along, Blender's y, then points (-sin yaw, -cos yaw)), and its
 * stretch across (sx) and along (sy). `level` says what it stands at: `rail`
 * the rail foot at `ref` (the shed's floor, a bay at a time, so it follows the
 * rails up and down the shed) or where it is; `roof` the plane fitted to the
 * rail foot under the whole shed, leaning with it, so the roof runs on
 * unbroken; `ground` the ground. `reach` stretches it up from its own level to
 * the roof plane (columns and walls).
 */
export interface CarShedPiece {
  piece: CarShedPieceName
  x: number
  z: number
  yaw: number
  sx: number
  sy: number
  level: 'rail' | 'roof' | 'ground'
  reach?: boolean
  /** Where its level is taken, if not where it stands. */
  ref?: Pt
  /** Two points across the shed (its −side, then its +side): the piece leans across as the rails do between them. */
  tilt?: [Pt, Pt]
}

export interface CarShedSite {
  yardId: string
  frame: ShedFrame
  pieces: CarShedPiece[]
}

/** A shed's box: round its footprint, along the roads through it (the bake and the scene both take this one). */
export function shedBox(ring: Pt[], through: Pt[][]): ShedFrame {
  const [cx, cz] = ring.reduce(([x, z], p) => [x + p[0] / ring.length, z + p[1] / ring.length], [0, 0])
  return shedFrame(ring, trackDirection([cx, cz], through, 1000))
}

/** Whether a point is inside a shed's box. */
export function inBox({ centre, axis, length, width }: ShedFrame, [x, z]: Pt): boolean {
  const dx = x - centre[0]
  const dz = z - centre[1]
  return Math.abs(dx * axis[0] + dz * axis[1]) <= length / 2 && Math.abs(-dx * axis[1] + dz * axis[0]) <= width / 2
}

/** How much of a footprint lies inside a shed's box, 0–1, sampled on a 2 m grid. */
export function shareInBox(box: ShedFrame, ring: Pt[]): number {
  const xs = ring.map((p) => p[0])
  const zs = ring.map((p) => p[1])
  let n = 0
  let hit = 0
  for (let x = Math.min(...xs) + 1; x < Math.max(...xs); x += 2)
    for (let z = Math.min(...zs) + 1; z < Math.max(...zs); z += 2)
      if (insideRing(ring, [x, z])) {
        n++
        if (inBox(box, [x, z])) hit++
      }
  return n ? hit / n : 0
}

/**
 * The plane y = a + b·u + c·v best fitting `height` over a shed's box (u along
 * its axis, v across, from its centre), least squares on a grid.
 */
export function fitPlane(frame: ShedFrame, height: (x: number, z: number) => number): { a: number; b: number; c: number; at: (p: Pt) => number } {
  const { centre: c0, axis, length, width } = frame
  let n = 0, su = 0, sv = 0, sy = 0, suu = 0, svv = 0, suy = 0, svy = 0
  for (let i = 0; i <= 8; i++)
    for (let j = 0; j <= 8; j++) {
      const u = (i / 8 - 0.5) * length
      const v = (j / 8 - 0.5) * width
      const y = height(c0[0] + axis[0] * u - axis[1] * v, c0[1] + axis[1] * u + axis[0] * v)
      n++
      su += u
      sv += v
      sy += y
      suu += u * u
      svv += v * v
      suy += u * y
      svy += v * y
    }
  // A symmetric grid: u and v are uncorrelated and centred, so each slope stands alone.
  const b = suu ? (suy - (su * sy) / n) / (suu - (su * su) / n) : 0
  const c = svv ? (svy - (sv * sy) / n) / (svv - (sv * sv) / n) : 0
  const a = sy / n
  return {
    a,
    b,
    c,
    at: ([x, z]) => {
      const dx = x - c0[0]
      const dz = z - c0[1]
      return a + b * (dx * axis[0] + dz * axis[1]) + c * (-dx * axis[1] + dz * axis[0])
    },
  }
}

/** Columns and walls keep this far from every rail. */
const COLUMN_CLEAR_M = 2.3
/** Neighbouring roads this far apart or more have room for a row of columns between them. */
const COLUMN_GAP_M = 4.6
/** A span this wide at least, so the columns don't crowd the shed. */
const MIN_SPAN_M = 8
/** The wash plant stands on a road at most this far from where it is wanted. */
const WASH_REACH_M = 25

const yawAlong = ([ax, az]: Pt): number => Math.atan2(-ax, -az)

/** Rail points every 2 m, filed by 20 m cell, for "is any rail near here". */
class RailNear {
  private cells = new Map<string, Pt[]>()
  constructor(rails: Pt[][], within: (p: Pt) => boolean) {
    for (const r of rails)
      for (let i = 1; i < r.length; i++) {
        const [ax, az] = r[i - 1]
        const [bx, bz] = r[i]
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2))
        for (let k = 0; k <= n; k++) {
          const p: Pt = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]
          if (!within(p)) continue
          const key = `${Math.floor(p[0] / 20)},${Math.floor(p[1] / 20)}`
          const c = this.cells.get(key)
          if (c) c.push(p)
          else this.cells.set(key, [p])
        }
      }
  }
  /** The nearest rail point's distance, up to 20 m (beyond, 20). */
  distance([x, z]: Pt): number {
    let best = 20
    const cx = Math.floor(x / 20)
    const cz = Math.floor(z / 20)
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cz - 1; j <= cz + 1; j++) for (const p of this.cells.get(`${i},${j}`) ?? []) best = Math.min(best, Math.hypot(p[0] - x, p[1] - z))
    return best
  }
}

/** The point of a polyline nearest p, and the way the polyline runs there. */
function nearestOn(line: Pt[], p: Pt): { at: Pt; dir: Pt; d: number } | null {
  let best: { at: Pt; dir: Pt; d: number } | null = null
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]
    const [bx, bz] = line[i]
    const l2 = (bx - ax) ** 2 + (bz - az) ** 2
    if (!l2) continue
    const t = clamp(((p[0] - ax) * (bx - ax) + (p[1] - az) * (bz - az)) / l2, 0, 1)
    const at: Pt = [ax + (bx - ax) * t, az + (bz - az) * t]
    const d = Math.hypot(at[0] - p[0], at[1] - p[1])
    if (!best || d < best.d) {
      const l = Math.sqrt(l2)
      best = { at, dir: [(bx - ax) / l, (bz - az) / l], d }
    }
  }
  return best
}

/**
 * A car shed laid out on its OSM footprint (`ring`): a box round it along its
 * roads, the floor over it, roof spans across it with rows of columns in the
 * gaps between roads (none within COLUMN_CLEAR_M of a rail), a truss at every
 * bay's end, walls along both long sides where no rail runs out through them,
 * a pit under each road through it, rails of our own where its roads are
 * ours (`own`), a washing plant on a road beyond one end, and the office
 * beside it clear of every rail.
 *
 * `roads` are the yard's stabling roads, the first `inShed` through the shed;
 * `rails` every rail of the railway, in scene metres.
 */
export function carShedSite(
  yardId: string,
  ring: Pt[],
  roads: Pt[][],
  inShed: number,
  own: boolean,
  rails: Pt[][],
  kit: CarShedKitInfo,
): CarShedSite {
  const through = roads.slice(0, inShed)
  const frame = shedBox(ring, through)
  const { centre: c, axis, length, width } = frame
  const side: Pt = [-axis[1], axis[0]]
  const at = (u: number, v: number): Pt => [c[0] + axis[0] * u + side[0] * v, c[1] + axis[1] * u + side[1] * v]
  const local = (p: Pt): [number, number] => {
    const dx = p[0] - c[0]
    const dz = p[1] - c[1]
    return [dx * axis[0] + dz * axis[1], dx * side[0] + dz * side[1]]
  }
  const reach = Math.max(length, width) / 2 + 150
  const near = new RailNear(own ? [...rails, ...through] : rails, (p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < reach)
  const pieces: CarShedPiece[] = []
  const yaw = yawAlong(axis)
  const put = (piece: CarShedPieceName, p: Pt, yawRad: number, sx: number, sy: number, level: CarShedPiece['level'], ref?: Pt, tilt?: [Pt, Pt], reach?: boolean) =>
    pieces.push({ piece, x: p[0], z: p[1], yaw: yawRad, sx, sy, level, ...(ref ? { ref } : {}), ...(tilt ? { tilt } : {}), ...(reach ? { reach } : {}) })

  // Across: rows of columns at the box's sides and in the wider gaps between roads.
  const vs = through
    .map((r) => {
      const mid = samples(r).filter((p) => insideRing(ring, p)).map((p) => local(p))
      mid.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]))
      return mid.length ? mid[0][1] : null
    })
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b)
  const lines = [-width / 2]
  for (let i = 1; i < vs.length; i++) {
    const m = (vs[i - 1] + vs[i]) / 2
    if (vs[i] - vs[i - 1] >= COLUMN_GAP_M && m - lines[lines.length - 1] >= MIN_SPAN_M && width / 2 - m >= MIN_SPAN_M) lines.push(m)
  }
  lines.push(width / 2)
  // A span much wider than the kit's, with no road gap to stand in, is split evenly.
  const cols: number[] = [lines[0]]
  for (let i = 1; i < lines.length; i++) {
    const w = lines[i] - lines[i - 1]
    const k = Math.max(1, Math.round(w / kit.bay.span))
    for (let j = 1; j <= k; j++) cols.push(lines[i - 1] + (w * j) / k)
  }
  // Along: whole bays, stretched to the box's length.
  const rows = Math.max(1, Math.round(length / kit.bay.bay))
  const bayL = length / rows
  // A bay is level along, at the rail foot across its middle, and leans across as the rails do; a truss takes the bay beyond it (the last, the one before).
  const uMid = (j: number) => -length / 2 + (Math.min(j, rows - 1) + 0.5) * bayL
  const across = (j: number): [Pt, Pt] => [at(uMid(j), -width / 2), at(uMid(j), width / 2)]
  for (let j = 0; j < rows; j++) put('shed-floor', at(uMid(j), 0), yaw, width, bayL, 'rail', undefined, across(j))
  for (let i = 1; i < cols.length; i++) {
    const v = (cols[i - 1] + cols[i]) / 2
    const sx = (cols[i] - cols[i - 1]) / kit.bay.span
    for (let j = 0; j < rows; j++) put('shed-roof', at(-length / 2 + j * bayL, v), yaw, sx, bayL / kit.bay.bay, 'roof')
    for (let j = 0; j <= rows; j++) put('shed-truss', at(-length / 2 + j * bayL, v), yaw, sx, 1, 'roof')
  }
  for (const v of cols)
    for (let j = 0; j <= rows; j++) {
      const p = at(-length / 2 + j * bayL, v)
      if (near.distance(p) >= COLUMN_CLEAR_M) put('shed-column', p, yaw, 1, 1, 'rail', undefined, undefined, true)
    }
  // Walls along both long sides, each bay where no rail comes near.
  for (const s of [-1, 1])
    for (let j = 0; j < rows; j++) {
      const u0 = -length / 2 + j * bayL
      const clear = [0, 0.25, 0.5, 0.75, 1].every((f) => near.distance(at(u0 + f * bayL, (s * width) / 2)) >= COLUMN_CLEAR_M)
      if (!clear) continue
      // Its own +x faces out: along the axis on the +side, back along it from the bay's far end on the other.
      if (s > 0) put('shed-wall', at(u0, width / 2), yaw, 1, bayL / kit.bay.bay, 'rail', at(uMid(j), width / 2), undefined, true)
      else put('shed-wall', at(u0 + bayL, -width / 2), yaw + Math.PI, 1, bayL / kit.bay.bay, 'rail', at(uMid(j), -width / 2), undefined, true)
    }
  // A pit under each road through the shed; our own roads' rails along them.
  for (const r of through) {
    const ps = samples(r)
    for (let i = 1; i < ps.length; i++) {
      const [a, b] = [ps[i - 1], ps[i]]
      if (!insideRing(ring, a) || !insideRing(ring, b)) continue
      const l = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (l < 0.01) continue
      put('shed-pit', [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], yawAlong([(b[0] - a[0]) / l, (b[1] - a[1]) / l]), 1, l, 'rail')
    }
    // Our own roads' rails, a sample apart, so they follow the rails' height along the road.
    if (own)
      for (let i = 1; i < ps.length; i++) {
        const [a, b] = [ps[i - 1], ps[i]]
        const l = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (l > 0.01) put('shed-rails', [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], yawAlong([(b[0] - a[0]) / l, (b[1] - a[1]) / l]), 1, l, 'rail')
      }
  }
  // The wash plant on the yard road nearest a spot beyond either end, in line with the first road through the shed.
  const v0 = vs[0] ?? 0
  for (const s of [1, -1]) {
    const want = at(s * (length / 2 + kit.place.WASH_OUT), v0)
    const hit = roads
      .map((r) => nearestOn(r, want))
      .filter((h): h is NonNullable<typeof h> => !!h && !insideRing(ring, h.at))
      .sort((a, b) => a.d - b.d)[0]
    if (hit && hit.d <= WASH_REACH_M) {
      put('wash-plant', hit.at, yawAlong(hit.dir), 1, 1, 'rail')
      break
    }
  }
  // The office beside a long side, as near the middle as is clear of every rail.
  const { l: ol, d: od } = kit.office
  office: for (const u of [0, length / 4, -length / 4, length / 3, -length / 3])
    for (const s of [1, -1]) {
      const v = s * (width / 2 + kit.place.OFFICE_OFF + od / 2)
      const probes: Pt[] = []
      for (let a = -1; a <= 1; a += 0.25) for (const b of [-1, 0, 1]) probes.push(at(u + (a * ol) / 2, v + (b * od) / 2))
      if (probes.some((p) => near.distance(p) < kit.place.RAIL_CLEAR + 0.5)) continue
      // Its own front (+x) faces the shed.
      put('yard-office', at(u, v), yaw + (s > 0 ? Math.PI : 0), 1, 1, 'ground')
      break office
    }
  return { yardId, frame, pieces }
}
