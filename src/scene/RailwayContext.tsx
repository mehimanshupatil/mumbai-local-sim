/**
 * The railway as OSM maps it (#51): every rail with its ballast, and the
 * real platforms. The scene draws no rails of its own. The geometry
 * is in railway-context.ts; this loads the layers and draws it.
 */
import { faceFinish, type FaceFinish } from '../data/platform-faces'
import { loadContextLayer } from './context-layers'
import { useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, Color, DoubleSide, MeshStandardMaterial, ShapeUtils, Vector2 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { ContextCollection } from '../data/context'
import type { NetworkData } from '../data/network-types'
import { TRACK_LIFT, trackRibbonGeometry } from './track-ribbon'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import {
  corridorLocator,
  crossings,
  footbridgeWays,
  platformOutlines,
  osmRails,
  isBridge,
  streetCover,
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
import { densify, refine } from './slab-mesh'
import { withTubeLight } from './tube-light'
import { holedForNearTrack } from './near-track-disc'
import { buildTrainTrack } from './track-geometry'
import { sceneFlyover } from './scene-flyover'
import { FLYOVER_BALLAST_M, splitWhere } from './flyover-lift'
import { stationBridges, type BridgeDressing, type BridgeLine, type FobKitInfo } from './fob-layout'
import type { StationKitInfo } from './platform-layout'
import { weatherSurface } from './surface-weather'

/** Side of a culling tile. */
const TILE_M = 2000
/** Rail samples (10 m apart) per piece a rail is cut into, about a tile's worth. */
const TILE_SAMPLES = 150

export interface RailwayContextData {
  rails: [number, number][][]
  /** The rails not on a bridge, for the ballast strips. */
  groundRails: [number, number][][]
  platforms: PlatformOutline[]
  crossings: Crossing[]
  /** Stations OSM maps platforms at; the rest keep the derived ones. */
  platformStations: Set<string>
  /** Every Station's foot-over-bridges (#148), placed: the platform kit draws them, the wires' supports keep clear of them. */
  bridges: { line: BridgeLine; dressing: BridgeDressing }[]
  fobKit: FobKitInfo | null
}

/** The OSM railway layers, loaded once and turned into scene geometry. */
export function useRailwayContext(network: NetworkData, projection: Projection): RailwayContextData | null {
  const [layers, setLayers] = useState<{ railway: ContextCollection; water: ContextCollection; footbridges: ContextCollection | null; fobKit: FobKitInfo | null; stationKit: StationKitInfo | null; roads: ContextCollection | null; buildings: ContextCollection | null } | null>(null)
  useEffect(() => {
    let cancelled = false
    // The bridges are extras: without their layer or kit, the platforms stand without them.
    const optional = <T,>(p: Promise<T>, what: string) =>
      p.catch((err) => {
        console.error(`${what} failed to load, the Stations go without it:`, err)
        return null
      })
    Promise.all([
      loadContextLayer('railway'),
      loadContextLayer('water'),
      optional(loadContextLayer('footbridges'), 'footbridges'),
      optional(
        fetch(`${import.meta.env.BASE_URL}models/fob/kit.json`).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          return r.json() as Promise<FobKitInfo>
        }),
        'the bridge kit',
      ),
      optional(
        fetch(`${import.meta.env.BASE_URL}models/station/kit.json`).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          return r.json() as Promise<StationKitInfo>
        }),
        'the station equipment kit',
      ),
      optional(loadContextLayer('roads'), 'the roads'),
      optional(loadContextLayer('buildings'), 'the buildings'),
    ])
      .then(([railway, water, footbridges, fobKit, stationKit, roads, buildings]) => {
        if (!cancelled) setLayers({ railway, water, footbridges, fobKit, stationKit, roads, buildings })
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
    const rails = osmRails(layers.railway, projection)
    return {
      rails,
      // The rails on solid ground: a bridge's own deck carries the rest (#122), no ballast under it.
      groundRails: osmRails(layers.railway, projection, (t) => !isBridge(t)),
      bridges: layers.footbridges && layers.fobKit ? stationBridges(platforms, rails, footbridgeWays(layers.footbridges, projection), layers.fobKit, layers.stationKit ?? undefined, layers.roads ? streetCover(layers.roads, projection, layers.buildings ?? undefined) : undefined) : [],
      fobKit: layers.fobKit,
      platforms,
      crossings: crossings(layers.railway, layers.water, projection, locate),
      platformStations: new Set(platforms.flatMap((p) => (p.stationId ? [p.stationId] : []))),
    }
  }, [layers, network, projection])
}

/** The platform face's paint, fresh and faded (`faceFinish` in src/data/platform-faces.ts). */
const FACE_FRESH = '#7a3328'
const FACE_FADED = '#8c6266'

