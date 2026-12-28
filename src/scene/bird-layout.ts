/**
 * Where the birds are and how they fly (#197), apart from three.js so it can
 * be tested. Crows and pigeons sit in small flocks along the overhead
 * catenary (the wire above the contact wire, where they sit in the reference
 * footage) and take off when a train comes by: up and away from the line into
 * a loose circle, back to the wire once the trains have gone. Black kites
 * circle high over the city in thermals that drift with the wind.
 *
 * Everything is a function of the birds' own clock, so it needs no stepping:
 * a flock only remembers when it took off and when it started back.
 */
import type { WireSample } from './ohe-layout'

export type BirdKind = 'crow' | 'pigeon' | 'kite'
type XZ = [number, number]

/** One in FLOCK_EVERY wire samples has a flock, of FLOCK_BIRDS birds at least FLOCK_GAP_M apart. */
export const FLOCK_EVERY = 7
const FLOCK_BIRDS: [number, number] = [2, 8]
const FLOCK_GAP_M = 0.32
/** Crows to pigeons. */
const CROW_SHARE = 0.55
/** How near a train's nose or tail (m along the line) puts a flock up, by kind. */
export const STARTLE_M: Record<'crow' | 'pigeon', number> = { crow: 25, pigeon: 15 }
/** Seconds to climb from the wire into the circle, and to come back down onto it. */
export const TAKEOFF_S = 2.5
export const LAND_S = 4.5
/** A flock stays up at least this long, and until no train has been near for SETTLE_S (and a little each). */
export const AIRBORNE_S = 9
export const SETTLE_S = 10

export interface Perched {
  x: number
  y: number
  z: number
  /** Which way it faces, radians about up (0 is +x, π/2 is −z: three's yaw). */
  heading: number
  seed: number
}
export interface Flock {
  kind: 'crow' | 'pigeon'
  birds: Perched[]
  /** Where along the line it sits (chainage, m), to tell when a train is near. */
  chainageM: number
  /** Which way is away from the line, flat, unit. */
  away: XZ
  /** The circle it flies: centre, height above the wire, radius, rad/s (signed). */
  centre: XZ
  rise: number
  radius: number
  spin: number
  seed: number
}

export function hash(a: number, b: number, c = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca77)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae3d)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * The flocks on one run of wire. `y(x, z, sag)` is the catenary's height
 * there; `chainage(x, z)` where along the line a point is (or null off it).
 */
export function wireFlocks(
  run: WireSample[],
  runIndex: number,
  y: (x: number, z: number, sag: number) => number,
  chainage: (x: number, z: number) => number | null,
): Flock[] {
  const out: Flock[] = []
  for (let i = 1; i < run.length; i++) {
    const seed = hash(runIndex, i, 11)
    if (seed * FLOCK_EVERY >= 1) continue
    const a = run[i - 1]
    const b = run[i]
    const dx = b.cat[0] - a.cat[0]
    const dz = b.cat[1] - a.cat[1]
    const len = Math.hypot(dx, dz)
    const n = FLOCK_BIRDS[0] + Math.floor(hash(runIndex, i, 12) * (FLOCK_BIRDS[1] - FLOCK_BIRDS[0] + 1))
    // Room for them all at their widest spacing (gap × 1.35), half a metre clear of each end.
    if (len < n * FLOCK_GAP_M * 1.8 * 1.35 + 1) continue
    const c = chainage((a.cat[0] + b.cat[0]) / 2, (a.cat[1] + b.cat[1]) / 2)
    if (c === null) continue
    const kind = hash(runIndex, i, 13) < CROW_SHARE ? 'crow' : 'pigeon'
    // They sit across the wire, all facing one way or (crows, now and then) the other.
    const side = hash(runIndex, i, 14) < 0.5 ? 1 : -1
    const ux = dx / len
    const uz = dz / len
    const away: XZ = [-uz * side, ux * side]
    const facing = Math.atan2(-away[1], away[0])
    // Bunched along a stretch of the span, pigeons closer than crows.
    const gap = kind === 'pigeon' ? FLOCK_GAP_M : FLOCK_GAP_M * 1.8
    const start = 0.5 + hash(runIndex, i, 15) * Math.max(0, len - 1 - n * gap * 1.35)
    const birds: Perched[] = []
    let at = start
    for (let k = 0; k < n; k++) {
      const t = at / len
      const x = a.cat[0] + dx * t
      const z = a.cat[1] + dz * t
      const sag = a.sag + (b.sag - a.sag) * t
      const s = hash(runIndex, i, 20 + k)
      const turned = kind === 'crow' && s < 0.25 ? Math.PI : 0
      birds.push({ x, y: y(x, z, sag), z, heading: facing + turned + (s - 0.5) * 0.5, seed: s })
      at += gap * (0.85 + hash(runIndex, i, 40 + k) * 0.5)
    }
    const r = hash(runIndex, i, 16)
    const radius = (kind === 'pigeon' ? 10 : 13) + r * 10
    const reach = radius + 6 + hash(runIndex, i, 17) * 8
    out.push({
      kind,
      birds,
      chainageM: c,
      away,
      centre: [birds[0].x + away[0] * reach, birds[0].z + away[1] * reach],
      rise: 7 + hash(runIndex, i, 18) * 8,
      radius,
      spin: (kind === 'pigeon' ? 0.55 : 0.4) * (hash(runIndex, i, 19) < 0.5 ? 1 : -1),
      seed,
    })
  }
  return out
}

