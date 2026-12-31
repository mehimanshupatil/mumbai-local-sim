/**
 * Where a Station's foot-over-bridges stand (#148), and what they put on its
 * platforms: the kit (`pnpm bake:fob`, scripts/fob/) placed across the tracks.
 *
 * A bridge is a straight line across the Station. Where OSM maps footbridges
 * (a footway or path on a bridge) crossing a Station's platforms, each one is
 * fitted with a line through its points; bridges nearer each other than
 * APART along the platforms are one, the one crossing more platforms kept, at
 * most MAX a Station. A Station OSM maps none at gets one, AT of the way along
 * its longest platform, square across it.
 *
 * Each bridge then crosses every platform its line meets within the OSM
 * bridge's reach: its deck from the first platform to the last, on over the
 * tracks beyond the outermost ones, END past their last rail; a pier on each
 * platform, and at a deck's end that stands beyond the platforms; a stair down
 * onto each platform wide enough for one, along it from the deck's side toward
 * its longer end, down its middle (an island) or along its back (a platform
 * with a track along one side only), and the stretch it covers kept clear of
 * the platform's roof and furniture (`clear`, for dressPlatform); and at a
 * deck's end beyond the platforms, a stair down along the bridge. Every piece
 * of a bridge stands at the level of its middle (`ground`). Pure: no
 * three.js, scene metres (+x east, -z north), no heights.
 *
 * The pieces are built with x along the bridge and y across it, so a piece
 * whose +x runs along the bridge's direction b stands turned by
 * yaw = atan2(-b.z, b.x); a stair, whose +y runs down it, by yawOf(its way down).
 */
import { fnv1a } from './hash'
import { clamp } from 'es-toolkit'
import { at, cross, facingSides, inside, RailIndex, right, spine, yawOf, type Placement, type Pt, type Sample, type StationKitInfo } from './platform-layout'

/** The kit's measurements the layout needs (public/models/fob/kit.json). */
export interface FobKitInfo {
  bay: number
  width: number
  soffit: number
  walk: number
  stair: { width: number; run: number; risers: number }
  /** Its footprint's width, roof included, and how far along the platform it runs from the deck's side. */
  escalator?: { width: number; run: number }
  /** Its shaft's footprint: across, and along the platform from the deck's side. */
  lift?: { width: number; depth: number }
  /** Its footprint's width, roof included, and how far along the platform it runs from the deck's side. */
  ramp?: { width: number; run: number }
  place: { MAX: number; APART: number; AT: number; END: number; STAIR_CLEAR: number; ESCALATOR_SHARE?: number; LIFT_SHARE?: number; RAMP_STATIONS?: string[] }
}

/** One bridge across a Station: a line o + t·b, and how far along it the OSM bridge reaches (all of it, for one of our own). */
export interface BridgeLine {
  stationId: string
  o: Pt
  b: Pt
  reach: [number, number]
  /** Whether OSM maps it (false: our own, where OSM maps none). */
  mapped: boolean
}

export interface BridgeDressing {
  placements: Placement[]
  /** By the platform's outline: the stretches along its spine its stair covers. */
  clear: Map<Pt[], [number, number][]>
  /** The deck's two ends, for tests and for keeping the wires' supports clear. */
  ends: [Pt, Pt]
  /** Where each stair comes down onto a platform: its foot, and the platform's index (-1: beyond the platforms). */
  stairs: { foot: Pt; top: Pt; platform: number }[]
  /** Where each escalator comes down onto a platform, the other way along it from its stair. */
  escalators: { foot: Pt; top: Pt; platform: number }[]
  /** Each lift's shaft on a platform: its face against the deck, and its far end. */
  lifts: { foot: Pt; top: Pt; platform: number }[]
  /** Each ramp down onto a platform, the other way along it from its stair, in the escalator's place (RAMP_STATIONS). */
  ramps: { foot: Pt; top: Pt; platform: number }[]
  /** The Station's entrances this bridge gives it (#129): where each booking office stands, and the outline of each piece there. */
  entrances: { office: Pt; outlines: Pt[][] }[]
}

