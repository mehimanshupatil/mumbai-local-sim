/**
 * Where the lineside signs stand (#125): a kilometre post every kilometre of
 * chainage and a half-kilometre post between, on the left of a down train;
 * and a warning board on each approach to every station, on the left of the
 * train coming in, facing it. Indian Railways runs on the left, so the left
 * of the driver's travel is where he reads them.
 *
 * Each stands beyond the outermost Track by the kit's `clear` gap, then moves
 * outward until it is clear of every OSM rail (yards and sidings reach past
 * the running Tracks), and is left out where it would stand on a platform or
 * cannot get clear.
 */
import type { NetworkData } from '../data/network-types'
import { spanAt, type TrackLayout } from '../data/track-layout'
import { RailIndex } from './platform-layout'
import { BALLAST_DEPTH_M, BALLAST_STRIP_W } from './StationDressing'
import { poseAt, type TrainTrack } from './track-geometry'

type Pt = [number, number]

export type SignPiece = 'km-post' | 'half-post' | 'warning-board'

export interface SignPlace {
  piece: SignPiece
  chainageM: number
  x: number
  z: number
  /** For a mesh whose trains come along its local -z: they meet its face. */
  heading: number
  /** The plate's tile in km.png (posts only). */
  tile: number
  /** The station a warning board announces. */
  stationId?: string
  /** On the ballast bed (else on the ground beyond it, an embankment's height lower). */
  onBed: boolean
}

/** The ballast bed under every rail (RailwayContext's strip): its top this far below rail level… */
export const BED_DEPTH_M = BALLAST_DEPTH_M
/** …reaching this far from the rail. */
const BED_REACH_M = BALLAST_STRIP_W / 2 - 0.3

export interface SignPlaceOptions {
  /** Metres from the outermost Track's centre to the sign (kit.json `place.CLEAR`). */
  clear: number
  /** Metres before a station that its warning board stands (kit.json `place.WARNING_BEFORE`). */
  warningBefore: number
  /** The half-kilometre plate's tile (faces.json `half`). */
  halfTile: number
  /** OSM's rails, scene metres: a sign keeps this far from every one. */
  rails?: Pt[][]
  /** Platform outlines, scene metres: no sign stands on one. */
  platforms?: Pt[][]
}

/** A sign's closest approach to any rail: a train's widest part is 1.83 m off its track's centre. */
export const RAIL_CLEAR_M = 2.6
/** How far outward a sign may move to get clear before it is left out. */
const MAX_PUSH_M = 12

function inRing([x, z]: Pt, ring: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

export function linesideSigns(network: NetworkData, layout: TrackLayout, track: TrainTrack, o: SignPlaceOptions): SignPlace[] {
  const end = Math.max(...network.stations.map((s) => s.chainageM))
  const rails = o.rails ? new RailIndex(o.rails) : null
  const out: SignPlace[] = []

  /**
   * Beside the line at a chainage, on the left of a train going `dir` (+1
   * down, -1 up), or null where no clear spot is found.
   */
  const beside = (c: number, dir: 1 | -1): { x: number; z: number; heading: number; onBed: boolean } | null => {
    const p = poseAt(track, c)
    const q = poseAt(track, c + 1)
    const dx = (q.x - p.x) * dir
    const dz = (q.z - p.z) * dir
    const n = Math.hypot(dx, dz) || 1
    // Left of travel, seen from above with +x east and +z south.
    const lx = dz / n
    const lz = -dx / n
    // Which way a positive Track offset points (railPoint's convention), so the
    // outermost Track on the left is the right end of the span.
    const px = -Math.cos(p.angleRad)
    const pz = Math.sin(p.angleRad)
    const span = spanAt(layout, c)
    const leftIsPositive = px * lx + pz * lz > 0
    const outer = leftIsPositive ? Math.max(...span) : -Math.min(...span)
    for (let d = outer + o.clear; d <= outer + o.clear + MAX_PUSH_M; d += 1) {
      const at: Pt = [p.x + lx * d, p.z + lz * d]
      if (o.platforms?.some((r) => inRing(at, r))) return null
      const near = rails ? rails.nearest(at) : d
      if (near < RAIL_CLEAR_M) continue
      return { x: at[0], z: at[1], heading: Math.atan2(-dx, -dz), onBed: near <= BED_REACH_M }
    }
    return null
  }

  for (let m = 0; m <= end; m += 500) {
    const km = m % 1000 === 0
    const at = beside(m, 1)
    if (at) out.push({ piece: km ? 'km-post' : 'half-post', chainageM: m, tile: km ? m / 1000 : o.halfTile, ...at })
  }
  for (const s of network.stations) {
    for (const dir of [1, -1] as const) {
      const c = s.chainageM - dir * o.warningBefore
      if (c < 0 || c > end) continue
      const at = beside(c, dir)
      if (at) out.push({ piece: 'warning-board', chainageM: c, tile: 0, stationId: s.id, ...at })
    }
  }
  return out
}
