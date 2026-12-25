/**
 * The lineside equipment (#126), from our own kit (pnpm bake:lineside), stood
 * where lineside-equipment.ts places it: relay huts and location boxes, a
 * few hundred of each, drawn whole; the cable troughs and the wall and fence
 * bays, tens of thousands, built a TILE_M square at a time within NEAR_M of
 * the camera, which is where they can be seen from.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { network, trackLayout } from '../app-data'
import { areaRings, roadWidth } from './city-geometry'
import { loadContextLayer } from './context-layers'
import type { Heightfield } from './heightfield'
import { linesideEquipment, type Bay, type Equipment, type EquipmentInput, type EquipmentPlace, type Spot, type WallStyle } from './lineside-equipment'
import { BED_DEPTH_M, type Pt } from './lineside-place'
import type { Projection } from './projection'
import type { Crossing } from './railway-context'
import type { TrainTrack } from './track-geometry'

const base = import.meta.env.BASE_URL
const PIECES = ['relay-hut', 'location-box', 'wall-precast', 'wall-brick', 'fence'] as const
type Piece = (typeof PIECES)[number]
const TILE_M = 1000
const NEAR_M = 1200
/** A road counts as under a spot this far beyond its edge. */
const ROAD_MARGIN_M = 1.5

interface Kit {
  place: EquipmentPlace
  trough: { w: number; h: number; sunk: number }
  pieces: Record<string, { length: number }>
}
interface Part {
  geometry: BufferGeometry
  material: MeshStandardMaterial
  own: Matrix4
}
interface Loaded {
  kit: Kit
  parts: Map<Piece, Part[]>
  equipment: Equipment
}

function parts(root: Object3D): Part[] {
  root.updateMatrixWorld(true)
  const inv = new Matrix4().copy(root.matrixWorld).invert()
  const out: Part[] = []
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return
    const material = (o.material as MeshStandardMaterial).clone()
    // No environment map to shine with: metal reads black.
    material.metalness = Math.min(material.metalness, 0.15)
    out.push({ geometry: o.geometry, material, own: new Matrix4().copy(inv).multiply(o.matrixWorld) })
  })
  return out
}

async function load(projection: Projection, track: TrainTrack, rails: Pt[][], platforms: Pt[][], crossings: Crossing[]): Promise<Loaded> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const [kit, index, roads, buildings, ...scenes] = await Promise.all([
    fetch(`${base}models/lineside/kit.json`).then((r) => r.json() as Promise<Kit>),
    fetch(`${base}context/rails/index.json`).then((r) => r.json() as Promise<{ turnouts: EquipmentInput['turnouts'] }>),
    loadContextLayer('roads'),
    loadContextLayer('buildings'),
    ...PIECES.map((p) => loader.loadAsync(`${base}models/lineside/${p}.glb`)),
  ])
  // Off the first frames: placing them reads the whole Route's roads and buildings.
  await new Promise((r) => setTimeout(r, 0))
  const equipment = linesideEquipment(network, trackLayout, track, {
    place: kit.place,
    rails,
    platforms,
    roads: roads.features.flatMap((f) =>
      f.geometry.type === 'LineString' && f.properties.bridge !== 'yes' && f.properties.tunnel !== 'yes' && !(Number(f.properties.layer) < 0)
        ? [{ points: f.geometry.coordinates.map((q) => projection.toScene([q[0], q[1]]) as Pt), pad: roadWidth(f.properties) / 2 + ROAD_MARGIN_M }]
        : [],
    ),
    buildings: buildings.features.flatMap((f) => areaRings(f.geometry, projection).map((r) => r[0] as Pt[])),
    turnouts: index.turnouts,
    crossings,
    fenceFrom: 'virar',
  })
  return { kit, parts: new Map(PIECES.map((p, i) => [p, parts(scenes[i].scene)])), equipment }
}

const m4 = new Matrix4()
const pos = new Vector3()
const q = new Quaternion()
const scale = new Vector3()
const UP = new Vector3(0, 1, 0)

/**
 * A piece's matrix: its -x side toward the track (`away` its +x), standing
 * at `origin`, its length (Blender y, three.js -z) stretched by `stretch`.
 */
function pose(origin: Pt, y: number, away: Pt, stretch: number): Matrix4 {
  return m4.compose(pos.set(origin[0], y, origin[1]), q.setFromAxisAngle(UP, Math.atan2(-away[1], away[0])), scale.set(1, 1, stretch))
}
/** Which way a piece runs along, given its way out: three.js -z turned as pose() turns it. */
const alongOf = (away: Pt): Pt => [away[1], -away[0]]

