/**
 * Where the platform kit (`pnpm bake:platform`, scripts/platform/) stands on a
 * real platform: from its OSM outline, a spine down its middle (its centre and
 * width every few metres, so a curved platform is followed), which of its long
 * sides a track runs along, and then every piece placed as the kit's
 * measurements say: the roof over its middle share, a column under each truss,
 * roundels on some of them, benches between them and in from the edges, name
 * boards at its ends, the number boards, indicators, train boards and a clock
 * hung over each side that has a track, and the floor's edge band along those
 * sides. Pure: no three.js, scene metres (+x east, -z north), no heights.
 *
 * The pieces are built in their own frame (x across, glTF -z along); a piece
 * stands at (x, z) turned by `yaw` about +y, so its -z runs along the platform
 * where yaw = atan2(-dx, -dz) for the direction (dx, dz), and its +x points to
 * (-dz, dx): a platform's "right", side +1.
 */

import { fnv1a } from './hash'
import { polygonContains } from 'd3-polygon'
import type { ShedKitInfo } from './shed-layout'
export type Pt = [number, number]

/** The kit's measurements the layout needs (public/models/platform/kit.json). */
export interface PlatformKitInfo {
  bay: number
  width: number
  widthMin: number
  widthMax: number
  hangAt: number
  /** A ceiling fan on each slope this far out from the columns before the bay is stretched (canopy-fan). */
  fan?: { x: number }
  benches: { island: number; side: number; row: number }
  /** The train sheds' measurements (shed-layout.ts). */
  shed?: ShedKitInfo
  /** How wide each board hung from the roof is (a shed's hanger is stretched to it). */
  hung?: Record<string, number>
  platform: {
    CANOPY_SHARE: number
    END_BOARD_IN: number
    SIGN_EVERY: number
    ROUNDEL_COLUMNS: number
    BOARD_EVERY: number
    BENCH_EVERY: number
    SIDE_BENCH_IN: number
    BLUE_SHARE: number
    /** Lamp posts beyond the roof this far apart, none this near another piece, and a one-armed post this far in from the back (optional: an older kit has none). */
    LAMP_EVERY?: number
    LAMP_CLEAR?: number
    LAMP_BACK_IN?: number
  }
}

/** The station equipment kit's measurements the layouts need (public/models/station/kit.json, #129). */
export interface StationKitInfo {
  office: { l: number; d: number; over: number }
  atvm: { w: number; d: number }
  entrance: { w: number }
  stall: { l: number; d: number }
  /** The One Station One Product kiosk, and how many products its banner atlas holds. */
  osop: { l: number; d: number; products: number }
  /** The big canteen stall, and how many made-up contractors its signboard atlas holds. */
  canteen: { l: number; d: number; names: number }
  cooler: { w: number; d: number }
  shelter: { l: number; w: number }
  /** What stands along a platform's back: a bay's length. */
  back?: { bay: number }
  /** The hawkers outside an entrance: each piece's footprint [along, across], and the materials a tarp or cloth may be painted. */
  hawkers?: { pieces: Record<string, [number, number]>; tarps: string[]; cloths: string[] }
  /** How many made-up names the stalls' atlas holds. */
  stalls: number
  /** Each name's kind (its piece: `stall-<kind>`) and the material its body is painted, by tile. */
  stallKinds: string[]
  stallBodies: string[]
  place: { STALL_EVERY: number; CLEAR: number; COOLER_EVERY: number; BIN_EVERY: number; SHELTER_EVERY: number; ATVMS: number; RAIL_CLEAR: number; BACK_IN?: number; SHEET_SHARE?: number; HAWKERS?: [number, number]; HAWKER_EVERY?: number; HAWKER_OUT?: number }
}

/** Which tile of the face atlases each Station and number is (faces.json). */
export interface FaceIndex {
  stations: string[]
  labels: string[]
  singles: string[]
}

export interface Placement {
  piece: string
  x: number
  z: number
  yaw: number
  scaleX: number
  /** Face material name → tile in its atlas. */
  tiles?: Record<string, number>
  /** Material name → the material whose colour it is painted instead (a blue roof's sheet). */
  paint?: Record<string, string>
  /** Where its standing height is read, when not at (x, z): a bridge's pieces all stand at one level. */
  ground?: Pt
  /** Stands on the ground under its own spot (the street), not at the platform's height. */
  onGround?: boolean
  /** A board hung over one side: that side's edge beside it, and the outward unit vector (which Lines it serves, board-rows.ts). */
  beside?: { at: Pt; out: Pt }
}

