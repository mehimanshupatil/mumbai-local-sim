import { useCallback, useEffect, useMemo } from 'react'
import { InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { TrackLayout } from '../data/track-layout'
import type { NetworkData } from '../data/network-types'
import { trackRibbonGeometry } from './track-ribbon'
import { TRACK_SPACING_M } from './config'
import { trackOffsetAt } from './rake-geometry'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { buildTrainTrack, poseAt, trackOffsetsAt } from './track-geometry'
import type { Crossing } from './railway-context'

/*
 * The crossings are OSM's own rail bridges (railway-context.ts, #51): where
 * each really is along the line and what it crosses. They replace spans
 * found by sampling the terrain for low ground (ticket #19), which put
 * Mahim's 600 m south of its real bridge over the Mithi and Vaitarna's 5 km
 * short of its two real bridges, Tansa's and Vaitarna's. The rail rides its
 * embanked height (`railY`) regardless; a crossing only says where to draw
 * a deck and piers down to the ground or water under it instead of the
 * structureless embankment.
 */

/**
 * Deck girder slab thickness, hung just beneath the (unchanged) rail height.
 * These are shallow tidal crossings, not deep water — real clearance between
 * the embanked rail height and the ground/water below is often only the
 * ~6 m embankment itself (see heightfield.ts's EMBANKMENT_M), so this
 * has to stay well under that or the girder ends up planted in the ground
 * with no visible pier at all.
 */
const GIRDER_THICKNESS_M = 1.5
/** Piers always render at least this tall, even where the real clearance
 * above the ground/water is thin, so a shallow crossing still reads as a
 * bridge instead of a sliver fused into the terrain. */
const MIN_PIER_HEIGHT_M = 1.5
/** Extra width either side of the running tracks, like a real deck overhang. */
const DECK_MARGIN_M = TRACK_SPACING_M
/** Along-track sampling for the deck ribbon — dense enough to follow the curve. */
const DECK_SAMPLE_STEP_M = 20
/** Along-track spacing between pier bents. */
const PIER_SPACING_M = 30
const PIER_THICKNESS_M = 2.5
const DECK_COLOR = '#8a8f92'
const PIER_COLOR = '#6b7075'

/**
 * Tracks further apart than this cross on separate bridges: Vasai Creek's
 * pairs are ~25 m apart, each pair on its own spans.
 */
const SEPARATE_BRIDGE_GAP_M = 10

/**
 * The decks a crossing needs: one per group of Tracks that cross together,
 * grouped where they are at mid-crossing, each following its Tracks along.
 */
function deckGroups(
  layout: TrackLayout,
  crossing: { fromM: number; toM: number },
): { centreAt: (m: number) => number; widthM: number }[] {
  const mid = (crossing.fromM + crossing.toM) / 2
  const offsets = trackOffsetsAt(layout, mid)
  const groups: number[][] = [[0]]
  for (let t = 1; t < offsets.length; t++) {
    if (offsets[t] - offsets[t - 1] > SEPARATE_BRIDGE_GAP_M) groups.push([t])
    else groups[groups.length - 1].push(t)
  }
  return groups.map((g) => {
    const lo = g[0]
    const hi = g[g.length - 1]
    return {
      centreAt: (m: number) => (trackOffsetAt(layout, lo, m) + trackOffsetAt(layout, hi, m)) / 2,
      widthM: offsets[hi] - offsets[lo] + DECK_MARGIN_M,
    }
  })
}

export function Bridges({
  network,
  layout,
  projection,
  heightfield,
  crossings,
}: {
  network: NetworkData
  /** Where each Track really is (`pnpm bake:tracks`). */
  layout: TrackLayout
  projection: Projection
  heightfield: Heightfield
  /** OSM's rail bridges along the line; none until they have loaded. */
  crossings: Crossing[]
}) {
  const centerTrack = useMemo(() => buildTrainTrack(network, projection, 0), [network, projection])

  const decks = useMemo(
    () =>
      crossings.flatMap((c) =>
        deckGroups(layout, c).map((g, k) => {
          const points: [number, number, number][] = []
          const at = (m: number) => {
            const pose = poseAt(centerTrack, m)
            const off = g.centreAt(m)
            const x = pose.x - Math.cos(pose.angleRad) * off
            const z = pose.z + Math.sin(pose.angleRad) * off
            points.push([x, heightfield.railY(x, z) - GIRDER_THICKNESS_M, z])
          }
          for (let m = c.fromM; m < c.toM; m += DECK_SAMPLE_STEP_M) at(m)
          at(c.toM)
          return { id: `${c.id}-${k}`, geo: trackRibbonGeometry(points, g.widthM) }
        }),
      ),
    [crossings, layout, centerTrack, heightfield],
  )

  const piers = useMemo(
    () =>
      crossings.flatMap((c) =>
        deckGroups(layout, c).flatMap((g, k) => {
          const bents: { x: number; z: number; angleRad: number; top: number; height: number }[] = []
          for (let m = c.fromM; m <= c.toM; m += PIER_SPACING_M) {
            const pose = poseAt(centerTrack, m)
            const off = g.centreAt(m)
            const x = pose.x - Math.cos(pose.angleRad) * off
            const z = pose.z + Math.sin(pose.angleRad) * off
            const top = heightfield.railY(x, z) - GIRDER_THICKNESS_M
            const ground = heightfield.sceneY(x, z)
            const height = Math.max(MIN_PIER_HEIGHT_M, top - ground)
            bents.push({ x, z, angleRad: pose.angleRad, top, height })
          }
          return bents.map((b, i) => ({ id: `${c.id}-${k}-${i}`, bent: b, deckWidth: g.widthM }))
        }),
      ),
    [crossings, layout, centerTrack, heightfield],
  )

  // One draw for every deck and one for every pier: there are hundreds.
  const deck = useMemo(() => (decks.length ? mergeGeometries(decks.map((d) => d.geo)) : null), [decks])
  useEffect(() => () => deck?.dispose(), [deck])
  const pierMatrices = useMemo(() => {
    const q = new Quaternion()
    const up = new Vector3(0, 1, 0)
    return piers.map(({ bent, deckWidth }) =>
      new Matrix4().compose(
        new Vector3(bent.x, bent.top - bent.height / 2, bent.z),
        q.setFromAxisAngle(up, bent.angleRad),
        new Vector3(deckWidth * 0.7, bent.height, PIER_THICKNESS_M),
      ),
    )
  }, [piers])
  const setPiers = useCallback(
    (mesh: InstancedMesh | null) => {
      if (!mesh) return
      pierMatrices.forEach((m, i) => mesh.setMatrixAt(i, m))
      mesh.count = pierMatrices.length
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    },
    [pierMatrices],
  )

  return (
    <group>
      {deck && (
        <mesh geometry={deck}>
          <meshStandardMaterial color={DECK_COLOR} roughness={0.85} />
        </mesh>
      )}
      {pierMatrices.length > 0 && (
        <instancedMesh key={pierMatrices.length} args={[undefined, undefined, pierMatrices.length]} ref={setPiers}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color={PIER_COLOR} roughness={0.9} />
        </instancedMesh>
      )}
    </group>
  )
}
