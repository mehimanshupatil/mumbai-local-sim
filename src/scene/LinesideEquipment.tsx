/**
 * The lineside equipment (#126), from our own kit (pnpm bake:lineside), stood
 * where lineside-equipment.ts places it: relay huts and location boxes, a
 * few hundred of each, drawn whole; the cable troughs and the wall and fence
 * bays, tens of thousands, built a TILE_M square at a time within NEAR_M of
 * the camera, which is where they can be seen from.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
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
import { CLUTTER_KINDS, linesideEquipment, TUFT_CLUMP, TUFT_CLUMP_R, TUFT_KINDS, type Bay, type Equipment, type EquipmentInput, type EquipmentPlace, type Spot, type Tuft } from './lineside-equipment'
import { BED_DEPTH_M, type Pt } from './lineside-place'
import { byTile, polylinesByTile, useNearTiles } from './near-tiles'
import type { Projection } from './projection'
import type { Crossing } from './railway-context'
import type { TrainTrack } from './track-geometry'

const base = import.meta.env.BASE_URL
const PIECES = ['relay-hut', 'location-box', 'box-fence', 'wall-precast', 'wall-brick', 'fence', 'palisade', 'railing', ...TUFT_KINDS, ...CLUTTER_KINDS] as const
type Piece = (typeof PIECES)[number]
const TILE_M = 1000
const NEAR_M = 1200
/** The tufts of grass: small tiles, drawn only close by, where a tuft is more than a speck. */
const TUFT_TILE_M = 250
const TUFT_NEAR_M = 320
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
    // A tuft's blades are single faces, seen from either side.
    if ((TUFT_KINDS as readonly string[]).includes(material.name)) material.side = DoubleSide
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
      f.geometry.type === 'LineString' && f.properties.bridge !== 'yes'
        ? [{ points: f.geometry.coordinates.map((q) => projection.toScene([q[0], q[1]]) as Pt), pad: roadWidth(f.properties) / 2 + ROAD_MARGIN_M }]
        : [],
    ),
    buildings: buildings.features.flatMap((f) => areaRings(f.geometry, projection).map((r) => r[0] as Pt[])),
    turnouts: index.turnouts,
    crossings,
    fenceFrom: 'virar',
    railingBay: kit.pieces.railing.length,
    clutterLength: Object.fromEntries(CLUTTER_KINDS.map((k) => [k, kit.pieces[k]?.length ?? 3])),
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

/** One tile's wall and fence bays (on the ground) and railings (on the bed), each stretched to meet the next. */
function bayMeshes(
  ld: Loaded,
  bays: Bay[],
  railings: Equipment['railings'],
  ground: (x: number, z: number) => number,
  bed: (x: number, z: number) => number,
): InstancedMesh[] {
  const out: InstancedMesh[] = []
  for (const style of ['wall-precast', 'wall-brick', 'fence', 'palisade', 'railing'] as const) {
    const list: Omit<Bay, 'style'>[] = style === 'railing' ? railings : bays.filter((b) => b.style === style)
    const y = style === 'railing' ? bed : ground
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
            return pose(from, y(from[0], from[1]), b.away, Math.hypot(dx, dz) / bay).clone().multiply(part.own)
          }),
        })),
        `lineside:${style}`,
      ),
    )
  }
  return out
}