const TOP = new Color(PLATFORM_COLOR)
const FACE: Record<FaceFinish, Color> = { fresh: new Color(FACE_FRESH), faded: new Color(FACE_FADED), plain: TOP }

/**
 * A platform outline as a slab: top at platform height, walls down into the
 * embankment, coloured per vertex (top concrete, walls `face`). The walls have
 * their own vertices, so neither colour nor normals blend round the edge.
 */
/** The longest edge a slab's outline keeps, and the longest its top's triangles keep. */
const SLAB_EDGE_M = 4
const SLAB_STEP_M = 6

function platformSlab(outline: [number, number][], heightfield: Heightfield, face: Color): BufferGeometry {
  // OSM's outline has a corner every hundred metres or so; between them a flat top
  // strays from the rail height the platform's floor band and furniture stand on.
  const ring = densify(outline, SLAB_EDGE_M)
  const n = ring.length
  const positions: number[] = []
  const colors: number[] = []
  const top = ring.map(([x, z]) => heightfield.railY(x, z) + PLATFORM_H)
  const foot = ring.map(([x, z]) => heightfield.railY(x, z) - PLATFORM_FOOT_M)
  // The top, its long triangles split; the ring's own points come first, so i < n is ring[i].
  const points: [number, number][] = [...ring]
  const tris = ShapeUtils.triangulateShape(
    ring.map(([x, z]) => new Vector2(x, z)),
    [],
  ).map(([a, b, c]) => {
    // Wound to face up (+y): in x/z, counter-clockwise seen from above is clockwise in the plane.
    const cross = (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]) - (ring[b][1] - ring[a][1]) * (ring[c][0] - ring[a][0])
    return (cross < 0 ? [a, b, c] : [a, c, b]) as [number, number, number]
  })
  const indices = refine(points, tris, SLAB_STEP_M).flat()
  points.forEach(([x, z], i) => {
    positions.push(x, i < n ? top[i] : heightfield.railY(x, z) + PLATFORM_H, z)
    colors.push(TOP.r, TOP.g, TOP.b)
  })
  // Each wall a quad of its own: a, b at the top, then their feet.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const o = positions.length / 3
    for (const [k, y] of [
      [i, top[i]],
      [j, top[j]],
      [j, foot[j]],
      [i, foot[i]],
    ] as const) {
      positions.push(ring[k][0], y, ring[k][1])
      colors.push(face.r, face.g, face.b)
    }
    indices.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geo.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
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
    // A Harbour rail on the flyover rides its height (#205).
    const flyover = sceneFlyover()
    const lifted = (run: [number, number][], lift: number, fly: number[] | null = null, from = 0) =>
      run.map(([x, z], i) => [x, heightfield.railY(x, z) + lift + (fly ? fly[from + i] : 0), z] as [number, number, number])
    // Long rails are cut at tile edges, overlapping a sample so the pieces meet.
    for (const run of context.rails) {
      const fly = flyover.run(run)
      for (let a = 0; a < run.length - 1; a += TILE_SAMPLES) {
        const piece = run.slice(a, Math.min(run.length, a + TILE_SAMPLES + 1))
        tile(piece[0]).rails.push(trackRibbonGeometry(lifted(piece, TRACK_LIFT, fly, a)))
      }
    }
    // The ballast only where the rails are on the ground: a bridge's deck is open over the water,
    // and the flyover's girders carry the Harbour's rails over the Western line.
    for (const whole of context.groundRails) {
      const fly = flyover.run(whole)
      const idx = whole.map((_, i) => i)
      for (const run of fly ? splitWhere(idx, (i) => fly[i] <= FLYOVER_BALLAST_M) : [idx])
        for (let a = 0; a < run.length - 1; a += TILE_SAMPLES) {
          const piece = run.slice(a, Math.min(run.length, a + TILE_SAMPLES + 1))
          tile(whole[piece[0]]).ballast.push(trackRibbonGeometry(lifted(piece.map((i) => whole[i]), -BALLAST_DEPTH_M, fly, piece[0]), BALLAST_STRIP_W))
        }
    }
    for (const p of context.platforms) tile(p.ring[0]).platforms.push(platformSlab(p.ring, heightfield, FACE[faceFinish(p.stationId)]))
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
      // The ballast and the far rails lit by the nearest Stations' tubes after dark too, beside the platforms.
      ballast: withTubeLight(weatherSurface(new MeshStandardMaterial({ color: BALLAST_COLOR, roughness: 1 }), 'ballast')),
      // Hidden near the camera, where the track kit lays real rails (TrackKit.tsx).
      rails: withTubeLight(holedForNearTrack(new MeshStandardMaterial({ map: texture, roughness: 0.95 }))),
      // Lit by the nearest Stations' tubes after dark, and glowing faintly from afar where none is built (tube-light.ts).
      platforms: withTubeLight(weatherSurface(new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: DoubleSide }), 'paving'), { farGlow: true }),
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
