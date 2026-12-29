/**
 * Standing things beside the line (#125 signs, #126 equipment): the frame at
 * a chainage, which way is a train's left, how far out the outermost Track
 * is, and quick tests for what a spot would stand on: a rail, a platform, a
 * road or a building.
 */
import { clamp } from 'es-toolkit'
import { spanAt, type TrackLayout } from '../data/track-layout'
import { BALLAST_DEPTH_M, BALLAST_STRIP_W } from './StationDressing'
import { poseAt, type TrainTrack } from './track-geometry'

export type Pt = [number, number]

/**
 * The ballast bed under every rail (RailwayContext's strip): flat, its top
 * BED_DEPTH_M below rail level, reaching BED_REACH_M from the rail. Beyond
 * it the ground is the terrain, an embankment's height lower. A piece
 * standing within the reach stands on the bed, further out on the ground.
 */
export const BED_DEPTH_M = BALLAST_DEPTH_M
export const BED_REACH_M = BALLAST_STRIP_W / 2 - 0.3

export interface LineFrame {
  x: number
  z: number
  /** The direction of travel, unit. */
  tx: number
  tz: number
  /** The traveller's left, unit, seen from above with +x east and +z south. */
  lx: number
  lz: number
  /** Metres from the centre track to the outermost Track on that left. */
  outer: number
}

/** The frame at a chainage for a train going `dir` (+1 down, -1 up). */
export function frameAt(track: TrainTrack, layout: TrackLayout, c: number, dir: 1 | -1): LineFrame {
  const p = poseAt(track, c)
  const q = poseAt(track, c + 1)
  const dx = (q.x - p.x) * dir
  const dz = (q.z - p.z) * dir
  const n = Math.hypot(dx, dz) || 1
  const tx = dx / n
  const tz = dz / n
  const lx = tz
  const lz = -tx
  // Which way a positive Track offset points (railPoint's convention).
  const px = -Math.cos(p.angleRad)
  const pz = Math.sin(p.angleRad)
  const span = spanAt(layout, c)
  const outer = px * lx + pz * lz > 0 ? Math.max(...span) : -Math.min(...span)
  return { x: p.x, z: p.z, tx, tz, lx, lz, outer }
}

export function inRing([x, z]: Pt, ring: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/** Areas (platforms, buildings) bucketed by their bounds, to ask what a point stands in. */
export class AreaIndex {
  private cells = new Map<string, { ring: Pt[]; box: [number, number, number, number] }[]>()
  constructor(rings: Pt[][], private cell = 100) {
    for (const ring of rings) {
      let x0 = Infinity
      let z0 = Infinity
      let x1 = -Infinity
      let z1 = -Infinity
      for (const [x, z] of ring) {
        x0 = Math.min(x0, x)
        z0 = Math.min(z0, z)
        x1 = Math.max(x1, x)
        z1 = Math.max(z1, z)
      }
      const entry = { ring, box: [x0, z0, x1, z1] as [number, number, number, number] }
      for (let kx = Math.floor(x0 / cell); kx <= Math.floor(x1 / cell); kx++)
        for (let kz = Math.floor(z0 / cell); kz <= Math.floor(z1 / cell); kz++) {
          const key = `${kx},${kz}`
          const list = this.cells.get(key)
          if (list) list.push(entry)
          else this.cells.set(key, [entry])
        }
    }
  }
  contains(p: Pt): boolean {
    for (const { ring, box } of this.cells.get(`${Math.floor(p[0] / this.cell)},${Math.floor(p[1] / this.cell)}`) ?? [])
      if (p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3] && inRing(p, ring)) return true
    return false
  }
}

/**
 * Lines with a width (roads), bucketed, to ask whether a point is on one.
 * Each line's `pad` is how far from its centre a point still counts as on it.
 */
export class StripIndex {
  private cells = new Map<string, [Pt, Pt, number][]>()
  constructor(lines: { points: Pt[]; pad: number }[], private cell = 50) {
    for (const { points, pad } of lines)
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i]
        const b = points[i + 1]
        for (let kx = Math.floor((Math.min(a[0], b[0]) - pad) / cell); kx <= Math.floor((Math.max(a[0], b[0]) + pad) / cell); kx++)
          for (let kz = Math.floor((Math.min(a[1], b[1]) - pad) / cell); kz <= Math.floor((Math.max(a[1], b[1]) + pad) / cell); kz++) {
            const key = `${kx},${kz}`
            const list = this.cells.get(key)
            if (list) list.push([a, b, pad])
            else this.cells.set(key, [[a, b, pad]])
          }
      }
  }
  covers(p: Pt): boolean {
    for (const [a, b, pad] of this.cells.get(`${Math.floor(p[0] / this.cell)},${Math.floor(p[1] / this.cell)}`) ?? []) {
      const ex = b[0] - a[0]
      const ez = b[1] - a[1]
      const t = clamp(((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (ex * ex + ez * ez || 1), 0, 1)
      if (Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ez * t) < pad) return true
    }
    return false
  }
}

/** Rail segments filed by grid cell, to find the rails crossing a cut quickly. */
export class SegGrid {
  private cells = new Map<string, [number, number][]>()
  constructor(private rails: Pt[][], private cell = 50) {
    rails.forEach((r, ri) => {
      for (let i = 0; i < r.length - 1; i++) {
        const [a, b] = [r[i], r[i + 1]]
        for (let kx = Math.floor(Math.min(a[0], b[0]) / cell); kx <= Math.floor(Math.max(a[0], b[0]) / cell); kx++)
          for (let kz = Math.floor(Math.min(a[1], b[1]) / cell); kz <= Math.floor(Math.max(a[1], b[1]) / cell); kz++) {
            const key = `${kx},${kz}`
            const l = this.cells.get(key)
            if (l) l.push([ri, i])
            else this.cells.set(key, [[ri, i]])
          }
      }
    })
  }
  /** Rail segments near the segment p–q. */
  near(p: Pt, q: Pt): [number, number][] {
    const seen = new Set<string>()
    const out: [number, number][] = []
    for (let kx = Math.floor(Math.min(p[0], q[0]) / this.cell); kx <= Math.floor(Math.max(p[0], q[0]) / this.cell); kx++)
      for (let kz = Math.floor(Math.min(p[1], q[1]) / this.cell); kz <= Math.floor(Math.max(p[1], q[1]) / this.cell); kz++)
        for (const e of this.cells.get(`${kx},${kz}`) ?? []) {
          const k = `${e[0]}:${e[1]}`
          if (!seen.has(k)) {
            seen.add(k)
            out.push(e)
          }
        }
    return out
  }
  get(ri: number) {
    return this.rails[ri]
  }
  /** Where rails cross the segment p–q: metres from p, sorted. */
  across(p: Pt, q: Pt): number[] {
    const dx = q[0] - p[0]
    const dz = q[1] - p[1]
    const len = Math.hypot(dx, dz)
    const out: number[] = []
    for (const [ri, i] of this.near(p, q)) {
      const a = this.rails[ri][i]
      const b = this.rails[ri][i + 1]
      const ex = b[0] - a[0]
      const ez = b[1] - a[1]
      const den = dx * ez - dz * ex
      if (Math.abs(den) < 1e-9) continue
      const s = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / den
      const v = ((a[0] - p[0]) * dz - (a[1] - p[1]) * dx) / den
      if (s >= 0 && s <= 1 && v >= 0 && v <= 1) out.push(s * len)
    }
    return out.sort((m, n) => m - n)
  }
}
