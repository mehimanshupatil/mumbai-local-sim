/**
 * Where the OSM rails join, and which piece of the track kit (`pnpm bake:track`,
 * `public/models/track/kit.json`) is laid there. Pure geometry, no three.js.
 *
 * OSM maps a turnout as a node three rail ways share, a diamond as a node two
 * ways cross at, and the end of a siding as a way's dead end. A scissors
 * crossover is a diamond whose four branches each reach a turnout within a
 * crossover's length: it is laid as one piece, and those four turnouts are not.
 */
type Point = [number, number]

export interface RailWay {
  /** The way's own vertices in scene metres (x, z), not resampled. */
  points: Point[]
  /** OSM `service`: siding, yard, spur, crossover; none on a running line. */
  service?: string
}

export interface KitPiece {
  kind?: string
  n?: number
  side?: string
  centres?: number
  length: number
  ends: { x: number; y: number; heading: number }[]
}

export interface Kit {
  gauge: number
  rail: { profile: [number, number][]; foot_z: number; top_z: number }
  sleeper: { pitch: number; length: number }
  pieces: Record<string, KitPiece>
}

/**
 * One piece laid in the scene. The kit's frame (Blender x across, y along, as
 * three.js loads it: x across, -z along) is put at `x`, `z`, turned so its
 * along axis points along `heading` (a unit vector in x, z), and stretched
 * across by `scaleX` (negative: mirrored). `offset` is the point of the piece,
 * in its own three.js frame, that lands at (x, z).
 */
export interface Placement {
  piece: string
  x: number
  z: number
  heading: Point
  scaleX: number
  offset: [number, number, number]
}

/** Coordinates closer than this are one OSM node. */
const NODE_KEY_M = 0.01
/** How far along a branch its direction is measured. */
const BRANCH_DIR_M = 15
/** A turnout diverging flatter than this is a 1 in 12; steeper, a 1 in 8.5. */
const TURNOUT_12_MAX = (5.6 * Math.PI) / 180
/** Steeper than this is not a turnout the kit has (a yard drawn coarsely). */
const TURNOUT_MAX = (20 * Math.PI) / 180
/** A diamond's four branches reach their turnouts within this: a scissors. */
const SCISSORS_REACH_M = 45
/** A dead end of a service track gets a buffer stop; a running line's dead end is the map's edge. */
const BUFFER_SERVICES = new Set(['siding', 'yard', 'spur'])

const key = ([x, z]: Point) => `${Math.round(x / NODE_KEY_M)},${Math.round(z / NODE_KEY_M)}`
const unit = ([x, z]: Point): Point => {
  const l = Math.hypot(x, z) || 1
  return [x / l, z / l]
}
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1]
/** Left of a heading, seen from above. */
const leftOf = ([x, z]: Point): Point => [z, -x]

interface Branch {
  way: number
  /** Vertex the branch leaves from, and the step along the way (+1 or -1). */
  at: number
  step: 1 | -1
}

