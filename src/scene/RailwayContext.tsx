/**
 * The railway as OSM maps it (#51): every rail with its ballast, and the
 * real platforms. The scene draws no rails of its own. The geometry
 * is in railway-context.ts; this loads the layers and draws it.
 */
import { useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide, MeshStandardMaterial, ShapeUtils, Vector2 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { decodeContext, type ContextCollection } from '../data/context'
import type { NetworkData } from '../data/network-types'
import { TRACK_LIFT, trackRibbonGeometry } from './Corridor'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import {
  corridorLocator,
  crossings,
  platformOutlines,
  osmRails,
  osmRailWays,
  type Crossing,
  type PlatformOutline,
} from './railway-context'
import {
  BALLAST_COLOR,
  BALLAST_DEPTH_M,
  BALLAST_STRIP_W,
  PLATFORM_COLOR,
  PLATFORM_FOOT_M,
  PLATFORM_H,
} from './StationDressing'
import { createTrackTexture } from './track-texture'
import { holedForNearTrack } from './near-track-disc'
import { buildTrainTrack } from './track-geometry'

/** Side of a culling tile. */
const TILE_M = 2000
/** Rail samples (10 m apart) per piece a rail is cut into, about a tile's worth. */
const TILE_SAMPLES = 150

export interface RailwayContextData {
  rails: [number, number][][]
  /** The same rails as OSM's ways, unresampled and with their service, for finding joins. */
  ways: { points: [number, number][]; service?: string }[]
  platforms: PlatformOutline[]
  crossings: Crossing[]
  /** Stations OSM maps platforms at; the rest keep the derived ones. */
  platformStations: Set<string>
}

async function loadLayer(name: string): Promise<ContextCollection> {
  const res = await fetch(`${import.meta.env.BASE_URL}context/${name}.pbf`)
  if (!res.ok) throw new Error(`context ${name}: HTTP ${res.status}`)
  return decodeContext(new Uint8Array(await res.arrayBuffer()))
}

/** The OSM railway layers, loaded once and turned into scene geometry. */
export function useRailwayContext(network: NetworkData, projection: Projection): RailwayContextData | null {
  const [layers, setLayers] = useState<{ railway: ContextCollection; water: ContextCollection } | null>(null)
  useEffect(() => {
    let cancelled = false
    Promise.all([loadLayer('railway'), loadLayer('water')])
      .then(([railway, water]) => {
        if (!cancelled) setLayers({ railway, water })
      })
      .catch((err) => console.error('railway context failed to load, the running Tracks stand alone:', err))
    return () => {
      cancelled = true
    }
  }, [])
  return useMemo(() => {
    if (!layers) return null
    const locate = corridorLocator(buildTrainTrack(network, projection, 0))
    const platforms = platformOutlines(layers.railway, projection, locate, network)
    return {
      rails: osmRails(layers.railway, projection),
      ways: osmRailWays(layers.railway, projection),
      platforms,
      crossings: crossings(layers.railway, layers.water, projection, locate),
      platformStations: new Set(platforms.flatMap((p) => (p.stationId ? [p.stationId] : []))),
    }
  }, [layers, network, projection])
}

/** A platform outline as a slab: top at platform height, walls down into the embankment. */
function platformSlab(ring: [number, number][], heightfield: Heightfield): BufferGeometry {
  const n = ring.length
  const positions: number[] = []
  for (const [x, z] of ring) positions.push(x, heightfield.railY(x, z) + PLATFORM_H, z)
  for (const [x, z] of ring) positions.push(x, heightfield.railY(x, z) - PLATFORM_FOOT_M, z)
  const indices: number[] = []
  for (const [a, b, c] of ShapeUtils.triangulateShape(
    ring.map(([x, z]) => new Vector2(x, z)),
    [],
  )) {
    // Wound to face up (+y): in x/z, counter-clockwise seen from above is clockwise in the plane.
    const cross = (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]) - (ring[b][1] - ring[a][1]) * (ring[c][0] - ring[a][0])
    indices.push(...(cross < 0 ? [a, b, c] : [a, c, b]))
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    indices.push(i, j, n + j, i, n + j, n + i)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

export function RailwayContext({
  context,
  heightfield,
}: {
  context: RailwayContextData
  heightfield: Heightfield
}) {
  const gl = useThree((s) => s.gl)
  const texture = useMemo(() => createTrackTexture(gl.capabilities.getMaxAnisotropy()), [gl])
  // Rails, and a ballast strip under each sampled on its own points: the
  // two take their height from the terrain, so a bed sampled anywhere else
  // chords a different span and swallows the rails in the dips.
  // Rails, and a ballast strip under each sampled on its own points: the
  // two take their height from the terrain, so a bed sampled anywhere else
  // chords a different span and swallows the rails in the dips. Merged per
  // TILE_M tile rather than into one mesh for the whole Route: one mesh is
  // always in view, so all 500 km of it was drawn every frame (35 fps at
  // Dadar); tiles out of view are culled.
  const tiles = useMemo(() => {
    const byTile = new Map<string, { rails: BufferGeometry[]; ballast: BufferGeometry[]; platforms: BufferGeometry[] }>()
    const tile = ([x, z]: [number, number]) => {
      const key = `${Math.floor(x / TILE_M)},${Math.floor(z / TILE_M)}`
      let t = byTile.get(key)
      if (!t) byTile.set(key, (t = { rails: [], ballast: [], platforms: [] }))
      return t
    }
    const lifted = (run: [number, number][], lift: number) =>
      run.map(([x, z]) => [x, heightfield.railY(x, z) + lift, z] as [number, number, number])
    for (const run of context.rails) {
      // Long rails are cut at tile edges, overlapping a sample so the pieces meet.
      for (let a = 0; a < run.length - 1; a += TILE_SAMPLES) {
        const piece = run.slice(a, Math.min(run.length, a + TILE_SAMPLES + 1))
        const t = tile(piece[0])
        t.rails.push(trackRibbonGeometry(lifted(piece, TRACK_LIFT)))
        t.ballast.push(trackRibbonGeometry(lifted(piece, -BALLAST_DEPTH_M), BALLAST_STRIP_W))
      }
    }
    for (const p of context.platforms) tile(p.ring[0]).platforms.push(platformSlab(p.ring, heightfield))
    const merge = (parts: BufferGeometry[]) => {
      if (!parts.length) return null
      const merged = mergeGeometries(parts, false)
      for (const g of parts) g.dispose()
      merged.computeBoundingSphere()
      return merged
    }
    return [...byTile.entries()].map(([key, t]) => ({
      key,
      rails: merge(t.rails),
      ballast: merge(t.ballast),
      platforms: merge(t.platforms),
    }))
  }, [context, heightfield])
  useEffect(() => () => texture.dispose(), [texture])
  useEffect(
    () => () => {
      for (const t of tiles) for (const g of [t.rails, t.ballast, t.platforms]) g?.dispose()
    },
    [tiles],
  )
  const materials = useMemo(
    () => ({
      ballast: new MeshStandardMaterial({ color: BALLAST_COLOR, roughness: 1 }),
      // Hidden near the camera, where the track kit lays real rails (TrackKit.tsx).
      rails: holedForNearTrack(new MeshStandardMaterial({ map: texture, roughness: 0.95 })),
      platforms: new MeshStandardMaterial({ color: PLATFORM_COLOR, roughness: 0.9, side: DoubleSide }),
    }),
    [texture],
  )
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials])
  return (
    <group>
      {tiles.map((t) => (
        <group key={t.key}>
          {t.ballast && <mesh geometry={t.ballast} material={materials.ballast} />}
          {t.rails && <mesh geometry={t.rails} material={materials.rails} />}
          {t.platforms && <mesh geometry={t.platforms} material={materials.platforms} />}
        </group>
      ))}
    </group>
  )
}