interface Platformish {
  ring: Pt[]
  stationId: string | null
}

/** Two bridges nearer than this along a footway's own line are one bridge's ways. */
const SAME_LINE_M = 6
/** A footway must run this square across a platform (sine of the angle) to cross it. */
const ACROSS = Math.sin((50 * Math.PI) / 180)

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1]
const along = (o: Pt, b: Pt, t: number): Pt => [o[0] + b[0] * t, o[1] + b[1] * t]

/** The main axis of some points: their centre and unit direction. */
function axis(pts: Pt[]): { c: Pt; d: Pt } {
  const n = pts.length
  const c: Pt = [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n]
  let xx = 0
  let xz = 0
  let zz = 0
  for (const [x, z] of pts) {
    xx += (x - c[0]) ** 2
    xz += (x - c[0]) * (z - c[1])
    zz += (z - c[1]) ** 2
  }
  const ang = 0.5 * Math.atan2(2 * xz, xx - zz)
  return { c, d: [Math.cos(ang), Math.sin(ang)] }
}

/** A platform's spine and length, kept per ring. */
function spineOf(cache: Map<Pt[], Sample[]>, ring: Pt[]): Sample[] {
  let sp = cache.get(ring)
  if (!sp) cache.set(ring, (sp = spine(ring)))
  return sp
}

/**
 * Every Station's bridges, from OSM's footbridges (`ways`: footways and paths on
 * bridges, scene metres) and its platforms.
 */
export function bridgeLines(platforms: Platformish[], ways: Pt[][], place: FobKitInfo['place']): BridgeLine[] {
  const byStation = new Map<string, Pt[][]>()
  for (const p of platforms) if (p.stationId) byStation.set(p.stationId, [...(byStation.get(p.stationId) ?? []), p.ring])
  const cache = new Map<Pt[], Sample[]>()
  const out: BridgeLine[] = []
  for (const [stationId, rings] of byStation) {
    const plats = rings.map((ring) => ({ ring, sp: spineOf(cache, ring) })).filter((p) => p.sp.length >= 3)
    if (!plats.length) continue
    // The Station's main axis, along its platforms: where each bridge stands along it.
    const main = axis(rings.flat())
    const lo = rings.flat().reduce((m, p) => Math.min(m, dot(sub(p, main.c), main.d)), Infinity)
    const hi = rings.flat().reduce((m, p) => Math.max(m, dot(sub(p, main.c), main.d)), -Infinity)
    const wide = rings.flat().reduce((m, p) => Math.max(m, Math.abs(dot(sub(p, main.c), right(main.d)))), 0)
    const candidates: { line: BridgeLine; crossed: number; s: number }[] = []
    for (const way of ways) {
      // The way's points over the Station, near enough its platforms.
      const pts = way.filter((p) => {
        const u = dot(sub(p, main.c), main.d)
        return u > lo - 10 && u < hi + 10 && Math.abs(dot(sub(p, main.c), right(main.d))) < wide + 25
      })
      if (pts.length < 2) continue
      const { c, d } = axis(pts)
      const ts = pts.map((p) => dot(sub(p, c), d))
      const reach: [number, number] = [Math.min(...ts), Math.max(...ts)]
      if (reach[1] - reach[0] < 3) continue
      // The platforms it crosses, square enough across them.
      let crossed = 0
      for (const { ring, sp } of plats) {
        const q = at(sp, sp[sp.length - 1].s / 2)
        if (Math.abs(q.d[0] * d[1] - q.d[1] * d[0]) < ACROSS) continue
        const t = cross(ring, c, d)
        if (t && t[1] > reach[0] - 1 && t[0] < reach[1] + 1) crossed++
      }
      if (!crossed) continue
      candidates.push({ line: { stationId, o: c, b: d, reach, mapped: true }, crossed, s: dot(sub(c, main.c), main.d) })
    }
    // Ways of one bridge, end to end along one line: joined, their reaches together.
    const joined: typeof candidates = []
    for (const cand of candidates.sort((p, q) => p.s - q.s)) {
      const same = joined.find((j) => {
        const off = Math.abs(dot(sub(cand.line.o, j.line.o), right(j.line.b)))
        return off < SAME_LINE_M && Math.abs(dot(cand.line.b, j.line.b)) > 0.95
      })
      if (!same) {
        joined.push({ ...cand, line: { ...cand.line } })
        continue
      }
      const flip = dot(cand.line.b, same.line.b) < 0 ? -1 : 1
      const t0 = dot(sub(cand.line.o, same.line.o), same.line.b)
      const r = [t0 + flip * cand.line.reach[0], t0 + flip * cand.line.reach[1]]
      same.line.reach = [Math.min(same.line.reach[0], ...r), Math.max(same.line.reach[1], ...r)]
      same.crossed = Math.max(same.crossed, cand.crossed)
    }
    // The ones crossing most platforms first, each at least APART from those kept.
    const kept: typeof candidates = []
    for (const j of joined.sort((p, q) => q.crossed - p.crossed || q.line.reach[1] - q.line.reach[0] - (p.line.reach[1] - p.line.reach[0]) || p.s - q.s)) {
      if (kept.length >= place.MAX) break
      if (kept.some((k) => Math.abs(k.s - j.s) < place.APART)) continue
      kept.push(j)
    }
    if (kept.length) {
      for (const k of kept.sort((p, q) => p.s - q.s)) out.push(k.line)
      continue
    }
    // None mapped: our own, AT of the way along the longest platform, square across it.
    const longest = plats.map((p) => p.sp).reduce((m, sp) => (sp[sp.length - 1].s > m[m.length - 1].s ? sp : m))
    const q = at(longest, longest[longest.length - 1].s * place.AT)
    out.push({ stationId, o: q.c, b: right(q.d), reach: [-Infinity, Infinity], mapped: false })
  }
  return out
}