export function findJoins(ways: RailWay[], kit: Kit): Placement[] {
  // Every vertex, and the branches leaving it: two from a vertex inside a way, one from its end.
  const branches = new Map<string, Branch[]>()
  const nodeAt = new Map<string, Point>()
  ways.forEach((w, way) => {
    w.points.forEach((p, at) => {
      const k = key(p)
      nodeAt.set(k, p)
      const list = branches.get(k) ?? []
      if (at > 0) list.push({ way, at, step: -1 })
      if (at < w.points.length - 1) list.push({ way, at, step: 1 })
      branches.set(k, list)
    })
  })
  const degree = (p: Point) => branches.get(key(p))?.length ?? 0

  /** Walk a branch until it reaches another join or runs `maxM`; where it got, and how far. */
  const walk = (b: Branch, maxM: number): { end: Point; m: number; join: boolean } => {
    const pts = ways[b.way].points
    let m = 0
    let i = b.at
    while (i + b.step >= 0 && i + b.step < pts.length) {
      const next = i + b.step
      const d = Math.hypot(pts[next][0] - pts[i][0], pts[next][1] - pts[i][1])
      if (m + d >= maxM) {
        const t = (maxM - m) / (d || 1)
        return { end: [pts[i][0] + (pts[next][0] - pts[i][0]) * t, pts[i][1] + (pts[next][1] - pts[i][1]) * t], m: maxM, join: false }
      }
      m += d
      i = next
      if (degree(pts[i]) !== 2) return { end: pts[i], m, join: true }
    }
    return { end: pts[i], m, join: false }
  }
  const direction = (from: Point, b: Branch): Point => {
    const { end } = walk(b, BRANCH_DIR_M)
    return unit([end[0] - from[0], end[1] - from[1]])
  }

  const out: Placement[] = []
  const done = new Set<string>()
  const turnoutsTaken = new Set<string>()
  const scissorsName = Object.keys(kit.pieces).find((n) => kit.pieces[n].kind === 'scissors')
  const scissors = scissorsName ? kit.pieces[scissorsName] : undefined
  const diamonds = Object.entries(kit.pieces)
    .filter(([, p]) => p.kind === 'diamond')
    .map(([name, p]) => ({ name, angle: Math.atan(1 / (p.n ?? 1)) }))

  // Diamonds and scissors first: a scissors takes its four turnouts.
  for (const [k, bs] of branches) {
    if (bs.length !== 4 || done.has(k)) continue
    done.add(k)
    const at = nodeAt.get(k)!
    const dirs = bs.map((b) => direction(at, b))
    // Pair the branches into two lines: each with the one most nearly opposite it.
    const [a0, ...rest] = [0, 1, 2, 3]
    const a1 = rest.reduce((best, i) => (dot(dirs[a0], dirs[i]) < dot(dirs[a0], dirs[best]) ? i : best), rest[0])
    const [b0, b1] = rest.filter((i) => i !== a1)
    const p = unit([dirs[a1][0] - dirs[a0][0], dirs[a1][1] - dirs[a0][1]])
    let q = unit([dirs[b1][0] - dirs[b0][0], dirs[b1][1] - dirs[b0][1]])
    if (dot(p, q) < 0) q = [-q[0], -q[1]]
    const theta = Math.acos(Math.min(1, dot(p, q)))
    const reach = bs.map((b) => walk(b, SCISSORS_REACH_M))
    if (scissors && scissorsName && reach.every((r) => r.join && degree(r.end) === 3)) {
      // The two Tracks run along the bisector; how far apart, from the four turnouts' laterals.
      const h = unit([p[0] + q[0], p[1] + q[1]])
      const left = leftOf(h)
      const lat = reach.map((r) => dot([r.end[0] - at[0], r.end[1] - at[1]], left))
      const centres = Math.max(...lat) - Math.min(...lat)
      const D = scissors.centres ?? 4.7
      const yMid = (scissors.length - 6) / 2
      out.push({
        piece: scissorsName,
        x: at[0],
        z: at[1],
        heading: h,
        scaleX: centres > 1 ? centres / D : 1,
        // The piece's middle, between its Tracks: Blender (-D/2, yMid) is three.js (-D/2, 0, -yMid).
        offset: [-D / 2, 0, -yMid],
      })
      for (const r of reach) turnoutsTaken.add(key(r.end))
      continue
    }
    if (!diamonds.length) continue
    const best = diamonds.reduce((b, d) => (Math.abs(d.angle - theta) < Math.abs(b.angle - theta) ? d : b))
    if (Math.abs(best.angle - theta) > 0.06) continue // steeper or flatter than any the kit has
    // The kit's second track crosses to the right of the first going forward; mirror for the left.
    out.push({ piece: best.name, x: at[0], z: at[1], heading: p, scaleX: dot(q, leftOf(p)) > 0 ? -1 : 1, offset: [0, 0, 0] })
  }

  for (const [k, bs] of branches) {
    if (done.has(k)) continue
    const at = nodeAt.get(k)!
    if (bs.length === 3 && !turnoutsTaken.has(k)) {
      const dirs = bs.map((b) => direction(at, b))
      // The through route: the two branches most nearly opposite; the third diverges.
      const pairs: [number, number, number][] = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 2, 0],
      ]
      const [i, j, d] = pairs.reduce((b, c) => (dot(dirs[c[0]], dirs[c[1]]) < dot(dirs[b[0]], dirs[b[1]]) ? c : b))
      // The heel side is the through branch the diverging one leaves alongside.
      const heel = dot(dirs[i], dirs[d]) > dot(dirs[j], dirs[d]) ? dirs[i] : dirs[j]
      const alpha = Math.acos(Math.min(1, dot(heel, dirs[d])))
      if (alpha > TURNOUT_MAX) continue
      const n = alpha < TURNOUT_12_MAX ? '12' : '8.5'
      const side = dot(dirs[d], leftOf(heel)) > 0 ? 'L' : 'R'
      const piece = `turnout-${n}-${side}`
      if (!kit.pieces[piece]) continue
      out.push({ piece, x: at[0], z: at[1], heading: heel, scaleX: 1, offset: [0, 0, 0] })
    } else if (bs.length === 1) {
      const b = bs[0]
      if (!BUFFER_SERVICES.has(ways[b.way].service ?? '') || !kit.pieces['buffer-stop']) continue
      const into = direction(at, b)
      // Facing into the dead end; the buffer beam is at the piece's far end.
      out.push({
        piece: 'buffer-stop',
        x: at[0],
        z: at[1],
        heading: [-into[0], -into[1]],
        scaleX: 1,
        // Blender y = length is three.js z = -length.
        offset: [0, 0, -kit.pieces['buffer-stop'].length],
      })
    }
  }
  return out
}

/**
 * A placed piece's footprint, as a test: whether a scene point lies on the
 * piece, so plain track is not laid through it.
 */
export function footprint(p: Placement, kit: Kit): (x: number, z: number) => boolean {
  const piece = kit.pieces[p.piece]
  const xs = [0, ...piece.ends.map((e) => e.x)]
  const ys = piece.ends.map((e) => e.y)
  const y0 = Math.min(...ys, 0)
  const margin = kit.gauge / 2 + 0.3
  const x0 = Math.min(...xs) - margin
  const x1 = Math.max(...xs) + margin
  const [hx, hz] = p.heading
  const [lx, lz] = leftOf(p.heading)
  return (x, z) => {
    const dx = x - p.x
    const dz = z - p.z
    // Into the piece's own frame: three.js local x is the kit's x (right of heading),
    // local -z its y; the offset is the local point that sits at (x, z).
    const along = dx * hx + dz * hz - p.offset[2]
    const across = -(dx * lx + dz * lz) / (p.scaleX || 1) + p.offset[0]
    return along >= y0 && along <= y0 + piece.length && across >= x0 && across <= x1
  }
}
