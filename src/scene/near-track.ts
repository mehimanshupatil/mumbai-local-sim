/**
 * Real track from the baked rails (`pnpm bake:rails`), one CELL_M square at a
 * time: every rail piece swept from the kit's rail profile, a sleeper every
 * pitch along each track (long ones through a turnout, carrying both roads),
 * and a ballast shoulder. Pure geometry, no three.js: arrays the component
 * turns into meshes, cell by cell, as the camera comes near.
 */
import { FLYOVER_BALLAST_M } from './flyover-lift'
import type { P } from '../data/rail-build'
import type { Block, RailsIndex } from '../data/rails-blocks'

/** The track kit's measurements (`public/models/track/kit.json`, `pnpm bake:track`). */
export interface Kit {
  gauge: number
  rail: { profile: [number, number][]; foot_z: number; top_z: number }
  sleeper: { pitch: number; length: number }
}

/** Side of the square a cell of track is built and cached for. */
export const CELL_M = 250
/** Long stretches are resampled to this, so the rails follow the ground. */
const SAMPLE_M = 4
/** The ballast shoulder across the track: (offset from its centre, depth below rail top). */
const BALLAST_PROFILE: P[] = [
  [-3.0, 0.8],
  [-1.8, 0.25],
  [1.8, 0.25],
  [3.0, 0.8],
]
/** How far a long sleeper reaches past the outer rail. */
const SLEEPER_OVERHANG_M = 0.55

export interface Strip {
  positions: number[]
  indices: number[]
}

export interface CellTrack {
  rails: Strip
  heads: Strip
  ballast: Strip
  /** Per sleeper, six numbers: x, y (its underside), z, turn about y, stretch of its length, shift of its middle to the right. */
  sleepers: number[]
}

export const cellKey = ([x, z]: P) => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`

function resample(points: P[], step: number): P[] {
  const out: P[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  return out
}

/** Sweep a section (across, right +; down from rail top) along a path; faces between section points j and j+1 go to strips[pick(j)]. */
function sweep(run: P[], ys: number[], section: P[], strips: Strip[], pick: (j: number) => number) {
  const base = strips.map((s) => s.positions.length / 3)
  run.forEach(([x, z], i) => {
    const a = run[Math.max(0, i - 1)]
    const b = run[Math.min(run.length - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    // Right of travel, seen from above.
    const rx = -(b[1] - a[1]) / len
    const rz = (b[0] - a[0]) / len
    for (const s of strips) for (const [across, down] of section) s.positions.push(x + rx * across, ys[i] - down, z + rz * across)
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

/** The track of one cell: the rail pieces and track chunks that start in it. */
export function buildCell(
  rails: P[][],
  routes: Block['routes'],
  index: RailsIndex,
  kit: Kit,
  railY: (x: number, z: number) => number,
  /** Where a bridge's open deck carries the track: no ballast or concrete sleepers there (#122). */
  bridged: (x: number, z: number) => boolean = () => false,
  /** Each point's lift on the Harbour flyover (#205), null for a rail that is not on it. */
  lift: (run: P[]) => number[] | null = () => null,
): CellTrack {
  const out: CellTrack = {
    rails: { positions: [], indices: [] },
    heads: { positions: [], indices: [] },
    ballast: { positions: [], indices: [] },
    sleepers: [],
  }
  const top = kit.rail.top_z
  const railH = top - kit.rail.foot_z
  const prof = kit.rail.profile
  // The rail's section, foot to head on one side and back down the other.
  const section: P[] = [...prof.map(([w, h]) => [w, railH - h] as P), ...[...prof].reverse().map(([w, h]) => [-w, railH - h] as P)]
  const headFrom = prof.findIndex(([, h]) => h >= 0.16)
  const isHead = (j: number) => (j >= headFrom && j < section.length - headFrom - 1 ? 1 : 0)
  for (const r of rails) {
    const run = resample(r, SAMPLE_M)
    const fly = lift(run)
    sweep(
      run,
      run.map(([x, z], i) => railY(x, z) + (fly ? fly[i] : 0)),
      section,
      [out.rails, out.heads],
      isHead,
    )
  }
  const pitch = kit.sleeper.pitch
  const half = kit.gauge / 2
  const baseLen = kit.sleeper.length
  for (const c of routes) {
    const run = resample(c.points, SAMPLE_M)
    const fly = lift(run)
    const ys = run.map(([x, z], i) => railY(x, z) + (fly ? fly[i] : 0))
    // The ballast in runs off the bridges, each one sample onto a bridge's end so it meets the abutment;
    // none under the flyover's girders, where its rails stand clear of the fill.
    const onDeck = (i: number) => !!fly && fly[i] > FLYOVER_BALLAST_M
    const off = run.map(([x, z], i) => !bridged(x, z) && !onDeck(i))
    for (let i = 0; i < run.length; ) {
      if (!off[i]) {
        i++
        continue
      }
      let j = i
      while (j + 1 < run.length && off[j + 1]) j++
      const a = Math.max(0, i - 1)
      const b = Math.min(run.length - 1, j + 1)
      if (b > a) sweep(run.slice(a, b + 1), ys.slice(a, b + 1), BALLAST_PROFILE, [out.ballast], () => 0)
      i = j + 1
    }
    const meta = index.routes[c.id]
    // Sleepers at every pitch of the whole route's length, so chunks meet without a seam.
    let s = c.s0
    for (let i = 1; i < run.length; i++) {
      const [ax, az] = run[i - 1]
      const [bx, bz] = run[i]
      const d = Math.hypot(bx - ax, bz - az)
      if (!d) continue
      for (let q = Math.ceil(s / pitch) * pitch; q < s + d; q += pitch) {
        if (meta.skip.some(([a, b]) => q >= a && q <= b)) continue
        let stretch = 1
        let shift = 0
        for (const zone of meta.zones) {
          const along = (q - zone.s0) * zone.dir
          if (along < 0 || along >= zone.lateral.length) continue
          // The other road's centre, right of this one (+); the sleeper reaches past its far rail.
          const lat = zone.lateral[Math.round(along)]
          const reach = Math.abs(lat) + half + SLEEPER_OVERHANG_M
          if (reach <= baseLen / 2) continue
          stretch = (baseLen / 2 + reach) / baseLen
          shift = (Math.sign(lat) * (reach - baseLen / 2)) / 2
        }
        const t = (q - s) / d
        if (bridged(ax + (bx - ax) * t, az + (bz - az) * t) || onDeck(i - 1) || onDeck(i)) continue
        out.sleepers.push(
          ax + (bx - ax) * t,
          ys[i - 1] + (ys[i] - ys[i - 1]) * t - top,
          az + (bz - az) * t,
          Math.atan2(-(bx - ax), -(bz - az)),
          stretch,
          shift,
        )
      }
      s += d
    }
  }
  return out
}