/** A stair beyond the platforms keeps this far from every rail. */
const END_STAIR_CLEAR_M = 1.7

/** A stair's outline on the ground, from its top and foot: its corners and the middle of each long side. */
export function stairCorners(top: Pt, foot: Pt, w: number): Pt[] {
  const d: Pt = [foot[0] - top[0], foot[1] - top[1]]
  const l = Math.hypot(d[0], d[1]) || 1
  const n: Pt = [(-d[1] / l) * (w / 2), (d[0] / l) * (w / 2)]
  const out: Pt[] = []
  for (const f of [0, 0.5, 1]) {
    const p: Pt = [top[0] + d[0] * f, top[1] + d[1] * f]
    out.push([p[0] + n[0], p[1] + n[1]], [p[0] - n[0], p[1] - n[1]])
  }
  return out
}

/** Whether a stair's outline lies on the platform (if one), and this far from every rail. */
function fits(outline: Pt[], ring: Pt[] | null, rails: RailIndex, clearM: number): boolean {
  return outline.every((p) => (!ring || inside(ring, p)) && rails.nearest(p) > clearM)
}

/** A box's outline on the ground: its middle, the way its +x faces, half its depth (x) and half its length (y). */
function box(c: Pt, x: Pt, hx: number, hy: number): Pt[] {
  const y: Pt = [-x[1], x[0]]
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [0, -1],
    [0, 1],
  ].map(([i, j]) => [c[0] + x[0] * hx * i + y[0] * hy * j, c[1] + x[1] * hx * i + y[1] * hy * j] as Pt)
}

/** A piece whose +x faces v stands turned by this. */
const facingYaw = (v: Pt) => Math.atan2(-v[1], v[0])

/**
 * A Station's entrance at the foot of a stair coming down beyond its tracks
 * (#129), each piece kept RAIL_CLEAR from every rail or left out: the booking
 * office past the foot, its windows facing it; ATVMS ticket machines beside the
 * foot facing across it; the entrance indicator across from them. None without
 * the office.
 */
