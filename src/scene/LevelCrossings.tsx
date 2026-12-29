/**
 * The level crossings (#127): at each crossing OSM maps on the line, our own
 * kit (pnpm bake:crossing) laid out by level-crossings.ts: the road level
 * across the tracks, each track's panels, the barriers, the road's warning
 * lights and signs, and the gateman's lodge. The barriers come down while a
 * train approaches and passes (crossingClosed, from the sim's trains) and lift
 * after it has gone; the lights flash while they are down.
 */
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Color, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, type Object3D, Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { network } from '../app-data'
import { dayTimetables } from './day-timetables'
import { trainStates } from '../sim/simulate'
import { loadContextLayer } from './context-layers'
import type { Heightfield } from './heightfield'
import { crossingClosed, crossingInputs, crossingSites, type CrossingKitInfo, type CrossingPiece, type CrossingSite } from './level-crossings'
import type { Pt } from './platform-layout'
import type { Projection } from './projection'
import { rakeLengthM } from './rake-coaches'
import { corridorLocator } from './railway-context'
import { simClock } from './sim-clock'
import type { TrainTrack } from './track-geometry'

/** Churchgate to Virar has no level crossings (`crossingSites`' `fromM`). */
const VIRAR_M = network.stations.find((s) => s.id === 'virar')?.chainageM ?? -Infinity

const base = `${import.meta.env.BASE_URL}models/crossing/`
const STATIC: CrossingPiece['piece'][] = ['lc-road', 'lc-ramp', 'lc-panel', 'lc-post', 'lc-lights', 'lc-sign', 'lc-lodge']
const PIECES = [...STATIC, 'lc-boom'] as const
/** How high a raised boom stands, from level. */
const UP_RAD = (82 * Math.PI) / 180
/** How often the barriers ask the sim where the trains are, seconds. */
const ASK_S = 0.25
const LIT = new Color(1.6, 0.12, 0.06)
const DARK = new Color(0.18, 0.03, 0.02)
const UP = new Vector3(0, 1, 0)
const BOOM_AXIS = new Vector3(0, 0, 1)

interface Part {
  mesh: Mesh
  own: Matrix4
  lamp: boolean
}
interface Kitset {
  kit: CrossingKitInfo
  pieces: Map<string, Part[]>
}

function parts(root: Object3D): Part[] {
  root.updateMatrixWorld(true)
  const inv = new Matrix4().copy(root.matrixWorld).invert()
  const out: Part[] = []
  root.traverse((o) => {
    if (o instanceof Mesh) {
      const lamp = (o.material as { name?: string }).name === 'lc_lamp'
      // The lamps are lit per instance, by colour: a plain material takes it whole.
      if (lamp) o.material = new MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
      out.push({ mesh: o, own: new Matrix4().copy(inv).multiply(o.matrixWorld), lamp })
    }
  })
  return out
}

let kitsetLoad: Promise<Kitset> | null = null
function loadKitset(): Promise<Kitset> {
  kitsetLoad ??= (async () => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const [kit, ...scenes] = await Promise.all([
      fetch(`${base}kit.json`).then((r) => (r.ok ? (r.json() as Promise<CrossingKitInfo>) : Promise.reject(new Error(`HTTP ${r.status}`)))),
      ...PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)),
    ])
    return { kit, pieces: new Map(PIECES.map((p, i) => [p, parts(scenes[i].scene)])) }
  })()
  kitsetLoad.catch(() => (kitsetLoad = null))
  return kitsetLoad
}

interface Built {
  meshes: InstancedMesh[]
  booms: InstancedMesh[]
  lampsOnLights: InstancedMesh[]
  lampsOnBooms: InstancedMesh[]
  /** Per barrier: its site's index, its pivot and turn. */
  barriers: { site: number; pivot: Vector3; yaw: number; sx: number }[]
  /** Per lights instance: its site's index. */
  lightSite: number[]
}

