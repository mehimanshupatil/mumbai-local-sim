/**
 * Real track near the camera (#70), from our own track kit (`pnpm bake:track`):
 * the kit's pieces laid wherever the OSM rails join (track-joins.ts) and plain
 * track swept along the rest (near-track.ts), within NEAR_M of the camera.
 * Beyond it the textured ribbon (RailwayContext.tsx) stands in, holed inside
 * the disc so the two never show at once (near-track-disc.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Vector3,
  type Material,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { BALLAST_COLOR } from './StationDressing'
import type { Heightfield } from './heightfield'
import { buildNearTrack, type Strip } from './near-track'
import { nearTrackDisc } from './near-track-disc'
import type { RailwayContextData } from './RailwayContext'
import { findJoins, footprint, type Kit, type Placement } from './track-joins'

/** How far from the camera real track is laid. */
const NEAR_M = 280
/** Rebuilt once the camera has moved this far from where it was last laid. */
const REBUILD_M = 70
/** Above this height over the ground the camera is too far for real track to show. */
const MAX_HEIGHT_M = 220
/** Sleepers this close get their pads and clips drawn too. */
const CLIPS_M = 90
/** Pieces are laid this far out, past the disc, so none pops in at its edge. */
const PIECES_M = NEAR_M + 60

interface Loaded {
  kit: Kit
  pieces: Map<string, Object3D>
  /** The plain-track sleeper's meshes, one per material. */
  sleeper: Mesh[]
}

const base = `${import.meta.env.BASE_URL}models/track/`

/** Metal as the kit has it reads black without an environment map; keep it dull. */
function tame(m: Material) {
  if (m instanceof MeshStandardMaterial) m.metalness = Math.min(m.metalness, 0.3)
  // A mirrored diamond is an instance with a negative scale, which turns its faces inside out.
  m.side = DoubleSide
}

async function loadKit(): Promise<Loaded> {
  const kit = (await (await fetch(`${base}kit.json`)).json()) as Kit
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const pieces = new Map<string, Object3D>()
  await Promise.all(
    Object.keys(kit.pieces).map(async (name) => {
      const gltf = await loader.loadAsync(`${base}${name}.glb`)
      gltf.scene.traverse((o) => {
        if (o instanceof Mesh) {
          tame(o.material as Material)
          o.receiveShadow = true
        }
      })
      pieces.set(name, gltf.scene)
    }),
  )
  const sleeper: Mesh[] = []
  pieces.get('sleeper')?.traverse((o) => {
    if (o instanceof Mesh) sleeper.push(o)
  })
  return { kit, pieces, sleeper }
}

function geometry(strip: Strip): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(strip.positions), 3))
  g.setIndex(strip.indices)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

