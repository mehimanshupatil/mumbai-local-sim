/**
 * The birds (#197): crows and pigeons on the overhead wires near the camera,
 * taking off as the trains pass (from where Fleet drew them, `drawnRakes`, so
 * Fleet stays mounted before this), and black kites circling over the city.
 * Our own birds (`pnpm bake:fauna`), one instanced mesh per kind, their wings
 * flapped and folded in the vertex shader by each instance's `aBird`. Flight
 * and placement in bird-layout.ts. Mounted after Overhead, whose wires it
 * waits for (`overheadWires`).
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import {
  flockBird,
  KITE_TILE_M,
  kite,
  PERCHED,
  STARTLE_M,
  stepFlock,
  thermals,
  trainNear,
  wireFlocks,
  type BirdKind,
  type BirdPose,
  type Flock,
  type FlockState,
  type Thermal,
} from './bird-layout'
import { drawnRakes } from './drawn-rakes'
import type { Heightfield } from './heightfield'
import { meshGeometry } from './gltf-geometry'
import { overheadWires } from './overhead-wires'
import { corridorLocator } from './railway-context'
import type { TrainTrack } from './track-geometry'

const base = `${import.meta.env.BASE_URL}models/fauna/`
const KINDS: BirdKind[] = ['crow', 'pigeon', 'kite']
/** Flocks on the wires are drawn within PERCH_M of the camera, filed in cells this wide. */
const PERCH_M = 320
const CELL_M = 250
/** Kites within KITE_M. */
const KITE_M = 900
/** How many of each kind can be drawn at once. */
const MOST: Record<BirdKind, number> = { crow: 1500, pigeon: 1500, kite: 300 }
/** Wing beats a second, by kind. */
const BEATS: Record<BirdKind, number> = { crow: 3.6, pigeon: 5.5, kite: 2.2 }

interface Kit {
  birds: Record<BirdKind, { shoulder: number }>
}