function build(ks: Kitset, sites: CrossingSite[], heightfield: Heightfield): Built {
  const m4 = new Matrix4()
  const pos = new Vector3()
  const q = new Quaternion()
  const sc = new Vector3()
  const meshes: InstancedMesh[] = []
  const lampsOnLights: InstancedMesh[] = []
  const lightSite: number[] = []
  for (const piece of STATIC) {
    const list: { p: CrossingPiece; y: number; site: number }[] = []
    sites.forEach((s, i) => {
      const railY = heightfield.railY(s.x, s.z)
      for (const p of s.pieces) if (p.piece === piece) list.push({ p, y: p.onRails ? railY : Math.min(railY, heightfield.groundY(p.x, p.z)), site: i })
    })
    if (!list.length) continue
    if (piece === 'lc-lights') lightSite.push(...list.map((l) => l.site))
    for (const part of ks.pieces.get(piece) ?? []) {
      const inst = new InstancedMesh(part.mesh.geometry, part.mesh.material, list.length)
      list.forEach(({ p, y }, i) => {
        if (p.piece === 'lc-ramp') {
          // Down from the rail heads to the ground, at the kit's grade; its own y runs away from the crossing (three's -z).
          q.setFromAxisAngle(UP, p.yaw)
          const away = new Vector3(0, 0, -1).applyQuaternion(q)
          let drop = 0
          for (let k = 0; k < 4; k++) {
            const len = Math.max(2, drop * ks.kit.rampGrade)
            drop = Math.max(0.05, y - heightfield.groundY(p.x + away.x * len, p.z + away.z * len))
          }
          m4.compose(pos.set(p.x, y, p.z), q, sc.set(p.sx, drop, Math.max(2, drop * ks.kit.rampGrade)))
        } else m4.compose(pos.set(p.x, y, p.z), q.setFromAxisAngle(UP, p.yaw), sc.set(p.sx, 1, p.sy))
        inst.setMatrixAt(i, m4.multiply(part.own))
        if (part.lamp) inst.setColorAt(i, DARK)
      })
      inst.computeBoundingSphere()
      inst.name = `crossing:${piece}`
      meshes.push(inst)
      if (part.lamp) lampsOnLights.push(inst)
    }
  }
  const barriers = sites.flatMap((s, i) => {
    const y = heightfield.railY(s.x, s.z) + ks.kit.boom.pivot
    return s.barriers.map((b) => ({ site: i, pivot: new Vector3(b.x, y, b.z), yaw: b.yaw, sx: b.sx }))
  })
  const booms: InstancedMesh[] = []
  const lampsOnBooms: InstancedMesh[] = []
  if (barriers.length)
    for (const part of ks.pieces.get('lc-boom') ?? []) {
      const inst = new InstancedMesh(part.mesh.geometry, part.mesh.material, barriers.length)
      inst.name = 'crossing:lc-boom'
      if (part.lamp) {
        barriers.forEach((_, i) => inst.setColorAt(i, DARK))
        lampsOnBooms.push(inst)
      }
      ;(inst.userData as { own: Matrix4 }).own = part.own
      booms.push(inst)
    }
  return { meshes, booms, lampsOnLights, lampsOnBooms, barriers, lightSite }
}

