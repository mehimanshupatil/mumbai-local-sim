import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { TrackLayout } from '../data/track-layout'
import { Billboard } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, Vector3, type Group } from 'three'
import type { NetworkData } from '../data/network-types'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { buildTrainTrack } from './track-geometry'
import { stationCentre } from './rake-geometry'
import { registerLabel, unregisterLabel } from './station-labels'
import { WRBoard } from './WRBoard'

/** Track ribbons float just above the rail formation to avoid z-fighting. */
export const TRACK_LIFT = 0.12
/** A single track's visible width: a broad-gauge sleeper (~2.75 m) and a
 * little ballast, sized so the texture's rails (23% and 77% across) sit at
 * broad gauge, 1,676 mm apart. */
export const TRACK_WIDTH_SCENE_M = 3.1
/** Length of track covered by one texture tile: 4 sleepers at the real
 * ~0.6 m spacing (see track-texture.ts). */
const TRACK_TILE_LENGTH_SCENE_M = 2.4
const STATION_COLOR = '#7b1fa2'
const FAST_HALT_COLOR = '#e0a020'
/** WRBoard's own text is sized for close-up reading (see StationDressing);
 * scaled up so the floating corridor-level label stays legible from afar. */
const LABEL_SCALE = 9
/** Height of the floating label above its station marker. */
const LABEL_Y = 100

/**
 * A single running track as a textured ribbon (ballast+sleeper+rail, see
 * track-texture.ts) instead of a flat-colored line — width in scene metres,
 * UV.v scaled by along-track distance so the texture tiles realistically
 * regardless of a track's total length.
 */
export function trackRibbonGeometry(
  points: [number, number, number][],
  widthScene: number = TRACK_WIDTH_SCENE_M,
): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const half = widthScene / 2
  let dist = 0
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i]
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(points.length - 1, i + 1)]
    const dx = next[0] - prev[0]
    const dz = next[2] - prev[2]
    const len = Math.hypot(dx, dz) || 1
    const nx = -dz / len
    const nz = dx / len
    if (i > 0) {
      const [px, , pz] = points[i - 1]
      dist += Math.hypot(x - px, z - pz)
    }
    const v = dist / TRACK_TILE_LENGTH_SCENE_M
    positions.push(x + nx * half, y, z + nz * half, x - nx * half, y, z - nz * half)
    uvs.push(1, v, 0, v)
    if (i > 0) {
      const a = (i - 1) * 2
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

export function Corridor({
  network,
  layout,
  projection,
  heightfield,
  night,
  onSelectStation,
}: {
  network: NetworkData
  /** Where each Track really is (`pnpm bake:tracks`). */
  layout: TrackLayout
  projection: Projection
  heightfield: Heightfield
  night: number
  onSelectStation: (stationId: string) => void
}) {
  // The rails themselves are OSM's, drawn by RailwayContext (#51): this
  // component no longer draws a Track of its own.
  const centre = useMemo(() => buildTrainTrack(network, projection, 0), [network, projection])
  const stationPoints = useMemo(
    () =>
      network.stations.map((s) => {
        const { x, z } = stationCentre(centre, layout, s.chainageM)
        return { x, y: heightfield.railY(x, z), z, fastHalt: s.fastHalt }
      }),
    [network, centre, layout, heightfield],
  )
  /** World position of each label, for the declutter pass (see LABEL_Y). */
  const labelPoints = useMemo(
    () => stationPoints.map((p) => new Vector3(p.x, p.y + LABEL_Y, p.z)),
    [stationPoints],
  )
  const registerFloat = useCallback(
    (i: number, g: Group | null) => {
      registerLabel(network.stations[i].id, 'float', {
        group: g,
        point: labelPoints[i],
        scale: LABEL_SCALE,
        fastHalt: stationPoints[i].fastHalt,
      })
    },
    [network, labelPoints, stationPoints],
  )

  // Visibility is not decided here. Both this floating label and
  // StationDressing's close-up board are registered with station-labels.ts,
  // which picks one representation per Station and resolves overlaps across
  // every board on screen — neither component can see the other's, which is
  // how a floating label came to sit across a different Station's board (#26).
  useEffect(() => {
    const ids = network.stations.map((s) => s.id)
    return () => {
      for (const id of ids) unregisterLabel(id, 'float')
    }
  }, [network])

  return (
    <group>
      {network.stations.map((s, i) => (
        <StationMarker
          key={s.id}
          name={s.name}
          nameMr={s.nameMr}
          fastHalt={s.fastHalt}
          position={[stationPoints[i].x, stationPoints[i].y, stationPoints[i].z]}
          night={night}
          onSelect={() => onSelectStation(s.id)}
          labelRef={(g) => registerFloat(i, g)}
        />
      ))}
    </group>
  )
}

function StationMarker({
  name,
  nameMr,
  fastHalt,
  position: [x, y, z],
  night,
  onSelect,
  labelRef,
}: {
  name: string
  nameMr: string
  fastHalt: boolean
  position: [number, number, number]
  night: number
  onSelect: () => void
  /** station-labels.ts owns whether and how large this label draws. */
  labelRef: (g: Group | null) => void
}) {
  const color = fastHalt ? FAST_HALT_COLOR : STATION_COLOR
  const ref = useRef<Group>(null)
  useFrame(({ camera }) => {
    // Markers are sized for corridor-level views; shrink them as the camera
    // closes in (they stay as the station's click target, so never to zero).
    const g = ref.current
    if (!g) return
    const dist = camera.position.distanceTo(g.parent?.position ?? g.position)
    g.scale.setScalar(Math.min(1, Math.max(0.012, dist / 12000)))
  })
  return (
    <group
      position={[x, y, z]}
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
    >
      {/* Only the marker scales with distance. The label hangs outside it, so
          its size is the arbiter's alone rather than the product of two
          independent rules. */}
      <group ref={ref}>
        <mesh position={[0, 150, 0]}>
          <cylinderGeometry args={[18, 18, 300]} />
          <meshStandardMaterial color={color} />
        </mesh>
        {/* the marker head doubles as the platform lamp after dark */}
        <mesh position={[0, 330, 0]}>
          <sphereGeometry args={[55]} />
          <meshStandardMaterial color={color} emissive="#ffe9b0" emissiveIntensity={night * 1.6} />
        </mesh>
      </group>
      <Billboard ref={labelRef} position={[0, LABEL_Y, 0]}>
        <WRBoard name={name} nameMr={nameMr} night={night} />
      </Billboard>
    </group>
  )
}