function entrance(foot: Pt, d: Pt, stairW: number, equip: StationKitInfo, rails: RailIndex, ground?: Pt, platforms: Pt[][] = [], onRoad?: (p: Pt) => boolean) {
  const P = equip.place
  const n = right(d)
  const at = (u: number, v: number): Pt => [foot[0] + d[0] * u + n[0] * v, foot[1] + d[1] * u + n[1] * v]
  const ok = (outline: Pt[]) => outline.every((p) => rails.nearest(p) > P.RAIL_CLEAR && !platforms.some((r) => inside(r, p)))
  const placements: Placement[] = []
  const outlines: Pt[][] = []
  const O = equip.office
  const office = at(2.5 + O.d / 2, 0)
  const back: Pt = [-d[0], -d[1]]
  // Its footprint, the canopy slab over its windows included.
  const officeOutline = box(at(2.5 + (O.d - O.over) / 2, 0), back, (O.d + O.over) / 2, O.l / 2)
  if (!ok(officeOutline)) return null
  placements.push({ piece: 'booking-office', x: office[0], z: office[1], yaw: facingYaw(back), scaleX: 1, ...(ground && { ground }) })
  outlines.push(officeOutline)
  const side = stairW / 2 + 1.2
  for (let i = 0; i < P.ATVMS; i++) {
    const c = at(1.2 + i * (equip.atvm.w + 0.3), side)
    const face: Pt = [-n[0], -n[1]]
    const outline = box(c, face, equip.atvm.d / 2 + 0.6, equip.atvm.w / 2)
    if (!ok(outline)) continue
    placements.push({ piece: 'atvm', x: c[0], z: c[1], yaw: facingYaw(face), scaleX: 1, ...(ground && { ground }) })
    outlines.push(outline)
  }
  // The board runs along the way in, ending short of the office's canopy.
  const ind = at(2.5 - O.over - equip.entrance.w / 2 - 0.4, -side - 0.3)
  const indOutline = box(ind, n, 0.3, equip.entrance.w / 2)
  if (ok(indOutline)) {
    placements.push({ piece: 'entrance-indicator', x: ind[0], z: ind[1], yaw: facingYaw(n), scaleX: 1, ...(ground && { ground }) })
    outlines.push(indOutline)
  }
  // The hawkers off the streets' roads and footpaths, which the city lays above the ground.
  placements.push(...hawkers(at, n, side, equip, (o) => ok(o) && !(onRoad && o.some(onRoad)), outlines))
  return { placements, office, outlines }
}

/** Whether two footprints (box()'s, corners first) overlap. */
function overlaps(a: Pt[], b: Pt[]): boolean {
  const [ra, rb] = [a.slice(0, 4), b.slice(0, 4)]
  return a.some((p) => inside(rb, p)) || b.some((p) => inside(ra, p))
}

/**
 * The hawkers along both sides of an entrance's way in, past its machines and
 * indicator: handcarts, spreads and tarp stalls, each facing the way in, a
 * number and kinds and colours by the entrance's hash, each kept clear (`ok`)
 * and off every footprint already there, which it joins; on the street's
 * ground under its own spot (`onGround`), not at the platform's height.
 */
function hawkers(at: (u: number, v: number) => Pt, n: Pt, side: number, equip: StationKitInfo, ok: (o: Pt[]) => boolean, outlines: Pt[][]): Placement[] {
  const H = equip.hawkers
  const P = equip.place
  if (!H || !P.HAWKERS) return []
  const origin = at(0, 0)
  let h = hash(`${origin[0].toFixed(0)},${origin[1].toFixed(0)}:hawkers`)
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0
    h = (h ^ (h >>> 13)) >>> 0
    return h / 2 ** 32
  }
  const [lo, hi] = P.HAWKERS
  const want = lo + Math.floor(next() * (hi - lo + 1))
  const kinds = Object.keys(H.pieces)
  const every = P.HAWKER_EVERY ?? 2.9
  const out: Placement[] = []
  for (let k = 0; out.length < want && k < 2 * want + 4; k++) {
    const piece = kinds[Math.floor(next() * kinds.length)]
    const [along, across] = H.pieces[piece]
    const sgn = k % 2 === 0 ? 1 : -1
    const v = sgn * (side + equip.atvm.d + 0.6 + (P.HAWKER_OUT ?? 2) + across / 2)
    const c = at(0.8 + Math.floor(k / 2) * every + along / 2 - 1, v)
    const face: Pt = [-n[0] * sgn, -n[1] * sgn]
    const outline = box(c, face, across / 2, along / 2)
    if (!ok(outline) || outlines.some((o) => overlaps(o, outline))) continue
    const paint: Record<string, string> = { hk_tarp: H.tarps[Math.floor(next() * H.tarps.length)], hk_cloth: H.cloths[Math.floor(next() * H.cloths.length)] }
    out.push({ piece, x: c[0], z: c[1], yaw: facingYaw(face), scaleX: 1, paint, onGround: true })
    outlines.push(outline)
  }
  return out
}