/** The floor's edge band along one side: edge and inner points, distance along. */
export interface FloorBand {
  edge: Pt[]
  inner: Pt[]
  along: number[]
  /** How much of the texture's width the band shows (narrow platforms show less). */
  u: number
}

export interface PlatformDressing {
  placements: Placement[]
  floor: FloorBand[]
  /** For tests and the debug readout. */
  length: number
  facing: number[]
}

export interface Sample {
  c: Pt
  d: Pt
  w: number
  s: number
}

const STEP_M = 3
/** A rail this close outside a long edge means a track runs along it. */
const TRACK_BY_EDGE_M = 4
/** Narrower than this, a platform is a ramp or a sliver: no roof or furniture. */
const MIN_ROOF_W = 3.2
/** The railing along a platform's back keeps this far from its ends. */
const BACK_END_M = 4
/** The roof's sheet overhangs the platform by this little on each side. */
const ROOF_INSET = 0.6
const FLOOR_BAND_M = 2.8

export const yawOf = (d: Pt) => Math.atan2(-d[0], -d[1])
export const right = (d: Pt): Pt => [-d[1], d[0]]

/** Where a line o + t·n crosses the ring: the least and greatest t. */
export function cross(ring: Pt[], o: Pt, n: Pt): [number, number] | null {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const ex = b[0] - a[0]
    const ez = b[1] - a[1]
    const den = n[0] * ez - n[1] * ex
    if (Math.abs(den) < 1e-9) continue
    const t = ((a[0] - o[0]) * ez - (a[1] - o[1]) * ex) / den
    const u = ((a[0] - o[0]) * n[1] - (a[1] - o[1]) * n[0]) / den
    if (u < 0 || u > 1) continue
    lo = Math.min(lo, t)
    hi = Math.max(hi, t)
  }
  return lo < hi ? [lo, hi] : null
}

/** The spine: the outline's middle and width every STEP_M along its main axis. */
export function spine(ring: Pt[]): Sample[] {
  const n = ring.length
  const cx = ring.reduce((s, p) => s + p[0], 0) / n
  const cz = ring.reduce((s, p) => s + p[1], 0) / n
  let xx = 0
  let xz = 0
  let zz = 0
  for (const [x, z] of ring) {
    xx += (x - cx) ** 2
    xz += (x - cx) * (z - cz)
    zz += (z - cz) ** 2
  }
  const ang = 0.5 * Math.atan2(2 * xz, xx - zz)
  let a: Pt = [Math.cos(ang), Math.sin(ang)]
  // Along the platform northward-ish, so the order is the same for every bake.
  if (a[1] > 0 || (a[1] === 0 && a[0] < 0)) a = [-a[0], -a[1]]
  const nrm = right(a)
  let s0 = Infinity
  let s1 = -Infinity
  for (const [x, z] of ring) {
    const s = (x - cx) * a[0] + (z - cz) * a[1]
    s0 = Math.min(s0, s)
    s1 = Math.max(s1, s)
  }
  const raw: { c: Pt; w: number }[] = []
  for (let s = s0 + 0.5; s <= s1 - 0.5; s += STEP_M) {
    const o: Pt = [cx + a[0] * s, cz + a[1] * s]
    const t = cross(ring, o, nrm)
    if (!t || t[1] - t[0] < 1.5) continue
    const m = (t[0] + t[1]) / 2
    raw.push({ c: [o[0] + nrm[0] * m, o[1] + nrm[1] * m], w: t[1] - t[0] })
  }
  const out: Sample[] = []
  let s = 0
  for (let i = 0; i < raw.length; i++) {
    const p = raw[Math.max(0, i - 1)].c
    const q = raw[Math.min(raw.length - 1, i + 1)].c
    const len = Math.hypot(q[0] - p[0], q[1] - p[1])
    const d: Pt = len > 1e-6 ? [(q[0] - p[0]) / len, (q[1] - p[1]) / len] : a
    if (i) s += Math.hypot(raw[i].c[0] - raw[i - 1].c[0], raw[i].c[1] - raw[i - 1].c[1])
    out.push({ c: raw[i].c, d, w: raw[i].w, s })
  }
  return out
}

/** The spine at distance s along it, between its samples. */
export function at(sp: Sample[], s: number): Sample {
  if (s <= sp[0].s) return sp[0]
  for (let i = 1; i < sp.length; i++) {
    if (sp[i].s >= s) {
      const a = sp[i - 1]
      const b = sp[i]
      const f = (s - a.s) / Math.max(1e-6, b.s - a.s)
      const dx = a.d[0] + (b.d[0] - a.d[0]) * f
      const dz = a.d[1] + (b.d[1] - a.d[1]) * f
      const dl = Math.hypot(dx, dz) || 1
      return {
        c: [a.c[0] + (b.c[0] - a.c[0]) * f, a.c[1] + (b.c[1] - a.c[1]) * f],
        d: [dx / dl, dz / dl],
        w: a.w + (b.w - a.w) * f,
        s,
      }
    }
  }
  return sp[sp.length - 1]
}