/** Whether a train is near: any drawn Rake's nose-to-tail span within `m` of the flock along the line. */
export function trainNear(chainageM: number, rakes: { nose: number; tail: number }[], m: number): boolean {
  for (const r of rakes) {
    const lo = Math.min(r.nose, r.tail) - m
    const hi = Math.max(r.nose, r.tail) + m
    if (chainageM >= lo && chainageM <= hi) return true
  }
  return false
}

/**
 * A flock's state on the birds' clock: perched, or up since `up`, coming back
 * since `down`; and whether a train was near at the last step, since it is a
 * train coming near that puts them up: at a busy station one is nearly always
 * near, and they get used to it.
 */
export interface FlockState {
  up: number | null
  down: number | null
  /** The last time a train was near while it was up. */
  lastNear: number
  near: boolean
}
export const PERCHED: FlockState = { up: null, down: null, lastNear: -Infinity, near: false }
/** Up no longer than this, trains or not. */
export const LONGEST_S = 45

/** The flock's state a step on: put up by a train coming near, kept up a while, settled back after. */
export function stepFlock(f: Flock, s: FlockState, now: number, near: boolean): FlockState {
  if (s.up === null) {
    if (near && !s.near) return { up: now, down: null, lastNear: now, near }
    return near === s.near ? s : { ...s, near }
  }
  if (s.down !== null) return now - s.down >= LAND_S ? { ...PERCHED, near } : near === s.near ? s : { ...s, near }
  const lastNear = near ? now : s.lastNear
  const settle = SETTLE_S + f.seed * 60
  const flown = now - s.up
  if (flown >= AIRBORNE_S && (now - lastNear >= settle || flown >= LONGEST_S)) return { up: s.up, down: now, lastNear, near }
  return lastNear === s.lastNear && near === s.near ? s : { up: s.up, down: null, lastNear, near }
}

export interface BirdPose {
  x: number
  y: number
  z: number
  heading: number
  /** Bank, radians, positive rolling toward the inside of a left turn. */
  bank: number
  /** Wing beats: 0 still … 1 flapping; and folded: 0 spread … 1 folded. */
  flap: number
  fold: number
}

const smooth = (e: number) => (e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e))

/** Where bird `k` of a flock is on its circle at time t, up since `up`. */
function onCircle(f: Flock, b: Perched, k: number, t: number, up: number): [number, number, number] {
  // Each starts at the angle of its own perch round the centre, so the climb is short;
  // pigeons keep close together, crows spread out.
  const start = Math.atan2(b.z - f.centre[1], b.x - f.centre[0])
  const spread = f.kind === 'pigeon' ? 0.06 : 0.25
  const a = start + f.spin * (t - up) + k * spread * Math.sign(f.spin)
  const r = f.radius * (1 + (b.seed - 0.5) * (f.kind === 'pigeon' ? 0.15 : 0.5))
  const y = b.y + f.rise + (b.seed - 0.5) * 3 + Math.sin(t * 0.7 + b.seed * 6) * 0.8
  return [f.centre[0] + Math.cos(a) * r, y, f.centre[1] + Math.sin(a) * r]
}

