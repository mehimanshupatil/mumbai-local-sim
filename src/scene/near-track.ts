/**
 * Plain track near the camera: along every OSM rail within a radius, the two
 * rails swept from the kit's rail profile, a sleeper every pitch, and a
 * ballast shoulder for them to sit in. Stopped wherever a kit piece is laid
 * (a turnout, a diamond: track-joins.ts), which has its own. Pure geometry, no
 * three.js: arrays the component turns into meshes.
 */
import type { Kit } from './track-joins'

type Point = [number, number]

/** Spacing the rails are resampled at, so they follow the ground. */
const SAMPLE_M = 2
/** The ballast shoulder, across the track from its centre: (half-width, depth below rail top). */
const BALLAST_PROFILE: Point[] = [
  [-3.0, 0.8],
  [-1.8, 0.25],
  [1.8, 0.25],
  [3.0, 0.8],
]

export interface Strip {
  positions: number[]
  indices: number[]
}

export interface NearTrack {
  /** The rails' webs and feet, and their running heads apart, for two materials. */
  rails: Strip
  heads: Strip
  ballast: Strip
  /** Each sleeper: x, y (its underside), z and its turn about y; the first `nearCount` are the closest. */
  sleepers: Float32Array
  sleeperCount: number
}

export interface NearTrackInput {
  rails: Point[][]
  /** Each rail's box, [minX, minZ, maxX, maxZ], to skip the far ones quickly. */
  boxes: [number, number, number, number][]
  centre: Point
  radiusM: number
  kit: Kit
  /** Whether a point lies on a laid kit piece. */
  onPiece: (x: number, z: number) => boolean
  /** Rail-top height at a point. */
  railY: (x: number, z: number) => number
}

/** A polyline resampled every `step` metres. */
function resample(points: Point[], step: number): Point[] {
  const out: Point[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  return out
}

/**
 * Sweep a cross-section along a run: each section point (across, down from the
 * rail top) placed at the run's sample, across its direction. Faces between
 * section points i and i+1 go to `pick(i)`.
 */
function sweep(
  run: Point[],
  ys: number[],
  section: Point[],
  shift: number,
  strips: Strip[],
  pick: (i: number) => number,
) {
  const base = strips.map((s) => s.positions.length / 3)
  run.forEach(([x, z], i) => {
    const a = run[Math.max(0, i - 1)]
    const b = run[Math.min(run.length - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    // Right of travel, seen from above.
    const rx = -(b[1] - a[1]) / len
    const rz = (b[0] - a[0]) / len
    for (const s of strips)
      for (const [across, down] of section) s.positions.push(x + rx * (shift + across), ys[i] - down, z + rz * (shift + across))
  })
  const n = section.length
  for (let i = 0; i < run.length - 1; i++)
    for (let j = 0; j < n - 1; j++) {
      const k = pick(j)
      const o = base[k]
      const a = o + i * n + j
      const b = o + (i + 1) * n + j
      strips[k].indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
}

export function buildNearTrack({ rails, boxes, centre, radiusM, kit, onPiece, railY }: NearTrackInput): NearTrack {
  const out: NearTrack = {
    rails: { positions: [], indices: [] },
    heads: { positions: [], indices: [] },
    ballast: { positions: [], indices: [] },
    sleepers: new Float32Array(0),
    sleeperCount: 0,
  }
  const sleepers: number[][] = []
  const [cx, cz] = centre
  const r2 = radiusM * radiusM
  const g = kit.gauge
  const top = kit.rail.top_z
  const railH = top - kit.rail.foot_z
  // The rail's section, foot to head and back: across from its centre, down from its top.
  const prof = kit.rail.profile
  const railSection: Point[] = [...prof.map(([w, h]) => [w, railH - h] as Point), ...[...prof].reverse().map(([w, h]) => [-w, railH - h] as Point)]
  const headFrom = prof.findIndex(([, h]) => h >= 0.16)
  const isHead = (j: number) => (j >= headFrom && j < railSection.length - headFrom - 1 ? 1 : 0)
  const pitch = kit.sleeper.pitch

  rails.forEach((line, li) => {
    const [x0, z0, x1, z1] = boxes[li]
    const dx = Math.max(x0 - cx, 0, cx - x1)
    const dz = Math.max(z0 - cz, 0, cz - z1)
    if (dx * dx + dz * dz > r2) return
    // Runs of samples inside the disc and off any piece.
    const samples = resample(line, SAMPLE_M)
    // The ballast runs on under the pieces; the rails and sleepers stop for them.
    let bed: Point[] = []
    const flushBed = () => {
      if (bed.length > 1)
        sweep(
          bed,
          bed.map(([x, z]) => railY(x, z)),
          BALLAST_PROFILE,
          0,
          [out.ballast],
          () => 0,
        )
      bed = []
    }
    let run: Point[] = []
    const flush = () => {
      if (run.length > 1) {
        const ys = run.map(([x, z]) => railY(x, z))
        for (const side of [-1, 1]) sweep(run, ys, railSection, (side * g) / 2, [out.rails, out.heads], isHead)
        // Sleepers along the run at their pitch, square to it.
        let carry = 0
        for (let i = 1; i < run.length; i++) {
          const [ax, az] = run[i - 1]
          const [bx, bz] = run[i]
          const d = Math.hypot(bx - ax, bz - az)
          if (carry >= d) {
            carry -= d
            continue
          }
          for (let s = carry; s < d; s += pitch) {
            const t = s / d
            const x = ax + (bx - ax) * t
            const z = az + (bz - az) * t
            const y = ys[i - 1] + (ys[i] - ys[i - 1]) * t - top
            sleepers.push([x, y, z, Math.atan2(-(bx - ax), -(bz - az)), (x - cx) ** 2 + (z - cz) ** 2])
            carry = s + pitch - d
          }
        }
      }
      run = []
    }
    for (const [x, z] of samples) {
      if ((x - cx) ** 2 + (z - cz) ** 2 > r2) {
        flush()
        flushBed()
        continue
      }
      bed.push([x, z])
      if (onPiece(x, z)) flush()
      else run.push([x, z])
    }
    flush()
    flushBed()
  })
  // Closest first, so the clips can be drawn on only the nearest.
  sleepers.sort((a, b) => a[4] - b[4])
  out.sleepers = new Float32Array(sleepers.length * 4)
  sleepers.forEach((s, i) => out.sleepers.set(s.slice(0, 4), i * 4))
  out.sleeperCount = sleepers.length
  return out
}