/** Rails as segments in 50 m cells, to ask which run along a platform's edge. */
export class RailIndex {
  /** Each cell's segments as flat runs of ax, az, bx, bz, keyed by `cellKey`. */
  private cells: Map<number, Float64Array>
  /**
   * The same in `FINE_M` cells, searched ring by ring out from a point first;
   * each filled when first asked for, from the one coarse cell it lies in.
   */
  private fine = new Map<number, Float64Array | null>()
  constructor(rails: Pt[][], private cell = 50) {
    this.cells = bucket(rails, cell)
  }
  /** A fine cell's segments: those of its coarse cell whose box touches it, as `bucket` would file them. */
  private fineCell(fx: number, fz: number): Float64Array | null {
    const key = cellKey(fx, fz)
    const had = this.fine.get(key)
    if (had !== undefined) return had
    const coarse = this.cells.get(cellKey(Math.floor((fx * FINE_M) / this.cell), Math.floor((fz * FINE_M) / this.cell)))
    let out: Float64Array | null = null
    if (coarse) {
      const keep: number[] = []
      for (let i = 0; i < coarse.length; i += 4) {
        const ax = coarse[i]
        const az = coarse[i + 1]
        const bx = coarse[i + 2]
        const bz = coarse[i + 3]
        if (Math.floor(Math.min(ax, bx) / FINE_M) <= fx && Math.floor(Math.max(ax, bx) / FINE_M) >= fx && Math.floor(Math.min(az, bz) / FINE_M) <= fz && Math.floor(Math.max(az, bz) / FINE_M) >= fz)
          keep.push(ax, az, bx, bz)
      }
      if (keep.length) out = Float64Array.from(keep)
    }
    this.fine.set(key, out)
    return out
  }
  /** Distance from p to the nearest rail (Infinity beyond a cell's reach). */
  nearest(p: Pt): number {
    // A rail nearer than `cell` has its nearest point inside the 3 × 3 cells round
    // p, so a ring search out to there gives what scanning them would; past it,
    // scan them, as ever.
    const fx = Math.floor(p[0] / FINE_M)
    const fz = Math.floor(p[1] / FINE_M)
    const rings = Math.ceil(this.cell / FINE_M)
    let best = Infinity
    for (let r = 0; r <= rings; r++) {
      for (let dx = -r; dx <= r; dx++) {
        const edge = dx === -r || dx === r
        for (let dz = -r; dz <= r; dz += edge ? 1 : 2 * r) best = nearestIn(this.fineCell(fx + dx, fz + dz), p, best)
      }
      // Every cell of the next ring lies at least r cells out.
      if (best <= (r * FINE_M) ** 2) break
    }
    if (best < this.cell * this.cell) return Math.sqrt(best)
    const kx = Math.floor(p[0] / this.cell)
    const kz = Math.floor(p[1] / this.cell)
    best = Infinity
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) best = nearestIn(this.cells.get(cellKey(kx + dx, kz + dz)), p, best)
    return Math.sqrt(best)
  }
}

/** Divides every coarse cell size used (50 m), so a fine cell lies in one coarse cell. */
const FINE_M = 10

/** One number per cell: the Route spans well under 2^20 cells either way. */
const cellKey = (kx: number, kz: number) => (kx + 0x80000) * 0x100000 + (kz + 0x80000)

/** Every segment of the rails filed under each cell its box touches. */
function bucket(rails: Pt[][], cell: number): Map<number, Float64Array> {
  const lists = new Map<number, number[]>()
  for (const r of rails)
    for (let i = 0; i < r.length - 1; i++) {
      const a = r[i]
      const b = r[i + 1]
      const k0x = Math.floor(Math.min(a[0], b[0]) / cell)
      const k1x = Math.floor(Math.max(a[0], b[0]) / cell)
      const k0z = Math.floor(Math.min(a[1], b[1]) / cell)
      const k1z = Math.floor(Math.max(a[1], b[1]) / cell)
      for (let kx = k0x; kx <= k1x; kx++)
        for (let kz = k0z; kz <= k1z; kz++) {
          const key = cellKey(kx, kz)
          let list = lists.get(key)
          if (!list) lists.set(key, (list = []))
          list.push(a[0], a[1], b[0], b[1])
        }
    }
  const cells = new Map<number, Float64Array>()
  for (const [k, l] of lists) cells.set(k, Float64Array.from(l))
  return cells
}