function instanced(list: { part: Part; matrices: Matrix4[] }[], name: string): InstancedMesh[] {
  return list
    .filter((l) => l.matrices.length)
    .map(({ part, matrices }) => {
      const inst = new InstancedMesh(part.geometry, part.material, matrices.length)
      matrices.forEach((m, i) => inst.setMatrixAt(i, m))
      inst.computeBoundingSphere()
      inst.name = name
      return inst
    })
}

/** Huts and boxes: each centred on its spot. */
function spots(ld: Loaded, piece: Piece, list: Spot[], y: (x: number, z: number) => number): InstancedMesh[] {
  const len = ld.kit.pieces[piece].length
  return instanced(
    (ld.parts.get(piece) ?? []).map((part) => ({
      part,
      matrices: list.map((s) => {
        const a = alongOf(s.away)
        const o: Pt = [s.x - a[0] * (len / 2), s.z - a[1] * (len / 2)]
        return pose(o, y(s.x, s.z), s.away, 1).clone().multiply(part.own)
      }),
    })),
    `lineside:${piece}`,
  )
}

/** One tile's wall and fence bays, each stretched to meet the next. */
function bayMeshes(ld: Loaded, bays: Bay[], ground: (x: number, z: number) => number): InstancedMesh[] {
  const out: InstancedMesh[] = []
  for (const style of ['wall-precast', 'wall-brick', 'fence'] as WallStyle[]) {
    const list = bays.filter((b) => b.style === style)
    if (!list.length) continue
    const bay = ld.kit.pieces[style].length
    out.push(
      ...instanced(
        (ld.parts.get(style) ?? []).map((part) => ({
          part,
          matrices: list.map((b) => {
            const a = alongOf(b.away)
            const dx = b.b[0] - b.a[0]
            const dz = b.b[1] - b.a[1]
            const from = a[0] * dx + a[1] * dz >= 0 ? b.a : b.b
            return pose(from, ground(from[0], from[1]), b.away, Math.hypot(dx, dz) / bay).clone().multiply(part.own)
          }),
        })),
        `lineside:${style}`,
      ),
    )
  }
  return out
}

/** The troughs crossing one tile, swept as a box section on the ballast. */
function troughGeometry(runs: Pt[][], t: Kit['trough'], railY: (x: number, z: number) => number): BufferGeometry | null {
  const P: number[] = []
  const N: number[] = []
  const hw = t.w / 2
  for (const run of runs) {
    const ring = run.map((p, i) => {
      const a = run[Math.max(0, i - 1)]
      const b = run[Math.min(run.length - 1, i + 1)]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const nx = (b[1] - a[1]) / l
      const nz = -(b[0] - a[0]) / l
      const y = railY(p[0], p[1]) - BED_DEPTH_M
      return { l: [p[0] - nx * hw, p[1] - nz * hw], r: [p[0] + nx * hw, p[1] + nz * hw], lo: y - t.sunk, hi: y - t.sunk + t.h, nx, nz }
    })
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i]
      const b = ring[i + 1]
      const quad = (p: number[][], n: number[]) => {
        // Wound clockwise as listed: each quad below is listed against three.js's front face.
        for (const k of [0, 2, 1, 0, 3, 2]) {
          P.push(...p[k])
          N.push(...n)
        }
      }
      quad([[a.l[0], a.hi, a.l[1]], [a.r[0], a.hi, a.r[1]], [b.r[0], b.hi, b.r[1]], [b.l[0], b.hi, b.l[1]]], [0, 1, 0])
      quad([[a.r[0], a.lo, a.r[1]], [b.r[0], b.lo, b.r[1]], [b.r[0], b.hi, b.r[1]], [a.r[0], a.hi, a.r[1]]], [a.nx, 0, a.nz])
      quad([[b.l[0], b.lo, b.l[1]], [a.l[0], a.lo, a.l[1]], [a.l[0], a.hi, a.l[1]], [b.l[0], b.hi, b.l[1]]], [-a.nx, 0, -a.nz])
    }
  }
  if (!P.length) return null
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(N), 3))
  g.computeBoundingSphere()
  return g
}

const tileOf = (p: Pt) => `${Math.floor(p[0] / TILE_M)},${Math.floor(p[1] / TILE_M)}`

interface Tiles {
  bays: Map<string, Bay[]>
  troughs: Map<string, Pt[][]>
  built: Map<string, Group>
}