/** A small stable hash, for each bridge's own choice of deck and roof. */
const hash = fnv1a

/** Distance along a spine nearest to p. */
function sAt(sp: Sample[], p: Pt): number {
  let best = 0
  let bd = Infinity
  for (let i = 0; i < sp.length - 1; i++) {
    const a = sp[i].c
    const e = sub(sp[i + 1].c, a)
    const l2 = dot(e, e) || 1
    const f = clamp(dot(sub(p, a), e) / l2, 0, 1)
    const d = Math.hypot(p[0] - a[0] - e[0] * f, p[1] - a[1] - e[1] * f)
    if (d < bd) {
      bd = d
      best = sp[i].s + (sp[i + 1].s - sp[i].s) * f
    }
  }
  return best
}

/** One bridge across a Station's platforms: its pieces, and what it keeps clear on them. */
/** Where ramps may go as a bridge is dressed: the platforms still without one (used up as they get one), and whether a stretch of a platform is taken by another bridge. */
export interface RampChoice {
  on: Set<number>
  blocked: (ring: Pt[], sp: Sample[], span: [number, number]) => boolean
}

export function dressBridge(line: BridgeLine, platforms: Platformish[], kit: FobKitInfo, rails: RailIndex, equip?: StationKitInfo, onRoad?: (p: Pt) => boolean, ramps?: RampChoice): BridgeDressing | null {
  const { o, b } = line
  const P = kit.place
  const cache = new Map<Pt[], Sample[]>()
  // The platforms it crosses, in order along it.
  const crossed: { i: number; t: [number, number]; sp: Sample[] }[] = []
  platforms.forEach((p, i) => {
    if (p.stationId !== line.stationId) return
    const sp = spineOf(cache, p.ring)
    if (sp.length < 3) return
    const t = cross(p.ring, o, b)
    if (!t || t[1] - t[0] < 2.5) return
    if (t[1] < line.reach[0] - 2 || t[0] > line.reach[1] + 2) return
    crossed.push({ i, t, sp })
  })
  if (!crossed.length) return null
  crossed.sort((p, q) => p.t[0] - q.t[0])
  // On from the outermost platforms over the tracks beyond, END past their last rail.
  const beyond = (from: number, dir: 1 | -1): number | null => {
    let last: number | null = null
    for (let d = 1; d <= 30; d += 0.5) {
      const t = from + dir * d
      if (rails.nearest(along(o, b, t)) < 0.9) last = t
      else if (last === null ? d > 8 : Math.abs(t - last) > 8) break
    }
    return last === null ? null : last + dir * P.END
  }
  const first = crossed[0].t[0]
  const last = crossed[crossed.length - 1].t[1]
  const outLo = beyond(first, -1)
  const outHi = beyond(last, 1)
  const lo = outLo ?? first + 0.6
  const hi = outHi ?? last - 0.6
  if (hi - lo < kit.bay) return null
  const mid = along(o, b, (lo + hi) / 2)
  const h = hash(`${line.stationId}:${Math.round(o[0])},${Math.round(o[1])}`)
  const yaw = Math.atan2(-b[1], b[0])
  const out: Placement[] = []
  const put = (piece: string, t: number, scaleX = 1, paint?: Record<string, string>) => {
    const [x, z] = along(o, b, t)
    out.push({ piece, x, z, yaw, scaleX, ground: mid, ...(paint && { paint }) })
  }
  // The deck, bay by bay, stretched to fit; the older truss at some, a bright roof at some.
  const n = Math.max(1, Math.round((hi - lo) / kit.bay))
  const sx = (hi - lo) / n / kit.bay
  const span = h % 3 === 0 ? 'fob-span-truss' : 'fob-span'
  const paint = span === 'fob-span' && h % 5 === 1 ? { fob_roof: 'fob_roof_bright' } : undefined
  for (let k = 0; k < n; k++) put(span, lo + k * kit.bay * sx, sx, paint)

  const clear = new Map<Pt[], [number, number][]>()
  const stairs: BridgeDressing['stairs'] = []
  const escalators: BridgeDressing['escalators'] = []
  // An escalator beside each stair onto a platform, at some bridges.
  const withEscalators = !!kit.escalator && (h >>> 8) % 1000 < (P.ESCALATOR_SHARE ?? 0) * 1000
  // Where none comes down, a lift there at some of the rest.
  const withLifts = !!kit.lift && (h >>> 18) % 1000 < (P.LIFT_SHARE ?? 0) * 1000
  const lifts: BridgeDressing['lifts'] = []
  const rampList: BridgeDressing['ramps'] = []
  const entrances: BridgeDressing['entrances'] = []
  const sw = kit.stair.width
  const side = kit.width / 2 + 0.14
  for (const c of crossed) {
    const length = c.sp[c.sp.length - 1].s
    const centre = along(o, b, (c.t[0] + c.t[1]) / 2)
    const s0 = sAt(c.sp, centre)
    const q = at(c.sp, s0)
    const r = right(q.d)
    const facing = facingSides(c.sp, rails)
    // Down its middle, or along the back of a platform with a track along one side.
    let off: number | null = null
    if (facing.length === 1) {
      if (q.w >= sw + P.STAIR_CLEAR + 0.6) off = -facing[0] * (q.w / 2 - sw / 2 - 0.3)
    } else if (q.w >= sw + 2 * P.STAIR_CLEAR) off = 0
    // Toward its longer end, or the other way if it fits only there: on the platform, clear of its tracks.
    const ring = platforms[c.i].ring
    let busy: [number, number] | null = null
    const first = s0 < length / 2 ? 1 : -1
    for (const dir of off === null ? [] : [first, -first]) {
      const sTop = s0 + dir * side
      const sFoot = sTop + dir * kit.stair.run
      if (sFoot < 0.5 || sFoot > length - 0.5) continue
      const point = (sAlong: number): Pt => {
        const qq = at(c.sp, sAlong)
        const rr = right(qq.d)
        return [qq.c[0] + rr[0] * off!, qq.c[1] + rr[1] * off!]
      }
      const top = point(sTop)
      const foot = point(sFoot)
      if (!fits(stairCorners(top, foot, sw), ring, rails, P.STAIR_CLEAR)) continue
      const qt = at(c.sp, sTop)
      out.push({ piece: 'fob-stair', x: top[0], z: top[1], yaw: yawOf([qt.d[0] * dir, qt.d[1] * dir]), scaleX: 1, ground: mid })
      stairs.push({ foot, top, platform: c.i })
      clear.set(ring, [...(clear.get(ring) ?? []), [Math.min(sTop, sFoot) - 1, Math.max(sTop, sFoot) + 1]])
      // The escalator down the other way, in the stair's line, where it fits as a stair does; else, at some, a lift there.
      const other = (piece: string, w: number, run: number, into: BridgeDressing['lifts'], free?: (span: [number, number]) => boolean) => {
        const eTop = s0 - dir * side
        const eFoot = eTop - dir * run
        if (eFoot < 0.5 || eFoot > length - 0.5) return false
        if (free && !free([Math.min(eTop, eFoot) - 1, Math.max(eTop, eFoot) + 1])) return false
        const [et, ef] = [point(eTop), point(eFoot)]
        if (!fits(stairCorners(et, ef, w), ring, rails, P.STAIR_CLEAR)) return false
        const qe = at(c.sp, eTop)
        out.push({ piece, x: et[0], z: et[1], yaw: yawOf([-qe.d[0] * dir, -qe.d[1] * dir]), scaleX: 1, ground: mid })
        into.push({ foot: ef, top: et, platform: c.i })
        clear.set(ring, [...(clear.get(ring) ?? []), [Math.min(eTop, eFoot) - 1, Math.max(eTop, eFoot) + 1]])
        return true
      }
      // A ramp there first, where the Station has them and this platform has none yet.
      const ramped = !!ramps && !!kit.ramp && ramps.on.has(c.i) && other('fob-ramp', kit.ramp.width, kit.ramp.run, rampList, (span) => !ramps.blocked(ring, c.sp, span))
      if (ramped) ramps!.on.delete(c.i)
      const escalated = !ramped && withEscalators && other('fob-escalator', kit.escalator!.width, kit.escalator!.run, escalators)
      if (!ramped && !escalated && withLifts) other('fob-lift', kit.lift!.width, kit.lift!.depth, lifts)
      // Where it stands across the bridge's line, to keep the pier off it.
      const tc = dot(sub([q.c[0] + r[0] * off!, q.c[1] + r[1] * off!], o), b)
      busy = [tc - sw / 2 - 0.5, tc + sw / 2 + 0.5]
      break
    }
    // A pier on the platform: in its middle, or the widest stretch the stair leaves.
    const free: [number, number][] = []
    const [a0, a1] = [c.t[0] + 0.7, c.t[1] - 0.7]
    if (!busy) free.push([a0, a1])
    else {
      if (busy[0] > a0) free.push([a0, Math.min(a1, busy[0])])
      if (busy[1] < a1) free.push([Math.max(a0, busy[1]), a1])
    }
    const best = free.filter(([p, q2]) => q2 - p >= 0).sort((p, q2) => q2[1] - q2[0] - (p[1] - p[0]))[0]
    if (best && best[0] >= lo && best[1] <= hi) put('fob-pier', (best[0] + best[1]) / 2)
  }
  // Beyond the platforms: a pier at the deck's end and a stair down along the bridge.
  for (const [end, dir, out_] of [
    [lo, -1, outLo],
    [hi, 1, outHi],
  ] as const) {
    if (out_ === null) continue
    put('fob-pier', end - dir * 0.4)
    // On along the bridge, or turned to either side along the tracks: whichever lands clear of every rail.
    const n = right(b)
    const ways: { top: Pt; d: Pt }[] = [
      { top: along(o, b, end), d: [b[0] * dir, b[1] * dir] },
      ...[1, -1].map((k) => {
        const e = along(o, b, end - dir * (sw / 2 + 0.2))
        return { top: [e[0] + n[0] * k * side, e[1] + n[1] * k * side] as Pt, d: [n[0] * k, n[1] * k] as Pt }
      }),
    ]
    for (const w of ways) {
      const foot: Pt = [w.top[0] + w.d[0] * kit.stair.run, w.top[1] + w.d[1] * kit.stair.run]
      if (!fits(stairCorners(w.top, foot, sw), null, rails, END_STAIR_CLEAR_M)) continue
      out.push({ piece: 'fob-stair', x: w.top[0], z: w.top[1], yaw: yawOf(w.d), scaleX: 1, ground: mid })
      stairs.push({ foot, top: w.top, platform: -1 })
      if (equip) {
        const e = entrance(foot, w.d, sw, equip, rails, mid, platforms.map((q) => q.ring), onRoad)
        if (e) {
          out.push(...e.placements)
          entrances.push({ office: e.office, outlines: e.outlines })
        }
      }
      break
    }
  }
  return { placements: out, clear, ends: [along(o, b, lo), along(o, b, hi)], stairs, escalators, lifts, ramps: rampList, entrances }
}