function at(f: Flock, s: FlockState, k: number, t: number): [number, number, number] {
  const b = f.birds[k]
  if (s.up === null) return [b.x, b.y, b.z]
  const c = onCircle(f, b, k, t, s.up)
  if (s.down === null) {
    // Off the wire: a little drop and a climb, out into the circle.
    const e = smooth((t - s.up) / TAKEOFF_S)
    const lift = Math.sin(Math.PI * Math.min(1, (t - s.up) / TAKEOFF_S)) * 1.2
    return [b.x + (c[0] - b.x) * e, b.y + (c[1] - b.y) * e + lift, b.z + (c[2] - b.z) * e]
  }
  const e = smooth((t - s.down) / LAND_S)
  return [c[0] + (b.x - c[0]) * e, c[1] + (b.y - c[1]) * e, c[2] + (b.z - c[2]) * e]
}

/** Bird `k` of a flock at time t, in state s. */
export function flockBird(f: Flock, s: FlockState, k: number, t: number): BirdPose {
  const b = f.birds[k]
  if (s.up === null) return { x: b.x, y: b.y, z: b.z, heading: b.heading, bank: 0, flap: 0, fold: 1 }
  const p = at(f, s, k, t)
  const q = at(f, s, k, t + 0.1)
  let heading = Math.atan2(-(q[2] - p[2]), q[0] - p[0])
  const takeoff = smooth((t - s.up) / (TAKEOFF_S * 0.4))
  const land = s.down === null ? 0 : smooth((t - s.down - LAND_S * 0.7) / (LAND_S * 0.3))
  // Turning back to the perch's heading as it settles on the wire.
  if (land > 0) heading += angleTo(heading, b.heading) * land
  const circling = s.down === null ? smooth((t - s.up - TAKEOFF_S) / 2) : 1 - smooth((t - s.down) / 1.5)
  return {
    x: p[0],
    y: p[1],
    z: p[2],
    heading,
    bank: 0.35 * Math.sign(f.spin) * circling,
    flap: 1 - land * 0.6,
    fold: Math.max(1 - takeoff, land),
  }
}

/** The signed turn from angle a to angle b, within ±π. */
export function angleTo(a: number, b: number): number {
  return ((((b - a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI
}

/** Kites: a thermal or two over some of the city's tiles, each with a few kites. */
export const KITE_TILE_M = 500
export interface Thermal {
  x: number
  z: number
  kites: number
  /** Height above the ground (m) and radius of its lowest kite's circle. */
  height: number
  radius: number
  seed: number
}
export function thermals(tx: number, tz: number): Thermal[] {
  const out: Thermal[] = []
  const n = Math.floor(hash(tx, tz, 101) * 2.4)
  for (let i = 0; i < n; i++) {
    out.push({
      x: (tx + hash(tx, tz, 102 + i)) * KITE_TILE_M,
      z: (tz + hash(tx, tz, 104 + i)) * KITE_TILE_M,
      kites: 2 + Math.floor(hash(tx, tz, 106 + i) * 5),
      height: 45 + hash(tx, tz, 108 + i) * 60,
      radius: 25 + hash(tx, tz, 110 + i) * 30,
      seed: hash(tx, tz, 112 + i),
    })
  }
  return out
}

/** Kite k of a thermal at time t above ground height `ground`: soaring round, a few wing beats now and then. */
export function kite(th: Thermal, k: number, t: number, ground: number): BirdPose {
  const s = hash(Math.floor(th.seed * 1e6), k, 7)
  // The thermal drifts with the wind and back.
  const cx = th.x + Math.sin(t * 0.004 + th.seed * 9) * 60
  const cz = th.z + Math.cos(t * 0.003 + th.seed * 5) * 60
  const r = th.radius * (0.7 + s * 0.8)
  const spin = (0.11 + s * 0.08) * (th.seed < 0.5 ? 1 : -1)
  const a = s * 6.283 + spin * t
  const y = ground + th.height + k * 9 + Math.sin(t * 0.05 + s * 7) * 4
  // Along its circle: the velocity is r·spin·(−sin a, −cos a) in x, z.
  const heading = a + (spin > 0 ? Math.PI / 2 : -Math.PI / 2)
  const beat = Math.sin(t * 0.09 + s * 13)
  return {
    x: cx + Math.cos(a) * r,
    y,
    z: cz - Math.sin(a) * r,
    heading,
    bank: 0.4 * Math.sign(spin),
    flap: beat > 0.88 ? 0.6 : 0,
    fold: 0,
  }
}
