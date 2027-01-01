import { useMemo } from 'react'
import type { TrackLayout } from '../data/track-layout'
import { BufferAttribute, BufferGeometry, DoubleSide } from 'three'
import type { NetworkData } from '../data/network-types'
import { PLATFORM_LENGTH_M } from './config'
import { trackOffsetAt } from './rake-geometry'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { sectionAtChainage } from '../sim/lines'
import {
  buildTrainTrack,
  poseAt,
  type TrainTrack,
} from './track-geometry'
import { platformSlabs } from '../sim/platforms'
import { vertexNormals } from './vertex-normals'

const BALLAST_MARGIN_M = 3
/** How far the bed's top sits below rail level. */
export const BALLAST_DEPTH_M = 0.8
/** A light warm grey, as the cab ride shows the ballast in daylight; the sleepers paler still (scripts/track/kit.py). */
export const BALLAST_COLOR = '#9e9a94'
const PLATFORM_L = PLATFORM_LENGTH_M
const PLATFORM_W = 10
/**
 * Track centre to platform edge: 1,676 mm on Indian broad gauge, so a coach
 * (3.66 m wide) clears the edge by a hand's width.
 */
const PLATFORM_EDGE_M = 1.68
/** Platform top above rail: WR's suburban platforms stand ~0.9 m. */
export const PLATFORM_H = 0.9
/** How far the platform's walls run down below rail level, into the embankment. */
export const PLATFORM_FOOT_M = 0.5
export const PLATFORM_COLOR = '#8f8a84'
/** Sample points along a platform's length — enough to read as following the
 * local track curve on a bend (e.g. Bandra, Dadar) without a visible facet. */
const PLATFORM_STEPS = 6
/**
 * Ballast bed: a strip under every rail, drawn with the rails by
 * RailwayContext. Strips this wide merge where tracks run at their usual
 * ~5 m, and leave the ground showing where track groups part.
 */
export const BALLAST_STRIP_W = 2 * BALLAST_MARGIN_M + 3

/**
 * One platform, as a curved box following the local track curve — sampled
 * via poseAt at even intervals along the platform's length, same idea as
 * ballastGeometry's per-point sampling, so a platform on a bend (e.g.
 * Bandra, Dadar) doesn't render as a straight box cutting across the curve.
 */
function platformGeometry(
  track: TrainTrack,
  heightfield: Heightfield,
  station: StationPose,
  /** The platform's two long edges, as offsets at a chainage. */
  edgesAt: (chainageM: number) => [number, number],
): BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  for (let k = 0; k <= PLATFORM_STEPS; k++) {
    const along = -PLATFORM_L / 2 + (k * PLATFORM_L) / PLATFORM_STEPS
    const pose = poseAt(track, station.chainageM, along)
    const [a, b] = edgesAt(station.chainageM + along / track.scale)
    const innerOffset = Math.min(a, b)
    const outerOffset = Math.max(a, b)
    const nx = -Math.cos(pose.angleRad)
    const nz = Math.sin(pose.angleRad)
    const ix = pose.x + nx * innerOffset
    const iz = pose.z + nz * innerOffset
    const ox = pose.x + nx * outerOffset
    const oz = pose.z + nz * outerOffset
    const iy = heightfield.railY(ix, iz)
    const oy = heightfield.railY(ox, oz)
    // 4 verts per step: innerTop, outerTop, innerBottom, outerBottom.
    positions.push(
      ix, iy + PLATFORM_H, iz,
      ox, oy + PLATFORM_H, oz,
      ix, iy - PLATFORM_FOOT_M, iz,
      ox, oy - PLATFORM_FOOT_M, oz,
    )
    if (k > 0) {
      const a = (k - 1) * 4
      const b = k * 4
      indices.push(a, a + 1, b, b, a + 1, b + 1) // top
      indices.push(a + 1, a + 3, b + 1, b + 1, a + 3, b + 3) // outer wall
      indices.push(a + 2, b + 2, a, a, b + 2, b) // inner wall
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geo.setIndex(indices)
  vertexNormals(geo)
  return geo
}

interface StationPose {
  id: string
  chainageM: number
  tracks: number
}

export function StationDressing({
  network,
  layout,
  projection,
  heightfield,
  faceTracks,
  osmPlatformStations,
  onSelectStation,
}: {
  network: NetworkData
  /** Where each Track really is (`pnpm bake:tracks`). */
  layout: TrackLayout
  projection: Projection
  heightfield: Heightfield
  /** Tracks each Station has a Platform Face beside — see src/sim/platforms.ts. */
  faceTracks: Map<string, number[]>
  /**
   * Stations whose platforms are drawn from their OSM outlines (RailwayContext);
   * the rest get platforms derived from their Platform Faces. Null until the
   * outlines have loaded.
   */
  osmPlatformStations: Set<string> | null
  onSelectStation: (stationId: string) => void
}) {
  const track = useMemo(() => buildTrainTrack(network, projection, 0), [network, projection])
  const stations = useMemo<StationPose[]>(
    () =>
      network.stations.map((s) => ({
        id: s.id,
        chainageM: s.chainageM,
        tracks: sectionAtChainage(network.sections, s.chainageM).tracks,
      })),
    [network],
  )

  // Two platforms per station, flanking the outermost tracks, each a small
  // standalone mesh curved to the local track (see platformGeometry) —
  // one shared instanced box can't follow a curve that differs per station.
  /**
   * A platform per derived slab, not two flanking every Station regardless of
   * reality: an island between each pair of Tracks that both take Halts, a
   * side platform beside a lone one (see src/sim/platforms.ts and ADR 0001).
   */
  const platforms = useMemo(
    () =>
      stations.flatMap((station) => {
        if (osmPlatformStations?.has(station.id)) return []
        const at = (t: number, c: number) => trackOffsetAt(layout, t, c)
        return platformSlabs(faceTracks.get(station.id) ?? [], station.tracks).map((slab, i) => {
          // An island fills the real gap between its two Tracks, a platform
          // edge's clearance in from each; a side platform stands out from
          // its Track into the open.
          const isIsland = slab.tracks.length === 2
          const [t0, t1] = [slab.tracks[0]!, slab.tracks[isIsland ? 1 : 0]!]
          const edgesAt = (c: number): [number, number] => {
            if (isIsland) {
              const [a, b] = [at(t0, c), at(t1, c)].sort((x, y) => x - y)
              return [a + PLATFORM_EDGE_M, Math.max(a + PLATFORM_EDGE_M, b - PLATFORM_EDGE_M)]
            }
            const edge = at(t0, c) + slab.side * PLATFORM_EDGE_M
            return [edge, edge + slab.side * PLATFORM_W]
          }
          return {
            key: `${station.id}-${i}`,
            station,
            geometry: platformGeometry(track, heightfield, station, edgesAt),
          }
        })
      }),
    [stations, track, heightfield, faceTracks, layout, osmPlatformStations],
  )

  return (
    <group>
      {platforms.map(({ key, station, geometry }) => (
        <mesh
          key={key}
          geometry={geometry}
          onClick={(e) => {
            e.stopPropagation()
            onSelectStation(station.id)
          }}
        >
          <meshStandardMaterial color={PLATFORM_COLOR} roughness={0.9} side={DoubleSide} />
        </mesh>
      ))}
    </group>
  )
}
