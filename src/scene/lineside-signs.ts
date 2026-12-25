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
import type { TrackLayout } from '../data/track-layout'
import { AreaIndex, BED_REACH_M, frameAt, type Pt } from './lineside-place'
import { RailIndex } from './platform-layout'
import type { TrainTrack } from './track-geometry'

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
  /** On the ballast bed (else on the ground beyond it). */
  onBed: boolean
}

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

export function linesideSigns(network: NetworkData, layout: TrackLayout, track: TrainTrack, o: SignPlaceOptions): SignPlace[] {
  const end = Math.max(...network.stations.map((s) => s.chainageM))
  const rails = o.rails ? new RailIndex(o.rails) : null
  const out: SignPlace[] = []

  /**
   * Beside the line at a chainage, on the left of a train going `dir` (+1
   * down, -1 up), or null where no clear spot is found.
   */
  const platforms = new AreaIndex(o.platforms ?? [])
  const beside = (c: number, dir: 1 | -1): { x: number; z: number; heading: number; onBed: boolean } | null => {
    const f = frameAt(track, layout, c, dir)
    for (let d = f.outer + o.clear; d <= f.outer + o.clear + MAX_PUSH_M; d += 1) {
      const at: Pt = [f.x + f.lx * d, f.z + f.lz * d]
      if (platforms.contains(at)) return null
      const near = rails ? rails.nearest(at) : d
      if (near < RAIL_CLEAR_M) continue
      // Facing back along the line, toward the train coming.
      return { x: at[0], z: at[1], heading: Math.atan2(-f.tx, -f.tz), onBed: near <= BED_REACH_M }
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