export function TrackKit({ context, heightfield }: { context: RailwayContextData; heightfield: Heightfield }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  // Where real track is laid around: moved when the camera has gone far enough.
  const camera = useThree((s) => s.camera)
  const [centre, setCentre] = useState<[number, number] | null>(null)
  useFrame(() => {
    const { x, y, z } = camera.position
    const high = y - heightfield.railY(x, z) > MAX_HEIGHT_M
    if (high) {
      if (centre) setCentre(null)
      return
    }
    if (!centre || Math.hypot(x - centre[0], z - centre[1]) > REBUILD_M) setCentre([x, z])
  })
  // Loaded the first time the camera comes down to the track, not before: from
  // the map's height the ribbon is all there is to see.
  const wanted = centre !== null
  useEffect(() => {
    if (!wanted || loaded) return
    let cancelled = false
    loadKit()
      .then((l) => !cancelled && setLoaded(l))
      .catch((err) => console.error('track kit failed to load, the ribbon stands alone:', err))
    return () => {
      cancelled = true
    }
  }, [wanted, loaded])

  // Joins found once, each with the test for whether a point lies on it.
  const joins = useMemo(() => {
    if (!loaded) return []
    return findJoins(context.ways, loaded.kit).map((p) => ({ p, on: footprint(p, loaded.kit) }))
  }, [context, loaded])
  const boxes = useMemo(
    () =>
      context.rails.map((r) => {
        let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity]
        for (const [x, z] of r) {
          x0 = Math.min(x0, x)
          z0 = Math.min(z0, z)
          x1 = Math.max(x1, x)
          z1 = Math.max(z1, z)
        }
        return [x0, z0, x1, z1] as [number, number, number, number]
      }),
    [context],
  )

  const materials = useMemo(
    () => ({
      rail: new MeshStandardMaterial({ color: '#6b5546', roughness: 0.8, metalness: 0.2, side: DoubleSide }),
      head: new MeshStandardMaterial({ color: '#b9b6b0', roughness: 0.3, metalness: 0.3, side: DoubleSide }),
      ballast: new MeshStandardMaterial({ color: BALLAST_COLOR, roughness: 1, side: DoubleSide }),
    }),
    [],
  )
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials])

  const near = useMemo(() => {
    if (!loaded || !centre) return null
    const [cx, cz] = centre
    const close = joins.filter(({ p }) => Math.hypot(p.x - cx, p.z - cz) < PIECES_M)
    const track = buildNearTrack({
      rails: context.rails,
      boxes,
      centre,
      radiusM: NEAR_M,
      kit: loaded.kit,
      onPiece: (x, z) => close.some(({ on }) => on(x, z)),
      railY: heightfield.railY,
    })
    return { track, pieces: close.map(({ p }) => p) }
  }, [loaded, centre, joins, context, boxes, heightfield])

  // The disc the ribbon is holed in follows what was laid.
  useEffect(() => {
    nearTrackDisc.uNearRadius.value = near && centre ? NEAR_M - 2 : 0
    if (centre) nearTrackDisc.uNearCentre.value.set(centre[0], centre[1])
  }, [near, centre])
  useEffect(() => () => void (nearTrackDisc.uNearRadius.value = 0), [])

  const meshes = useMemo(() => {
    if (!near || !loaded) return null
    const group = new Group()
    const owned: { dispose(): void }[] = []
    for (const [strip, m] of [
      [near.track.rails, materials.rail],
      [near.track.heads, materials.head],
      [near.track.ballast, materials.ballast],
    ] as const) {
      if (!strip.indices.length) continue
      const g = geometry(strip)
      owned.push(g)
      const mesh = new Mesh(g, m)
      mesh.receiveShadow = true
      group.add(mesh)
    }
    // Sleepers: every one's concrete; only the nearest get their pads and clips.
    const { sleepers, sleeperCount } = near.track
    const [cx, cz] = centre!
    let clipCount = 0
    while (clipCount < sleeperCount) {
      const i = clipCount * 4
      if (Math.hypot(sleepers[i] - cx, sleepers[i + 2] - cz) > CLIPS_M) break
      clipCount++
    }
    const m4 = new Matrix4()
    const q = new Quaternion()
    const up = new Vector3(0, 1, 0)
    const one = new Vector3(1, 1, 1)
    const pos = new Vector3()
    const root = loaded.pieces.get('sleeper')!
    root.updateMatrixWorld(true)
    const own = new Matrix4()
    for (const part of loaded.sleeper) {
      // The part's own node transform (meshopt quantization puts a scale and offset there).
      own.copy(root.matrixWorld).invert().multiply(part.matrixWorld)
      const isBody = (part.material as Material).name === 'sleeper'
      const count = isBody ? sleeperCount : clipCount
      if (!count) continue
      const inst = new InstancedMesh(part.geometry, part.material as Material, count)
      for (let k = 0; k < count; k++) {
        const i = k * 4
        m4.compose(pos.set(sleepers[i], sleepers[i + 1], sleepers[i + 2]), q.setFromAxisAngle(up, sleepers[i + 3]), one)
        inst.setMatrixAt(k, m4.multiply(own))
      }
      inst.computeBoundingSphere()
      inst.receiveShadow = true
      owned.push({ dispose: () => inst.dispose() })
      group.add(inst)
    }
    // The pieces: one instanced mesh per piece and material, every placement of it an instance.
    const byPiece = new Map<string, Placement[]>()
    for (const p of near.pieces) byPiece.set(p.piece, [...(byPiece.get(p.piece) ?? []), p])
    for (const [name, list] of byPiece) {
      const piece = loaded.pieces.get(name)!
      piece.updateMatrixWorld(true)
      const places = list.map((p) => placement(p, loaded, heightfield))
      piece.traverse((o) => {
        if (!(o instanceof Mesh)) return
        const local = new Matrix4().copy(piece.matrixWorld).invert().multiply(o.matrixWorld)
        const inst = new InstancedMesh(o.geometry, o.material as Material, places.length)
        places.forEach((m, k) => inst.setMatrixAt(k, m4.copy(m).multiply(local)))
        inst.computeBoundingSphere()
        inst.receiveShadow = true
        owned.push({ dispose: () => inst.dispose() })
        group.add(inst)
      })
    }
    return { group, owned }
  }, [near, loaded, materials, centre, heightfield])
  useEffect(() => () => meshes?.owned.forEach((o) => o.dispose()), [meshes])
  // DEV: what is laid, for checking by numbers and for aiming a camera at a piece.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { trackKit: unknown }).trackKit = {
      joins: joins.length,
      all: joins.map(({ p }) => p),
      railY: heightfield.railY,
      byPiece: joins.reduce<Record<string, number>>((m, { p }) => ((m[p.piece] = (m[p.piece] ?? 0) + 1), m), {}),
      centre,
      group: meshes?.group,
      near: near && { pieces: near.pieces, sleepers: near.track.sleeperCount, railTris: near.track.rails.indices.length / 3 },
    }
  }, [joins, near, centre, meshes, heightfield])

  const root = useRef<Group>(null)
  return <group ref={root}>{meshes && <primitive object={meshes.group} />}</group>
}

/**
 * Where a kit piece goes at a join: turned along it, stretched or mirrored
 * across as it says, at rail height, with the piece's own point `offset` on
 * the join.
 */
function placement(p: Placement, loaded: Loaded, heightfield: Heightfield): Matrix4 {
  const at = new Matrix4().compose(
    new Vector3(p.x, heightfield.railY(p.x, p.z) - loaded.kit.rail.top_z, p.z),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(-p.heading[0], -p.heading[1])),
    new Vector3(p.scaleX, 1, 1),
  )
  return at.multiply(new Matrix4().makeTranslation(-p.offset[0], -p.offset[1], -p.offset[2]))
}