/** Every Station's bridges, placed: from OSM's footbridges (footbridgeWays) and the platforms. */
export function stationBridges(platforms: Platformish[], rails: Pt[][], ways: Pt[][], kit: FobKitInfo, equip?: StationKitInfo, onRoad?: (p: Pt) => boolean): { line: BridgeLine; dressing: BridgeDressing }[] {
  const index = new RailIndex(rails)
  const out: { line: BridgeLine; dressing: BridgeDressing }[] = []
  for (const line of bridgeLines(platforms, ways, kit.place)) {
    const dressing = dressBridge(line, platforms, kit, index, equip, onRoad)
    if (dressing) out.push({ line, dressing })
  }
  // The ramps, once every bridge stands: a ramp's long run must keep off the other bridges' stretches and from under their decks.
  if (kit.ramp)
    for (const id of kit.place.RAMP_STATIONS ?? []) {
      const here = out.filter((x) => x.line.stationId === id)
      const on = new Set(platforms.flatMap((p, i) => (p.stationId === id ? [i] : [])))
      for (const x of here) {
        const others = here.filter((y) => y !== x)
        const blocked = (ring: Pt[], sp: Sample[], [a, z]: [number, number]) =>
          others.some((y) => {
            if ((y.dressing.clear.get(ring) ?? []).some(([p, q]) => p < z && q > a)) return true
            const t = cross(ring, y.line.o, y.line.b)
            if (!t) return false
            const s = sAt(sp, along(y.line.o, y.line.b, (t[0] + t[1]) / 2))
            return s + kit.width / 2 + 1.5 > a && s - kit.width / 2 - 1.5 < z
          })
        x.dressing = dressBridge(x.line, platforms, kit, index, equip, onRoad, { on, blocked }) ?? x.dressing
      }
    }
  if (equip) for (const b of out) if (!out.some((o) => o.line.stationId === b.line.stationId && o.dressing.entrances.length)) streetEntrance(b, out, platforms, index, equip, onRoad)
  return out
}