/** One tile's tufts, an instanced mesh per kind, each turned about its foot and sized. */
function tuftMeshes(ld: Loaded, tufts: Tuft[], ground: (x: number, z: number) => number, bed: (x: number, z: number) => number): InstancedMesh[] {
  return TUFT_KINDS.flatMap((kind, i) => {
    const list = tufts.filter((t) => t.kind === i)
    return instanced(
      (ld.parts.get(kind) ?? []).map((part) => ({
        part,
        matrices: list.flatMap((t) =>
          Array.from({ length: TUFT_CLUMP }, (_, j) => {
            // Spread round the clump's spot by its own turn, each a little smaller than the last.
            const a = t.turn + (j * Math.PI * 2) / TUFT_CLUMP
            const r = j ? TUFT_CLUMP_R * (0.45 + 0.5 * ((t.size * 7.3 * j) % 1)) : 0
            const x = t.x + Math.cos(a) * r
            const z = t.z + Math.sin(a) * r
            return m4
              .compose(pos.set(x, (t.bed ? bed : ground)(x, z), z), q.setFromAxisAngle(UP, a * 1.7), scale.setScalar(t.size * (1 - 0.15 * j)))
              .clone()
              .multiply(part.own)
          }),
        ),
      })),
      `lineside:${kind}`,
    )
  })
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
    return [
      ...spots(loaded, 'relay-hut', eq.huts, heightfield.groundY),
      ...spots(loaded, 'location-box', eq.boxes, bed),
      ...spots(loaded, 'box-fence', eq.boxes.filter((b) => b.fenced), bed),
    ]
  }, [loaded, heightfield, bed])
  useEffect(() => () => fixed.forEach((m) => m.dispose()), [fixed])

  const root = useMemo(() => new Group(), [])
  const troughMaterial = useMemo(() => new MeshStandardMaterial({ color: '#bdb6a8', roughness: 0.95 }), [])
  const tiles = useMemo(() => {
    if (!loaded) return null
    const bays = byTile(loaded.equipment.bays, (b) => b.a, TILE_M)
    const railings = byTile(loaded.equipment.railings, (b) => b.a, TILE_M)
    const troughs = polylinesByTile(loaded.equipment.troughs, (p) => p, TILE_M)
    const clutter = byTile(loaded.equipment.clutter, (c) => [c.x, c.z], TILE_M)
    return { bays, railings, troughs, clutter, keys: new Set([...bays.keys(), ...railings.keys(), ...troughs.keys(), ...clutter.keys()]) }
  }, [loaded])
  const build = useCallback(
    (k: string) => {
      const g = new Group()
      g.name = `lineside:${k}`
      if (!loaded || !tiles) return g
      for (const m of bayMeshes(loaded, tiles.bays.get(k) ?? [], tiles.railings.get(k) ?? [], heightfield.groundY, bed)) g.add(m)
      // The cess's clutter, on the bed or the ground as it lies.
      const lying = tiles.clutter.get(k) ?? []
      for (const kind of CLUTTER_KINDS)
        for (const onBed of [true, false]) {
          const list = lying.filter((c) => c.kind === kind && c.bed === onBed)
          if (list.length) for (const m of spots(loaded, kind, list, onBed ? bed : heightfield.groundY)) g.add(m)
        }
      const tg = troughGeometry(tiles.troughs.get(k) ?? [], loaded.kit.trough, heightfield.railY)
      if (tg) g.add(new Mesh(tg, troughMaterial))
      return g
    },
    [loaded, tiles, heightfield, troughMaterial, bed],
  )
  const built = useNearTiles(root, tiles?.keys ?? null, build, TILE_M, NEAR_M, 'lineside')

  const tuftRoot = useMemo(() => new Group(), [])
  const tuftTiles = useMemo(() => (loaded ? byTile(loaded.equipment.tufts, (t) => [t.x, t.z], TUFT_TILE_M) : null), [loaded])
  const tuftKeys = useMemo(() => (tuftTiles ? new Set(tuftTiles.keys()) : null), [tuftTiles])
  const buildTufts = useCallback(
    (k: string) => {
      const g = new Group()
      g.name = `lineside-tufts:${k}`
      // Small and many: they take the sun's shadows but cast none worth their cost.
      g.userData.noCast = true
      if (loaded && tuftTiles) for (const m of tuftMeshes(loaded, tuftTiles.get(k) ?? [], heightfield.groundY, bed)) g.add(m)
      return g
    },
    [loaded, tuftTiles, heightfield, bed],
  )
  const tuftsBuilt = useNearTiles(tuftRoot, tuftKeys, buildTufts, TUFT_TILE_M, TUFT_NEAR_M, 'lineside-tufts')
  useEffect(() => {
    if (!loaded || !import.meta.env.DEV) return
    ;(window as unknown as { lineside?: unknown }).lineside = {
      huts: loaded.equipment.huts,
      boxes: loaded.equipment.boxes,
      bays: loaded.equipment.bays,
      railings: loaded.equipment.railings,
      troughs: loaded.equipment.troughs,
      tufts: loaded.equipment.tufts,
      clutter: loaded.equipment.clutter,
      get built() {
        return [...built.current.keys()]
      },
      get tuftsBuilt() {
        return [...tuftsBuilt.current.keys()]
      },
    }
  }, [loaded, built, tuftsBuilt])

  return (
    <>
      <primitive object={root} />
      <primitive object={tuftRoot} />
      {fixed.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </>
  )
}
