/**
 * Real track near the camera (#70): the baked rails (`pnpm bake:rails`), every
 * one built from OSM's centrelines and joined at every turnout, diamond and
 * scissors as the real ones are, swept from the track kit's rail profile on the
 * kit's sleepers (`pnpm bake:track`). Within NEAR_M of the camera; beyond it the
 * textured ribbon (RailwayContext.tsx) stands in, the two parted at one edge
 * (near-track-disc.ts).
 *
 * Nothing is fetched until the camera first comes down to the track. Then the
 * 2 km blocks around it are fetched, and the track is built and cached a
 * CELL_M square at a time, at most a couple of cells a frame, so moving the
 * camera never stalls a frame; cells left far behind are let go.
 */
import { loading } from '../loading/progress'
import { sceneFlyover } from './scene-flyover'
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Material,
  type Object3D,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { P } from '../data/rail-build'
import { decodeBlock, type Block, type RailsIndex } from '../data/rails-blocks'
import { BALLAST_COLOR } from './StationDressing'
import type { Heightfield } from './heightfield'
import { buildCell, cellKey, CELL_M, type Kit, type Strip } from './near-track'
import { bridgeZones, onBridge } from './bridge-zones'
import { holedForNearTrack, nearTrackDisc } from './near-track-disc'
import { withTubeLight } from './tube-light'
import { weatherSurface } from './surface-weather'
import { vertexNormals } from './vertex-normals'

/** How far from the camera real track is drawn. */
const NEAR_M = 300
/** Above this height over the ground the camera is too far for real track to matter. */
const MAX_HEIGHT_M = 220
/** Sleepers in cells this close get their pads and clips drawn too. */
const CLIPS_M = 120
/** Cells built per frame at most. */
const CELLS_PER_FRAME = 2
/** Cells this far beyond the disc are let go. */
const KEEP_M = NEAR_M + 3 * CELL_M
/** A buffer stop's length, the kit's (its beam is at the far end). */
const BUFFER_LEN_M = 6

const base = import.meta.env.BASE_URL

interface Part {
  mesh: Mesh
  /** The part's transform within its model (meshopt quantization puts a scale and offset there). */
  own: Matrix4
}

interface Kitset {
  kit: Kit
  index: RailsIndex
  sleeper: (Part & { isBody: boolean })[]
  buffer: Part[]
}

interface Cell {
  key: string
  centre: P
  clips: Object3D[]
  dispose: () => void
}

type CellTrackRaw = { rails: P[][]; routes: Block['routes'] }

function parts(root: Object3D): Part[] {
  root.updateMatrixWorld(true)
  const inv = new Matrix4().copy(root.matrixWorld).invert()
  const out: Part[] = []
  root.traverse((o) => {
    if (o instanceof Mesh) out.push({ mesh: o, own: new Matrix4().copy(inv).multiply(o.matrixWorld) })
  })
  return out
}

async function loadKitset(): Promise<Kitset> {
  const [kit, index] = await Promise.all([
    fetch(`${base}models/track/kit.json`).then((r) => r.json() as Promise<Kit>),
    fetch(`${base}context/rails/index.json`).then((r) => r.json() as Promise<RailsIndex>),
  ])
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const [sleeper, buffer] = await Promise.all([
    loader.loadAsync(`${base}models/track/sleeper.glb`),
    loader.loadAsync(`${base}models/track/buffer-stop.glb`),
  ])
  // The kit's own materials, drawn only inside the disc; its metal dulled, as
  // there is no environment map for it to shine with.
  const fix = (ps: Part[]) => {
    for (const p of ps) {
      const m = (p.mesh.material as MeshStandardMaterial).clone()
      m.metalness = Math.min(m.metalness, 0.3)
      // Lit by the platforms' tubes after dark where it runs beside them (tube-light.ts).
      p.mesh.material = withTubeLight(holedForNearTrack(m, 'inside'))
    }
    return ps
  }
  return {
    kit,
    index,
    sleeper: fix(parts(sleeper.scene)).map((p) => ({ ...p, isBody: (p.mesh.material as Material).name === 'sleeper' })),
    buffer: fix(parts(buffer.scene)),
  }
}