/**
 * A Station none of whose bridges comes down beyond its tracks gets its entrance
 * behind a platform with a track along one side only, at a stair: past the
 * platform's back edge, on the street, the office facing the platform; failing
 * that, past the end of a platform where its tracks end (a terminus's concourse).
 */
function streetEntrance(first: { line: BridgeLine; dressing: BridgeDressing }, all: { line: BridgeLine; dressing: BridgeDressing }[], platforms: Platformish[], rails: RailIndex, equip: StationKitInfo, onRoad?: (p: Pt) => boolean) {
  const rings = platforms.map((p) => p.ring)
  for (const b of all) {
    if (b.line.stationId !== first.line.stationId) continue
    for (const st of b.dressing.stairs) {
      if (st.platform < 0) continue
      const sp = spine(platforms[st.platform].ring)
      if (sp.length < 3) continue
      const facing = facingSides(sp, rails)
      if (facing.length !== 1) continue
      // Out through the platform's back edge, beside the stair's foot.
      const q = at(sp, sAt(sp, st.foot))
      const r = right(q.d)
      const back: Pt = [-r[0] * facing[0], -r[1] * facing[0]]
      const edge: Pt = [q.c[0] + back[0] * (q.w / 2), q.c[1] + back[1] * (q.w / 2)]
      const e = entrance(edge, back, 0, equip, rails, undefined, rings, onRoad)
      if (!e) continue
      b.dressing.placements.push(...e.placements)
      b.dressing.entrances.push({ office: e.office, outlines: e.outlines })
      return
    }
  }
  for (const p of platforms) {
    if (p.stationId !== first.line.stationId) continue
    const sp = spine(p.ring)
    if (sp.length < 3) continue
    for (const q of [sp[0], sp[sp.length - 1]]) {
      const out: Pt = q === sp[0] ? [-q.d[0], -q.d[1]] : q.d
      const edge: Pt = [q.c[0] + out[0] * 1.5, q.c[1] + out[1] * 1.5]
      const e = entrance(edge, out, 0, equip, rails, undefined, rings, onRoad)
      if (!e) continue
      first.dressing.placements.push(...e.placements)
      first.dressing.entrances.push({ office: e.office, outlines: e.outlines })
      return
    }
  }
}