function tiles(eq: Equipment): Tiles {
  const bays = new Map<string, Bay[]>()
  for (const b of eq.bays) {
    const k = tileOf(b.a)
    const list = bays.get(k)
    if (list) list.push(b)
    else bays.set(k, [b])
  }
  // Each run cut where it crosses into the next tile, the cut sharing its point.
  const troughs = new Map<string, Pt[][]>()
  for (const run of eq.troughs) {
    let piece: Pt[] = [run[0]]
    let k = tileOf(run[0])
    const flush = () => {
      if (piece.length >= 2) {
        const list = troughs.get(k)
        if (list) list.push(piece)
        else troughs.set(k, [piece])
      }
    }
    for (let i = 1; i < run.length; i++) {
      piece.push(run[i])
      const nk = tileOf(run[i])
      if (nk !== k) {
        flush()
        piece = [run[i]]
        k = nk
      }
    }
    flush()
  }
  return { bays, troughs, built: new Map() }
}

export function LinesideEquipment({
  track,
  rails,
  platforms,
  crossings,
  heightfield,
  projection,
}: {
  track: TrainTrack
  rails: Pt[][]
  platforms: Pt[][]
  crossings: Crossing[]
  heightfield: Heightfield
  projection: Projection
}) {
  const camera = useThree((s) => s.camera)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    let cancelled = false
    load(projection, track, rails, platforms, crossings)
      .then((l) => !cancelled && setLoaded(l))
      .catch((e) => console.warn('lineside equipment failed to load:', e))
    return () => {
      cancelled = true
    }
  }, [projection, track, rails, platforms, crossings])

  const bed = useMemo(() => (x: number, z: number) => heightfield.railY(x, z) - BED_DEPTH_M, [heightfield])
  const fixed = useMemo(() => {
    if (!loaded) return []
    const { equipment: eq } = loaded
    return [...spots(loaded, 'relay-hut', eq.huts, heightfield.groundY), ...spots(loaded, 'location-box', eq.boxes, bed)]
  }, [loaded, heightfield, bed])
  useEffect(() => () => fixed.forEach((m) => m.dispose()), [fixed])

  const root = useMemo(() => new Group(), [])
  const troughMaterial = useMemo(() => new MeshStandardMaterial({ color: '#bdb6a8', roughness: 0.95 }), [])
  const state = useRef<Tiles | null>(null)
  useEffect(() => {
    if (!loaded) return
    const t = tiles(loaded.equipment)
    state.current = t
    if (import.meta.env.DEV)
      (window as unknown as { lineside?: unknown }).lineside = {
        huts: loaded.equipment.huts,
        boxes: loaded.equipment.boxes,
        bays: loaded.equipment.bays,
        troughs: loaded.equipment.troughs,
        get built() {
          return [...t.built.keys()]
        },
      }
    return () => {
      for (const g of t.built.values()) {
        root.remove(g)
        g.traverse((o) => {
          if (o instanceof Mesh && !(o instanceof InstancedMesh)) o.geometry.dispose()
          if (o instanceof InstancedMesh) o.dispose()
        })
      }
      state.current = null
    }
  }, [loaded, root])

  const last = useRef(0)
  useFrame(({ clock }) => {
    const t = state.current
    if (!t || !loaded || clock.elapsedTime - last.current < 0.5) return
    last.current = clock.elapsedTime
    const cx = camera.position.x
    const cz = camera.position.z
    const k0x = Math.floor((cx - NEAR_M) / TILE_M)
    const k1x = Math.floor((cx + NEAR_M) / TILE_M)
    const k0z = Math.floor((cz - NEAR_M) / TILE_M)
    const k1z = Math.floor((cz + NEAR_M) / TILE_M)
    const want = new Set<string>()
    for (let kx = k0x; kx <= k1x; kx++) for (let kz = k0z; kz <= k1z; kz++) want.add(`${kx},${kz}`)
    let builtOne = false
    for (const k of want) {
      if (t.built.has(k) || builtOne) continue
      if (!t.bays.has(k) && !t.troughs.has(k)) continue
      // One tile a check, so walking into new ground never stalls a frame.
      builtOne = true
      const g = new Group()
      g.name = `lineside:${k}`
      for (const m of bayMeshes(loaded, t.bays.get(k) ?? [], heightfield.groundY)) g.add(m)
      const tg = troughGeometry(t.troughs.get(k) ?? [], loaded.kit.trough, heightfield.railY)
      if (tg) g.add(new Mesh(tg, troughMaterial))
      t.built.set(k, g)
      root.add(g)
    }
    for (const [k, g] of t.built) g.visible = want.has(k)
  })

  return (
    <>
      <primitive object={root} />
      {fixed.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </>
  )
}