function birdMaterial(shoulder: number): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uShoulder = { value: shoulder }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aBird;\nuniform float uShoulder;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        // uv.x: how far out along a wing (0 on the body). aBird: beat phase, how hard, how folded.
        if (uv.x > 0.0) {
          float side = sign(transformed.z);
          float out_ = abs(transformed.z) - uShoulder;
          float ang = sin(aBird.x) * aBird.y * (0.6 + 0.4 * uv.x);
          // Folded along the body, swept back.
          float reach = out_ * mix(1.0, 0.16, aBird.z);
          transformed.x -= out_ * 0.4 * aBird.z;
          transformed.y += reach * sin(ang);
          transformed.z = side * (uShoulder + reach * cos(ang));
        }`,
      )
  }
  m.customProgramCacheKey = () => `bird-${shoulder}`
  return m
}

const NEAR_PERCHED: FlockState = { ...PERCHED, near: true }
const m4 = new Matrix4()
const pos = new Vector3()
const q = new Quaternion()
const eul = new Euler(0, 0, 0, 'YXZ')
const ONE = new Vector3(1, 1, 1)

class Flight {
  meshes = new Map<BirdKind, { mesh: InstancedMesh; bird: InstancedBufferAttribute; n: number }>()
  constructor(geometries: Map<BirdKind, BufferGeometry>, kit: Kit, group: Group) {
    for (const k of KINDS) {
      const g = geometries.get(k)!.clone()
      const bird = new InstancedBufferAttribute(new Float32Array(MOST[k] * 3), 3).setUsage(DynamicDrawUsage)
      g.setAttribute('aBird', bird)
      const mesh = new InstancedMesh(g, birdMaterial(kit.birds[k].shoulder), MOST[k])
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.count = 0
      mesh.name = `birds:${k}`
      group.add(mesh)
      this.meshes.set(k, { mesh, bird, n: 0 })
    }
  }
  begin() {
    for (const m of this.meshes.values()) m.n = 0
  }
  add(k: BirdKind, p: BirdPose, t: number, seed: number) {
    const m = this.meshes.get(k)!
    if (m.n >= MOST[k]) return
    eul.set(p.bank, p.heading, 0)
    m4.compose(pos.set(p.x, p.y, p.z), q.setFromEuler(eul), ONE)
    m.mesh.setMatrixAt(m.n, m4)
    m.bird.setXYZ(m.n, t * BEATS[k] * 2 * Math.PI + seed * 40, p.flap * 0.9, p.fold)
    m.n++
  }
  end() {
    for (const m of this.meshes.values()) {
      m.mesh.count = m.n
      m.mesh.instanceMatrix.needsUpdate = true
      m.bird.needsUpdate = true
    }
  }
  dispose() {
    for (const m of this.meshes.values()) {
      m.mesh.geometry.dispose()
      ;(m.mesh.material as MeshLambertMaterial).dispose()
    }
  }
}

/**
 * Birds keep the sun's hours. Kites soar on thermals, which the sun raises
 * only once it is well up; crows and pigeons leave the wires for their roosts
 * at dusk and are back at dawn. Sun elevations in degrees.
 */
const KITES_FROM_DEG = 8
const PERCHED_FROM_DEG = -4

export function Birds({
  track,
  heightfield,
  sunElevationDeg,
}: {
  track: TrainTrack
  heightfield: Heightfield
  sunElevationDeg: number
}) {
  const sunRef = useRef(sunElevationDeg)
  sunRef.current = sunElevationDeg
  const camera = useThree((s) => s.camera)
  const group = useMemo(() => new Group(), [])
  const state = useMemo(
    () => ({
      flight: null as Flight | null,
      /** Wire samples filed by cell, as [run, sample], until a cell's flocks are made. */
      cells: null as Map<string, Set<number>> | null,
      flocks: new Map<string, Flock[]>(),
      states: new Map<Flock, FlockState>(),
      thermals: new Map<string, Thermal[]>(),
      now: 0,
    }),
    [],
  )

  useEffect(() => {
    let cancelled = false
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    Promise.all([fetch(`${base}kit.json`).then((r) => r.json() as Promise<Kit>), ...KINDS.map((k) => loader.loadAsync(`${base}${k}.glb`))])
      .then(([kit, ...gltfs]) => {
        if (cancelled) return
        const geometries = new Map<BirdKind, BufferGeometry>()
        KINDS.forEach((k, i) => geometries.set(k, meshGeometry(gltfs[i].scene)))
        state.flight = new Flight(geometries, kit as Kit, group)
      })
      .catch((e) => console.warn('birds failed to load:', e))
    return () => {
      cancelled = true
      state.flight?.dispose()
      group.clear()
    }
  }, [state, group])

  const locate = useMemo(() => corridorLocator(track), [track])

  useFrame((_, delta) => {
    const f = state.flight
    if (!f) return
    // The runs are filed once Overhead has them; a flock's birds are made when its cell first comes near.
    if (!state.cells && overheadWires.runs) {
      const cells = new Map<string, Set<number>>()
      overheadWires.runs.forEach((run, r) => {
        for (const s of run) {
          const k = `${Math.floor(s.cat[0] / CELL_M)},${Math.floor(s.cat[1] / CELL_M)}`
          let set = cells.get(k)
          if (!set) cells.set(k, (set = new Set()))
          set.add(r)
        }
      })
      state.cells = cells
    }
    state.now += Math.min(delta, 0.1)
    const t = state.now
    const cx = camera.position.x
    const cz = camera.position.z
    f.begin()
    if (sunRef.current >= PERCHED_FROM_DEG && state.cells && overheadWires.runs && overheadWires.catenaryY) {
      const runs = overheadWires.runs
      const y = overheadWires.catenaryY
      const reach = Math.ceil(PERCH_M / CELL_M)
      const ix = Math.floor(cx / CELL_M)
      const iz = Math.floor(cz / CELL_M)
      for (let gx = ix - reach; gx <= ix + reach; gx++) {
        for (let gz = iz - reach; gz <= iz + reach; gz++) {
          const k = `${gx},${gz}`
          let flocks = state.flocks.get(k)
          if (!flocks) {
            // Each run's flocks, kept in the cell their first bird sits in.
            flocks = []
            for (const r of state.cells.get(k) ?? []) {
              for (const fl of wireFlocks(runs[r], r, y, (x, z) => locate(x, z)?.chainageM ?? null)) {
                const b = fl.birds[0]
                if (Math.floor(b.x / CELL_M) === gx && Math.floor(b.z / CELL_M) === gz) flocks.push(fl)
              }
            }
            state.flocks.set(k, flocks)
          }
          for (const fl of flocks) {
            const b = fl.birds[0]
            if (Math.hypot(b.x - cx, b.z - cz) > PERCH_M) continue
            const near = trainNear(fl.chainageM, drawnRakes, STARTLE_M[fl.kind])
            // A flock first seen with a train already by it sat through its coming.
            const known = state.states.get(fl)
            const s0 = known ?? (near ? NEAR_PERCHED : PERCHED)
            const s = stepFlock(fl, s0, t, near)
            // Kept once seen, so a flock that sat through one train is put up by the next.
            if (s !== s0 || !known) state.states.set(fl, s)
            for (let i = 0; i < fl.birds.length; i++) f.add(fl.kind, flockBird(fl, s, i, t), t, fl.birds[i].seed)
          }
        }
      }
    }
    // Kites over the tiles near the camera, by day.
    const kr = sunRef.current >= KITES_FROM_DEG ? Math.ceil(KITE_M / KITE_TILE_M) : -1
    const tx = Math.floor(cx / KITE_TILE_M)
    const tz = Math.floor(cz / KITE_TILE_M)
    for (let gx = tx - kr; gx <= tx + kr; gx++) {
      for (let gz = tz - kr; gz <= tz + kr; gz++) {
        const k = `${gx},${gz}`
        let ths = state.thermals.get(k)
        if (!ths) state.thermals.set(k, (ths = thermals(gx, gz)))
        for (const th of ths) {
          if (Math.hypot(th.x - cx, th.z - cz) > KITE_M) continue
          const ground = heightfield.groundY(th.x, th.z)
          for (let i = 0; i < th.kites; i++) f.add('kite', kite(th, i, t, ground), t, th.seed + i * 0.13)
        }
      }
    }
    f.end()
  })

  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { birds?: unknown }).birds = {
      /** Birds drawn now, by kind. */
      get drawn() {
        return Object.fromEntries([...(state.flight?.meshes ?? [])].map(([k, m]) => [k, m.n]))
      },
      /** Flocks up in the air now. */
      get flying() {
        return [...state.states.values()].filter((s) => s.up !== null).length
      },
      /** The trains as Fleet drew them, which the flocks watch. */
      get rakes() {
        return drawnRakes
      },
      /** Flocks with a train by them now. */
      get near() {
        return [...state.states.values()].filter((s) => s.near).length
      },
      /** Flocks near the camera, with where the first bird sits, to aim a camera at. */
      get flocks() {
        return [...state.flocks.values()].flat().map((f) => ({ kind: f.kind, n: f.birds.length, x: f.birds[0].x, y: f.birds[0].y, z: f.birds[0].z, chainageM: f.chainageM, up: state.states.get(f)?.up ?? null, centre: f.centre, rise: f.rise }))
      },
      /** Thermals near the camera, with how many kites circle in each, to aim a camera at. */
      get thermals() {
        return [...state.thermals.values()].flat()
      },
      get on() {
        return group.visible
      },
      set on(v: boolean) {
        group.visible = v
      },
    }
  }, [state, group])

  return <primitive object={group} />
}