function geometry(strip: Strip): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(strip.positions), 3))
  g.setIndex(strip.indices)
  vertexNormals(g)
  g.computeBoundingSphere()
  return g
}

const UP = new Vector3(0, 1, 0)

export function TrackKit({ heightfield }: { heightfield: Heightfield }) {
  const camera = useThree((s) => s.camera)
  const root = useMemo(() => {
    const g = new Group()
    // Rails and sleepers take the sun's shadows but cast none worth their cost (Sun.tsx).
    g.userData.noCast = true
    return g
  }, [])
  const materials = useMemo(
    () => ({
      // All lit by the platforms' tubes after dark where the track runs beside them (tube-light.ts).
      rail: withTubeLight(holedForNearTrack(new MeshStandardMaterial({ color: '#6b5546', roughness: 0.8, metalness: 0.2, side: DoubleSide }), 'inside')),
      head: withTubeLight(holedForNearTrack(new MeshStandardMaterial({ color: '#b9b6b0', roughness: 0.3, metalness: 0.3, side: DoubleSide }), 'inside')),
      ballast: withTubeLight(holedForNearTrack(weatherSurface(new MeshStandardMaterial({ color: BALLAST_COLOR, roughness: 1, side: DoubleSide }), 'ballast'), 'inside')),
      machine: withTubeLight(holedForNearTrack(new MeshStandardMaterial({ color: '#5b6b5e', roughness: 0.6 }), 'inside')),
    }),
    [],
  )
  const state = useRef({
    loading: false,
    kitset: null as Kitset | null,
    blocks: new Map<string, Map<string, CellTrackRaw> | 'loading'>(),
    cells: new Map<string, Cell>(),
    furniture: null as { centre: P; dispose: () => void } | null,
    /** bridgeZones.version the cells were built with. */
    bridges: bridgeZones.version,
  })

  useEffect(
    () => () => {
      const s = state.current
      for (const c of s.cells.values()) c.dispose()
      s.cells.clear()
      s.furniture?.dispose()
      Object.values(materials).forEach((m) => m.dispose())
      nearTrackDisc.uNearRadius.value = 0
    },
    [materials],
  )

  /** A block's track, filed by the cell each piece starts in. */
  const fetchBlock = (key: string) => {
    const s = state.current
    s.blocks.set(key, 'loading')
    fetch(`${base}context/rails/${key}.json`)
      .then((r) => r.text())
      .then((text) => {
        const block = decodeBlock(text)
        const byCell = new Map<string, CellTrackRaw>()
        const cell = (p: P) => {
          const k = cellKey(p)
          let c = byCell.get(k)
          if (!c) byCell.set(k, (c = { rails: [], routes: [] }))
          return c
        }
        for (const r of block.rails) cell(r[0]).rails.push(r)
        for (const r of block.routes) cell(r.points[0]).routes.push(r)
        s.blocks.set(key, byCell)
      })
      .catch((err) => console.error(`rails block ${key} failed to load:`, err))
  }

  const blockOf = (cx: number, cz: number, bm: number) => `${Math.floor((cx * CELL_M) / bm)},${Math.floor((cz * CELL_M) / bm)}`

  const buildCellMeshes = (key: string, ks: Kitset): Cell => {
    const s = state.current
    const [cx, cz] = key.split(',').map(Number)
    const block = s.blocks.get(blockOf(cx, cz, ks.index.blockM))
    const raw = block && block !== 'loading' ? block.get(key) : undefined
    const track = buildCell(raw?.rails ?? [], raw?.routes ?? [], ks.index, ks.kit, heightfield.railY, onBridge, sceneFlyover().run)
    const group = new Group()
    const owned: { dispose(): void }[] = []
    for (const [strip, m] of [
      [track.rails, materials.rail],
      [track.heads, materials.head],
      [track.ballast, materials.ballast],
    ] as const) {
      if (!strip.indices.length) continue
      const g = geometry(strip)
      owned.push(g)
      const mesh = new Mesh(g, m)
      mesh.receiveShadow = true
      group.add(mesh)
    }
    const n = track.sleepers.length / 6
    const clips: Object3D[] = []
    if (n) {
      const m4 = new Matrix4()
      const q = new Quaternion()
      const pos = new Vector3()
      const one = new Vector3(1, 1, 1)
      const shift = new Matrix4()
      const stretchM = new Matrix4()
      for (const part of ks.sleeper) {
        const inst = new InstancedMesh(part.mesh.geometry, part.mesh.material as Material, n)
        for (let k = 0; k < n; k++) {
          const i = k * 6
          const sl = track.sleepers
          m4.compose(pos.set(sl[i], sl[i + 1], sl[i + 2]), q.setFromAxisAngle(UP, sl[i + 3]), one)
          // A long sleeper: the concrete stretched across and its middle moved; the
          // pads and clips stay under the rails of its own road.
          if (part.isBody && sl[i + 4] !== 1) m4.multiply(shift.makeTranslation(sl[i + 5], 0, 0)).multiply(stretchM.makeScale(sl[i + 4], 1, 1))
          inst.setMatrixAt(k, m4.multiply(part.own))
        }
        inst.computeBoundingSphere()
        inst.receiveShadow = true
        owned.push({ dispose: () => inst.dispose() })
        group.add(inst)
        if (!part.isBody) clips.push(inst)
      }
    }
    root.add(group)
    return {
      key,
      centre: [(cx + 0.5) * CELL_M, (cz + 0.5) * CELL_M],
      clips,
      dispose: () => {
        root.remove(group)
        owned.forEach((o) => o.dispose())
      },
    }
  }

  /** Buffer stops and point machines around a centre: a handful, rebuilt as the camera moves on. */
  const buildFurniture = (centre: P, ks: Kitset) => {
    const group = new Group()
    const owned: { dispose(): void }[] = []
    const r = NEAR_M + CELL_M
    const near = <T extends { x: number; z: number }>(list: T[]) => list.filter((t) => Math.hypot(t.x - centre[0], t.z - centre[1]) < r)
    const top = ks.kit.rail.top_z
    const m4 = new Matrix4()
    const q = new Quaternion()
    const one = new Vector3(1, 1, 1)
    const pos = new Vector3()
    const buffers = near(ks.index.buffers)
    if (buffers.length)
      for (const part of ks.buffer) {
        const inst = new InstancedMesh(part.mesh.geometry, part.mesh.material as Material, buffers.length)
        buffers.forEach((b, k) => {
          // The kit's stop runs along its own -z from its origin, the beam at the far end: on the track's end.
          const x = b.x - b.heading[0] * BUFFER_LEN_M
          const z = b.z - b.heading[1] * BUFFER_LEN_M
          m4.compose(pos.set(x, heightfield.railY(x, z) - top, z), q.setFromAxisAngle(UP, Math.atan2(-b.heading[0], -b.heading[1])), one)
          inst.setMatrixAt(k, m4.multiply(part.own))
        })
        inst.computeBoundingSphere()
        owned.push({ dispose: () => inst.dispose() })
        group.add(inst)
      }
    const turnouts = near(ks.index.turnouts)
    if (turnouts.length) {
      const box = new BoxGeometry(0.42, 0.36, 1.3)
      box.translate(0, 0.18, 0)
      const inst = new InstancedMesh(box, materials.machine, turnouts.length)
      turnouts.forEach((t, k) => {
        // Beside the toe, on the side away from the turn.
        const [hx, hz] = t.heading
        const out = -t.side * (ks.kit.gauge / 2 + 1.0)
        // Right of the heading is (-hz, hx).
        const x = t.x + hx * 1.0 - hz * out
        const z = t.z + hz * 1.0 + hx * out
        m4.compose(pos.set(x, heightfield.railY(x, z) - top, z), q.setFromAxisAngle(UP, Math.atan2(-hx, -hz)), one)
        inst.setMatrixAt(k, m4)
      })
      inst.computeBoundingSphere()
      owned.push(box, { dispose: () => inst.dispose() })
      group.add(inst)
    }
    root.add(group)
    return {
      centre,
      dispose: () => {
        root.remove(group)
        owned.forEach((o) => o.dispose())
      },
    }
  }

  useFrame(() => {
    const s = state.current
    const { x, y, z } = camera.position
    const low = y - heightfield.railY(x, z) <= MAX_HEIGHT_M
    nearTrackDisc.uNearCentre.value.set(x, z)
    nearTrackDisc.uNearRadius.value = low && s.kitset ? NEAR_M : 0
    root.visible = low
    if (!low) {
      loading.owe('track', 0)
      return
    }
    if (!s.kitset) {
      loading.owe('track', 1)
      if (!s.loading) {
        s.loading = true
        loadKitset()
          .then((k) => (s.kitset = k))
          .catch((err) => console.error('track kit failed to load, the ribbon stands alone:', err))
      }
      return
    }
    const ks = s.kitset
    // The bridges placed since these cells were built: build them again without ballast there.
    if (s.bridges !== bridgeZones.version) {
      s.bridges = bridgeZones.version
      for (const c of s.cells.values()) c.dispose()
      s.cells.clear()
    }
    const bm = ks.index.blockM
    // The blocks under the disc and a margin (a chunk may start up to 200 m back), fetched once.
    const reach = NEAR_M + CELL_M + 200
    for (let bx = Math.floor((x - reach) / bm); bx <= Math.floor((x + reach) / bm); bx++)
      for (let bz = Math.floor((z - reach) / bm); bz <= Math.floor((z + reach) / bm); bz++) {
        const k = `${bx},${bz}`
        if (!s.blocks.has(k) && ks.index.blocks.includes(k)) fetchBlock(k)
      }
    // The cells under the disc, nearest first, a few a frame; each waits for its block.
    const want: { key: string; d: number }[] = []
    const cr = NEAR_M + CELL_M
    for (let cx = Math.floor((x - cr) / CELL_M); cx <= Math.floor((x + cr) / CELL_M); cx++)
      for (let cz = Math.floor((z - cr) / CELL_M); cz <= Math.floor((z + cr) / CELL_M); cz++) {
        const key = `${cx},${cz}`
        if (s.cells.has(key)) continue
        const d = Math.hypot((cx + 0.5) * CELL_M - x, (cz + 0.5) * CELL_M - z)
        if (d > cr) continue
        const bk = blockOf(cx, cz, bm)
        const block = s.blocks.get(bk)
        if (ks.index.blocks.includes(bk) && (!block || block === 'loading')) continue
        want.push({ key, d })
      }
    want.sort((a, b) => a.d - b.d)
    // For the loading overlay (#225): every cell under the disc not yet laid, its block in or not.
    let owed = 0
    for (let cx = Math.floor((x - NEAR_M) / CELL_M); cx <= Math.floor((x + NEAR_M) / CELL_M); cx++)
      for (let cz = Math.floor((z - NEAR_M) / CELL_M); cz <= Math.floor((z + NEAR_M) / CELL_M); cz++)
        if (!s.cells.has(`${cx},${cz}`) && Math.hypot((cx + 0.5) * CELL_M - x, (cz + 0.5) * CELL_M - z) <= NEAR_M) owed++
    loading.owe('track', owed)
    for (const { key } of want.slice(0, CELLS_PER_FRAME)) s.cells.set(key, buildCellMeshes(key, ks))
    for (const c of s.cells.values()) {
      const d = Math.hypot(c.centre[0] - x, c.centre[1] - z)
      if (d > KEEP_M) {
        c.dispose()
        s.cells.delete(c.key)
        continue
      }
      const clipsOn = d < CLIPS_M + CELL_M * 0.71
      for (const o of c.clips) o.visible = clipsOn
    }
    if (!s.furniture || Math.hypot(s.furniture.centre[0] - x, s.furniture.centre[1] - z) > CELL_M / 2) {
      s.furniture?.dispose()
      s.furniture = buildFurniture([x, z], ks)
    }
  })

  // DEV: what is laid, for checking by numbers.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { trackKit: unknown }).trackKit = {
      railY: heightfield.railY,
      get cells() {
        return state.current.cells.size
      },
      get turnouts() {
        return state.current.kitset?.index.turnouts ?? []
      },
      get buffers() {
        return state.current.kitset?.index.buffers ?? []
      },
    }
  }, [heightfield])

  return <primitive object={root} />
}