/** The least of `best` and the squared distance from p to each segment in `seg`. */
function nearestIn(seg: Float64Array | null | undefined, p: Pt, best: number): number {
  if (!seg) return best
  const px = p[0]
  const pz = p[1]
  for (let i = 0; i < seg.length; i += 4) {
    const ax = seg[i]
    const az = seg[i + 1]
    const ex = seg[i + 2] - ax
    const ez = seg[i + 3] - az
    const l2 = ex * ex + ez * ez || 1
    let t = ((px - ax) * ex + (pz - az) * ez) / l2
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const qx = px - ax - ex * t
    const qz = pz - az - ez * t
    const d2 = qx * qx + qz * qz
    if (d2 < best) best = d2
  }
  return best
}

/** Whether p lies inside the ring, even-odd (d3-polygon). */
export const inside = (ring: Pt[], p: Pt): boolean => polygonContains(ring, p)

/** A small stable hash, for each Station's own choice of roof and board. */
const hash = fnv1a

/** Whether a Station's roofs are the blue sheet: share of Stations, by their own hash (not the style's). */
export function roofIsBlue(stationId: string | null, ring: Pt[], share: number): boolean {
  return hash(`${stationId ?? `${ring[0][0].toFixed(0)},${ring[0][1].toFixed(0)}`}:roof`) / 2 ** 32 < share
}

/** "2;3", "4,5", "4 - 5": an island's two numbers. */
export function platformNumbers(ref: string | undefined): string[] {
  if (!ref) return []
  return ref
    .split(/\s*[;,/]\s*|\s+-\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2)
}

/** Which long sides of a platform have a track along them: most of their length a rail just outside. */
export function facingSides(sp: Sample[], rails: RailIndex): number[] {
  const length = sp[sp.length - 1].s
  const facing: number[] = []
  for (const side of [-1, 1]) {
    let hits = 0
    const probes = 7
    for (let k = 0; k < probes; k++) {
      const q = at(sp, (length * (k + 0.5)) / probes)
      const r = right(q.d)
      const e: Pt = [q.c[0] + r[0] * side * (q.w / 2 + TRACK_BY_EDGE_M / 2), q.c[1] + r[1] * side * (q.w / 2 + TRACK_BY_EDGE_M / 2)]
      if (rails.nearest(e) < TRACK_BY_EDGE_M / 2 + 0.3) hits++
    }
    if (hits >= Math.ceil(probes / 2)) facing.push(side)
  }
  return facing
}

/**
 * `equip`: the station equipment kit, whose stalls, water coolers, dustbins
 * and shelters stand on the platform (#129): under the roof, a stall at a bay
 * boundary no bench takes, every STALL_EVERY, down the middle facing either
 * track in turn (or along the back of a platform with a track along one side,
 * facing it); a water cooler beside a column every COOLER_EVERY, dustbins
 * beside the columns every BIN_EVERY; beyond the roof, a shelter every
 * SHELTER_EVERY. Each leaves CLEAR to every edge with a track.
 *
 * `clear`: stretches of the platform (distance along its spine) kept clear of
 * the roof and everything standing or hung, where a foot-over-bridge's stair
 * comes down (fob-layout.ts).
 *
 * `shed`: under a ridge shed (shed-layout.ts' `shedReach`), how far its roof
 * reaches either side at s, or null where it leaves a gap: the platform has the
 * shed's bays and columns in place of its own roof, fans, roundels and roof-end
 * boards, and its boards hang on hangers from the shed's tie, none at a gap.
 */