export function LevelCrossings({
  track,
  rails,
  heightfield,
  projection,
}: {
  track: TrainTrack
  rails: [number, number][][]
  heightfield: Heightfield
  projection: Projection
}) {
  const [kitset, setKitset] = useState<Kitset | null>(null)
  const [layers, setLayers] = useState<{ crossings: Awaited<ReturnType<typeof loadContextLayer>>; roads: Awaited<ReturnType<typeof loadContextLayer>> } | null>(null)
  useEffect(() => {
    let cancelled = false
    Promise.all([loadKitset(), loadContextLayer('crossings'), loadContextLayer('roads')])
      .then(([ks, crossings, roads]) => {
        if (cancelled) return
        setKitset(ks)
        setLayers({ crossings, roads })
      })
      .catch((e) => console.warn('level crossings failed to load, the roads run across the track bare:', e))
    return () => {
      cancelled = true
    }
  }, [])

  const sites = useMemo(() => {
    if (!kitset || !layers) return []
    const { points, roads } = crossingInputs(layers.crossings, layers.roads, projection)
    return crossingSites(points, rails as Pt[][], roads, kitset.kit, corridorLocator(track), VIRAR_M)
  }, [kitset, layers, rails, projection, track])

  const built = useMemo(() => (kitset && sites.length ? build(kitset, sites, heightfield) : null), [kitset, sites, heightfield])
  useEffect(() => () => built?.meshes.concat(built.booms).forEach((m) => m.dispose()), [built])

  // Each barrier's angle, raised to start; each site's state.
  const state = useRef({ angles: [] as number[], closed: [] as boolean[], asked: -Infinity, flash: 0 })
  useEffect(() => {
    state.current.angles = built ? built.barriers.map(() => UP_RAD) : []
    state.current.closed = sites.map(() => false)
    state.current.asked = -Infinity
  }, [built, sites])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { levelCrossings?: unknown }
    w.levelCrossings = {
      /** Each crossing: where it is, to aim a camera at, and whether its barriers are down. */
      get sites() {
        return sites.map((s, i) => ({ id: s.id, x: s.x, z: s.z, chainageM: s.chainageM, closed: state.current.closed[i] ?? false }))
      },
    }
  }, [sites])

  const m4 = useMemo(() => new Matrix4(), [])
  const q = useMemo(() => new Quaternion(), [])
  const tilt = useMemo(() => new Quaternion(), [])
  const sc = useMemo(() => new Vector3(), [])
  useFrame((_, dt) => {
    if (!built || !kitset) return
    const s = state.current
    const now = performance.now() / 1000
    if (now - s.asked > ASK_S) {
      s.asked = now
      const trains = trainStates(dayTimetables(), simClock.t)
      s.closed = sites.map((site) => crossingClosed(site.chainageM, trains, rakeLengthM, kitset.kit.place))
    }
    // The booms swing at their own pace, whatever the sim's speed, and stand still while it is paused.
    const step = simClock.speed > 0 ? (Math.min(dt, 0.1) * (Math.PI / 2)) / kitset.kit.place.SWING_S : 0
    built.barriers.forEach((b, i) => {
      const want = s.closed[b.site] ? 0 : UP_RAD
      const a = s.angles[i]
      s.angles[i] = a < want ? Math.min(want, a + step) : Math.max(want, a - step)
    })
    for (const inst of built.booms) {
      const own = (inst.userData as { own: Matrix4 }).own
      built.barriers.forEach((b, i) => {
        q.setFromAxisAngle(UP, b.yaw).multiply(tilt.setFromAxisAngle(BOOM_AXIS, s.angles[i]))
        m4.compose(b.pivot, q, sc.set(b.sx, 1, 1))
        inst.setMatrixAt(i, m4.multiply(own))
      })
      inst.instanceMatrix.needsUpdate = true
      inst.computeBoundingSphere()
    }
    // The lamps flash, once a second, while their crossing is closing or closed.
    s.flash += simClock.speed > 0 ? Math.min(dt, 0.1) : 0
    const on = s.flash % 1 < 0.5
    for (const inst of built.lampsOnLights) {
      built.lightSite.forEach((site, i) => inst.setColorAt(i, s.closed[site] && on ? LIT : DARK))
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true
    }
    for (const inst of built.lampsOnBooms) {
      built.barriers.forEach((b, i) => inst.setColorAt(i, s.closed[b.site] ? LIT : DARK))
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true
    }
  })

  if (!built) return null
  return (
    <>
      {built.meshes.concat(built.booms).map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </>
  )
}