export function dressPlatform(
  ring: Pt[],
  stationId: string | null,
  ref: string | undefined,
  kit: PlatformKitInfo,
  faces: FaceIndex,
  rails: RailIndex,
  clear: [number, number][] = [],
  equip?: StationKitInfo,
  shed?: (s: number) => [number, number] | null,
): PlatformDressing | null {
  const sp = spine(ring)
  if (sp.length < 3) return null
  const length = sp[sp.length - 1].s
  const P = kit.platform
  const out: Placement[] = []
  const floor: FloorBand[] = []

  const facing = facingSides(sp, rails)
  /** Whether s along the platform is kept clear (a foot-over-bridge's stair stands there). */
  const cleared = (a: number, b = a) => clear.some(([c0, c1]) => b > c0 && a < c1)

  // The floor's band along each side with a track.
  for (const side of facing) {
    const edge: Pt[] = []
    const inner: Pt[] = []
    const along: number[] = []
    let u = 1
    for (const q of sp) {
      const r = right(q.d)
      const band = Math.min(FLOOR_BAND_M, q.w / 2)
      u = Math.min(u, band / FLOOR_BAND_M)
      edge.push([q.c[0] + r[0] * side * (q.w / 2), q.c[1] + r[1] * side * (q.w / 2)])
      inner.push([q.c[0] + r[0] * side * (q.w / 2 - band), q.c[1] + r[1] * side * (q.w / 2 - band)])
      along.push(q.s)
    }
    floor.push({ edge, inner, along, u })
  }

  const station = stationId ? faces.stations.indexOf(stationId) : -1
  const h = hash(stationId ?? `${ring[0][0].toFixed(0)},${ring[0][1].toFixed(0)}`)
  const named = station >= 0
  const put = (piece: string, s: number, offset: number, turn: number, scaleX = 1, tiles?: Record<string, number>, paint?: Record<string, string>) => {
    const q = at(sp, s)
    const r = right(q.d)
    out.push({ piece, x: q.c[0] + r[0] * offset, z: q.c[1] + r[1] * offset, yaw: yawOf(q.d) + turn, scaleX, tiles, ...(paint && { paint }) })
  }

  // Name boards at both ends, across the platform; the newer kind or the classic one.
  if (named && length > 2 * P.END_BOARD_IN + 10) {
    const newer = h % 3 !== 0
    const tiles: Record<string, number> = newer ? { board_face: station } : { classic_face: station }
    for (const s of [P.END_BOARD_IN, length - P.END_BOARD_IN]) if (!cleared(s - 1.5, s + 1.5)) put(newer ? 'name-board' : 'name-board-classic', s, 0, Math.PI / 2, 1, tiles)
  }

  // Along the back of a platform with a track along one side only, a bay at a time out of every
  // stair's stretch: the low railing, or corrugated sheeting at some Stations (as the cab ride shows them).
  if (equip?.back && facing.length === 1) {
    const bay = equip.back.bay
    const sheet = hash(`${stationId ?? `${ring[0][0].toFixed(0)},${ring[0][1].toFixed(0)}`}:back`) / 2 ** 32 < (equip.place.SHEET_SHARE ?? 0)
    // Not where the outline tapers to its ends, whose spine turns with it.
    const widths = sp.map((q) => q.w).sort((a, b) => a - b)
    const full = widths[Math.floor(widths.length / 2)] * 0.8
    const n = Math.floor((length - 2 * BACK_END_M) / bay)
    for (let k = 0; k < n; k++) {
      const s = (length - n * bay) / 2 + (k + 0.5) * bay
      if (cleared(s - bay / 2, s + bay / 2)) continue
      if (Math.min(at(sp, s - bay / 2).w, at(sp, s).w, at(sp, s + bay / 2).w) < full) continue
      // The back edge where the outline itself is, not the spine's width between its samples.
      const q = at(sp, s)
      const t = cross(ring, q.c, right(q.d))
      if (!t) continue
      const back = -facing[0]
      put(sheet ? 'back-sheet' : 'back-railing', s, back > 0 ? t[1] - (equip.place.BACK_IN ?? 0.08) : t[0] + (equip.place.BACK_IN ?? 0.08), 0)
    }
  }

  const minW = Math.min(...sp.map((q) => q.w))
  const midW = at(sp, length / 2).w
  // Lamp posts down the open stretches (the whole platform, where it has no roof): down an
  // island's middle with an arm over each side, or in from the back of a platform with a track
  // along one side only with one arm over the track; clear of the stairs and of every piece
  // already standing (boards, shelters, benches).
  const lampPosts = (from: number, to: number) => {
    const every = P.LAMP_EVERY
    if (!every) return
    const one = facing.length === 1 ? facing[0] : 0
    const near = P.LAMP_CLEAR ?? 3.5
    const standing = out.length
    for (let s = from + every / 2; s < to; s += every) {
      if (cleared(s - 1, s + 1)) continue
      const q = at(sp, s)
      if (q.w < 2.5) continue
      const off = one ? -one * (q.w / 2 - (P.LAMP_BACK_IN ?? 0.45)) : 0
      const r = right(q.d)
      const x = q.c[0] + r[0] * off
      const z = q.c[1] + r[1] * off
      if (out.slice(0, standing).some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < near * near)) continue
      put(one ? 'lamp-post-single' : 'lamp-post', s, off, one > 0 ? 0 : one < 0 ? Math.PI : 0)
    }
  }
  if (midW < MIN_ROOF_W || length < 3 * kit.bay) {
    lampPosts(P.END_BOARD_IN, length - P.END_BOARD_IN)
    return { placements: out, floor, length, facing }
  }

  // The roof over the middle share, a bay at a time.
  const roofLen = Math.floor((length * P.CANOPY_SHARE) / kit.bay) * kit.bay
  const r0 = (length - roofLen) / 2
  const nb = Math.round(roofLen / kit.bay)
  const striped = h % 4 === 1
  // A platform with a track along one side only has the gable's one half: its
  // columns under the high back edge, the slope falling to the eaves over the track.
  const single = facing.length === 1 ? facing[0] : 0
  /** The roof at s: its columns' line, and how far it reaches out from them to each eaves. */
  const roofAt = (s: number) => {
    const w = at(sp, s).w - ROOF_INSET * 2
    if (!single) {
      const half = Math.max(kit.widthMin, Math.min(kit.widthMax, w)) / 2
      return { col: 0, half, sx: half / (kit.width / 2) }
    }
    const half = Math.max(kit.widthMin / 2, Math.min(kit.widthMax / 2, w))
    return { col: single * (w / 2 - half), half, sx: half / (kit.width / 2) }
  }
  // Some Stations' islands have the newer butterfly roof, its gutter down the middle.
  const valley = !single && h % 3 === 2
  const bay = single
    ? striped
      ? 'canopy-bay-single-striped'
      : 'canopy-bay-single'
    : valley
      ? 'canopy-bay-valley'
      : striped
        ? 'canopy-bay-striped'
        : 'canopy-bay'
  // Most roofs are grey sheet; some Stations' are blue.
  const paint = roofIsBlue(stationId, ring, P.BLUE_SHARE) ? { roof: 'roof_blue' } : undefined
  const fans: { k: number; side: number; s: number; off: number }[] = []
  for (let k = 0; k < nb; k++) {
    const s = r0 + k * kit.bay
    if (cleared(s, s + kit.bay)) continue
    if (shed) {
      const reach = shed(s + kit.bay / 2)
      if (reach && kit.shed) {
        put('shed-ridge-bay', s, (reach[1] - reach[0]) / 2, 0, (reach[0] + reach[1]) / kit.shed.span)
        put('shed-ridge-column', s, 0, 0)
      }
      continue
    }
    const r = roofAt(s + kit.bay / 2)
    // A single roof falling to the left is the piece turned round, from the bay's far end.
    if (single < 0) put(bay, s + kit.bay, r.col, Math.PI, r.sx, undefined, paint)
    else put(bay, s, r.col, 0, r.sx, undefined, paint)
    put('canopy-column', s, r.col, 0)
    // The fans' heads where the bay's stretched down-rods end, unstretched; each turned its own way.
    // Put once the boards are hung: a truss with a board over a side has no fan on that side.
    if (kit.fan) for (const side of single ? [single] : [-1, 1]) fans.push({ k, side, s: s + kit.bay / 2, off: r.col + side * kit.fan.x * r.sx })
    if (named && k % P.ROUNDEL_COLUMNS === 1) put('roundel', s, r.col, 0, 1, { roundel_face: station })
  }
  // The roof's ends: a board in its outline at some Stations, facing along (a gable's only).
  if (named && !shed && !single && !valley && h % 2 === 0 && !cleared(r0, r0 + kit.bay) && !cleared(r0 + roofLen - kit.bay, r0 + roofLen)) {
    put('canopy-board', r0, 0, 0, roofAt(r0 + kit.bay / 2).sx, { canopy_face: station })
    put('canopy-board', r0 + roofLen, 0, Math.PI, roofAt(r0 + roofLen - kit.bay / 2).sx, { canopy_face: station })
  }

  // Benches down the middle between the columns, the back-to-back and backless
  // ones in turn; the two-seaters in from each edge with a track, facing it.
  const benchEvery = Math.max(1, Math.round(P.BENCH_EVERY / kit.bay / 2))
  for (let k = 1; k < nb; k += benchEvery) {
    const s = r0 + k * kit.bay
    if (cleared(s - 1.5, s + 1.5)) continue
    const w = at(sp, s).w
    if (w >= 5.5) put(k % (2 * benchEvery) === 1 ? 'bench-island' : 'bench-row', s, 0, 0)
    else if (w >= 3.6) put('bench-row', s, 0, 0)
  }
  if (equip) {
    const E = equip.place
    const tile = (k: number) => (h + k * 7) % equip.stalls
    /** How far a piece reaching `half` either side of `off` leaves to the nearest edge with a track. */
    const pointAt = (s: number, off: number): Pt => {
      const q = at(sp, s)
      const r = right(q.d)
      return [q.c[0] + r[0] * off, q.c[1] + r[1] * off]
    }
    const room = (s: number, off: number, half: number) => {
      const w = at(sp, s).w
      return Math.min(...(facing.length ? facing : [-1, 1]).map((f) => w / 2 - (f * off + half)))
    }
    // Stalls at the bay boundaries the benches leave; the first slot the One
    // Station One Product kiosk fits takes it instead, and the next the canteen
    // stall fits takes that, one of each to a platform.
    let last = -Infinity
    let osop = false
    let canteen = false
    for (let k = 2; k < nb; k++) {
      if ((k - 1) % benchEvery === 0) continue
      const s = r0 + k * kit.bay
      if (s - last < E.STALL_EVERY) continue
      const w = at(sp, s).w
      // Facing: either track in turn down an island's middle; the track, from the back of a single one.
      const face = single || (k % 4 < 2 ? 1 : -1)
      const yaw = face > 0 ? 0 : Math.PI
      /** Whether a piece l by d fits here, `fwd` of its depth ahead of its middle; its offset across if so. */
      const fits = (l: number, d: number, fwd: number) => {
        if (cleared(s - l / 2 - 4, s + l / 2 + 4)) return null
        const off = single ? -single * (w / 2 - d / 2 - 0.2) : 0
        if (room(s, off + face * fwd, d / 2 + 0.1) < E.CLEAR) return null
        // Its whole footprint on the platform (OSM's outline, narrower than the spine's width in places).
        const corners = [-1, 1].flatMap((i) => [off - face * (d / 2 - fwd), off + face * (d / 2 + fwd)].map((o) => pointAt(s + (i * l) / 2, o)))
        return corners.every((c) => inside(ring, c)) ? off : null
      }
      const kiosk = !osop && equip.osop ? fits(equip.osop.l, equip.osop.d, 0) : null
      if (kiosk !== null) {
        put('osop', s, kiosk, yaw, 1, { osop_face: h % equip.osop.products })
        osop = true
        last = s
        continue
      }
      const big = osop && !canteen && equip.canteen ? fits(equip.canteen.l, equip.canteen.d, 0) : null
      if (big !== null) {
        put('stall-canteen', s, big, yaw, 1, { canteen_face: (h + k) % equip.canteen.names })
        canteen = true
        last = s
        continue
      }
      // A stall's footprint, awning and all, sits a little forward of its middle.
      const off = fits(equip.stall.l, equip.stall.d, 0.3)
      if (off === null) continue
      // The name decides what it sells and the colour of its body.
      const t = tile(k)
      put(`stall-${equip.stallKinds[t]}`, s, off, yaw, 1, { stall_face: t }, { st_stall: equip.stallBodies[t] })
      last = s
    }
    // Water coolers and dustbins beside the columns (at each bay's middle).
    let lastCooler = -Infinity
    let lastBin = -Infinity
    for (let k = 1; k < nb - 1; k++) {
      const s = r0 + k * kit.bay + kit.bay / 2
      if (cleared(s - 1.5, s + 1.5)) continue
      const r = roofAt(s)
      const side = single || (k % 2 ? 1 : -1)
      // Clear of the column's painted base.
      const beside = 0.3
      if (s - lastCooler >= E.COOLER_EVERY && s > r0 + roofLen * 0.3) {
        const off = r.col + side * (beside + equip.cooler.d / 2)
        if (room(s, off, equip.cooler.d / 2) >= E.CLEAR) {
          put('water-cooler', s, off, side > 0 ? 0 : Math.PI)
          lastCooler = s
          continue
        }
      }
      if (s - lastBin >= E.BIN_EVERY) {
        const off = r.col - side * (beside + 0.24)
        if (room(s, off, 0.1) >= E.CLEAR) {
          put('dustbin', s, off, 0)
          lastBin = s
        }
      }
    }
  }
  for (const side of facing)
    for (let s = r0 + kit.bay / 2; s < r0 + roofLen; s += P.BENCH_EVERY) {
      const w = at(sp, s).w
      if (w / 2 < P.SIDE_BENCH_IN + 0.9 || cleared(s, s + kit.bay / 2)) continue
      put('bench-side', s + kit.bay / 4, side * (w / 2 - P.SIDE_BENCH_IN), side > 0 ? 0 : Math.PI)
    }

  // Hung over each side with a track, at the trusses: number boards every
  // SIGN_EVERY, two indicators, a train board, one clock; never two at a truss.
  const nums = platformNumbers(ref)
  const sideNumber = new Map<number, string>()
  if (nums.length === 2 && facing.length === 2) {
    // An island's lower number to the west, as no tag says which side is which.
    const west = (side: number) => {
      const q = at(sp, length / 2)
      return q.c[0] + right(q.d)[0] * side
    }
    const [a, b] = [...facing].sort((p, q) => west(p) - west(q))
    sideNumber.set(a, nums[0])
    sideNumber.set(b, nums[1])
  } else if (nums.length) for (const side of facing) sideNumber.set(side, nums[0])
  /** Each truss with a board hung over a side, as `k:side`. */
  const hung = new Set<string>()
  for (const [i, side] of facing.entries()) {
    const used = new Set<number>()
    const hang = (piece: string, k: number, tiles?: Record<string, number>) => {
      const bare = (j: number) => used.has(j) || cleared(r0 + j * kit.bay, r0 + (j + 1) * kit.bay) || (!!shed && !shed(r0 + j * kit.bay + kit.bay / 2))
      while (bare(k) && k < nb - 1) k++
      if (bare(k) || k < 0 || k >= nb) return
      used.add(k)
      hung.add(`${k}:${side}`)
      const s = r0 + k * kit.bay + kit.bay / 2
      const r = roofAt(s)
      put(piece, s, r.col + side * kit.hangAt * r.half, side > 0 ? 0 : Math.PI, 1, tiles)
      const board = out[out.length - 1]
      if (shed && kit.hung?.[piece]) put('shed-ridge-hanger', s, r.col + side * kit.hangAt * r.half, 0, kit.hung[piece] + 0.1)
      const q = at(sp, s)
      const dir = right(q.d).map((v) => v * side) as Pt
      board.beside = { at: [q.c[0] + dir[0] * (q.w / 2), q.c[1] + dir[1] * (q.w / 2)], out: dir }
    }
    const n = sideNumber.get(side)
    const single = n ? faces.singles.indexOf(n) : -1
    const label = n ? faces.labels.indexOf(n) : -1
    const idle = single >= 0 ? single : 0
    hang('indicator-2', Math.round(nb * 0.3), { indicator2_face: idle, indicator2_back: idle })
    hang('indicator-1', Math.round(nb * 0.7), { indicator1_face: idle, indicator1_back: idle })
    if (nb >= 8) hang('train-board', Math.round(nb * 0.5), { train_board_face: 0, train_board_back: 0 })
    if (i === 0 && nb >= 5) hang('clock', Math.round(nb * 0.15))
    if (label >= 0)
      for (let s = P.SIGN_EVERY / 2; s < roofLen; s += P.SIGN_EVERY) hang('number-sign', Math.floor(s / kit.bay), { sign_face: label, sign_back: label })
  }

  for (const f of fans) if (!hung.has(`${f.k}:${f.side}`)) put('canopy-fan', f.s, f.off, ((f.k * 47 + (f.side > 0 ? 29 : 0)) % 120) * (Math.PI / 180))

  // Secondary boards beyond the roof, down the middle, facing the tracks.
  if (named && minW >= 3)
    for (const [from, to] of [
      [P.END_BOARD_IN + 8, r0 - 6],
      [r0 + roofLen + 6, length - P.END_BOARD_IN - 8],
    ])
      for (let s = from + P.BOARD_EVERY / 4; s < to; s += P.BOARD_EVERY) if (!cleared(s - 1, s + 1)) put('secondary-board', s, 0, 0, 1, { secondary_face: station })

  // Shelters beyond the roof, between the secondary boards: down an island's middle, along a single one's back.
  if (equip)
    for (const [from, to] of [
      [P.END_BOARD_IN + 8, r0 - 6],
      [r0 + roofLen + 6, length - P.END_BOARD_IN - 8],
    ])
      for (let s = from + (P.BOARD_EVERY * 3) / 4; s < to; s += equip.place.SHELTER_EVERY) {
        const half = equip.shelter.l / 2
        if (cleared(s - half - 1, s + half + 1)) continue
        if (named && (((s - from - P.BOARD_EVERY / 4) % P.BOARD_EVERY) + P.BOARD_EVERY) % P.BOARD_EVERY < half + 3) continue
        const w = at(sp, s).w
        const off = single ? -single * (w / 2 - equip.shelter.w / 2 - 0.3) : 0
        const near = Math.min(...(facing.length ? facing : [-1, 1]).map((f) => w / 2 - (f * off + equip.shelter.w / 2)))
        if (near < equip.place.CLEAR) continue
        put('shelter', s, off, 0)
      }

  lampPosts(P.END_BOARD_IN, r0 - 3)
  lampPosts(r0 + roofLen + 3, length - P.END_BOARD_IN)

  return { placements: out, floor, length, facing }
}
