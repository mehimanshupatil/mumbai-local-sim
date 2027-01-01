/**
 * The colour-light signals (#120), from our own kit (pnpm bake:signals), where
 * signal-layout.ts places them, each showing the aspect signal-aspects.ts
 * gives it from where Fleet drew the trains (drawn-rakes.ts). One instanced
 * mesh per piece and material, filled with the signals within DRAW_M of the
 * camera and refilled as it moves; the lamps are unlit materials coloured per
 * instance, lit or dark by the aspect, so they read by day and glow by night.
 * The plates' numbers are drawn here, a tile per signal, made up from its index.
 */
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  MathUtils,
  PerspectiveCamera,
  Points,
  CanvasTexture,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { network, trackLayout } from '../app-data'
import { drawnRakes } from './drawn-rakes'
import type { Heightfield } from './heightfield'
import { BED_DEPTH_M } from './lineside-place'
import { atlasMaterial } from './PlatformKit'
import { glowMaterial } from './StreetLightMeshes'
import { DOUBLE_YELLOW, GREEN, RED, signalAspects, signalChains, YELLOW } from './signal-aspects'
import { type GantryPlace, type SignalPlace, signalLayout } from './signal-layout'
import type { StopMark } from './stop-marks'
import type { TrainTrack } from './track-geometry'

const base = `${import.meta.env.BASE_URL}models/signals/`
const PIECES = ['post-signal', 'gantry-head', 'gantry-bay', 'gantry-leg', 'gantry-hanger', 'route-indicator', 'calling-on'] as const
type Piece = (typeof PIECES)[number]
/** Signals and gantries within this of the camera are drawn; refilled once it has moved REFILL_M. */
const DRAW_M = 2500
const REFILL_M = 250
/** How often the aspects are worked out again, seconds. */
const ASPECT_EVERY_S = 0.25
/** The plates' atlas: tiles of this many pixels, so many to a row. */
const TILE = [128, 64] as const
const COLS = 16

interface SignalKit {
  place: { STARTER: number; HOME: number; BLOCK: number; GAP: number; CLEAR: number; RAIL_CLEAR: number }
  pieces: { 'post-signal': { headX: number; top: number; headZ: number }; 'gantry-head': { drop: number }; 'gantry-bay': { length: number; depth: number }; 'calling-on': { below: number } }
}
interface Part {
  geometry: Mesh['geometry']
  material: MeshStandardMaterial
  own: Matrix4
}

/** The lamps, lit by aspect: what each shows lit, and dark. */
const LIT: Record<string, [Color, Color, (aspect: number) => boolean]> = {
  lamp_red: [new Color(1, 0.08, 0.04), new Color(0.07, 0.015, 0.01), (a) => a === RED],
  lamp_yellow: [new Color(1, 0.62, 0.05), new Color(0.07, 0.05, 0.01), (a) => a === YELLOW || a === DOUBLE_YELLOW],
  lamp_yellow2: [new Color(1, 0.62, 0.05), new Color(0.07, 0.05, 0.01), (a) => a === DOUBLE_YELLOW],
  lamp_green: [new Color(0.1, 1, 0.45), new Color(0.01, 0.06, 0.03), (a) => a === GREEN],
  lamp_white: [new Color(1, 1, 0.9), new Color(0.06, 0.06, 0.06), (a) => a !== RED],
  lamp_calling: [new Color(1, 1, 0.9), new Color(0.06, 0.06, 0.06), () => false],
}

/**
 * At night each lit lamp also shows as a glow of its colour, a halo `GLOW_M` across that is
 * never under `GLOW_MIN_PX` however far (the street lamps' points), seen only from in front
 * of its head, so a line's signals read from afar as the cab ride shows them.
 */
const GLOW_M = 1.6
const GLOW_MIN_PX = 6
/** How far in front of its lens a glow is drawn, metres. */
const GLOW_OUT_M = 0.35
const GLOW_COLOURS = { red: new Color(1, 0.12, 0.06), yellow: new Color(1, 0.62, 0.1), green: new Color(0.15, 1, 0.5), white: new Color(1, 1, 0.9) }
type GlowColour = keyof typeof GLOW_COLOURS
const GLOW_OF: Record<string, GlowColour> = { lamp_red: 'red', lamp_yellow: 'yellow', lamp_yellow2: 'yellow', lamp_green: 'green', lamp_white: 'white', lamp_calling: 'white' }

interface GlowSet {
  points: Points
  position: BufferAttribute
  size: BufferAttribute
  uniforms: Record<string, { value: number }>
}

function glowSet(colour: Color, most: number): GlowSet {
  const material = glowMaterial(colour, GLOW_MIN_PX, 0.6)
  const g = new BufferGeometry()
  const position = new BufferAttribute(new Float32Array(Math.max(1, most) * 3), 3).setUsage(DynamicDrawUsage)
  const size = new BufferAttribute(new Float32Array(Math.max(1, most)), 1).setUsage(DynamicDrawUsage)
  g.setAttribute('position', position)
  g.setAttribute('size', size)
  g.setDrawRange(0, 0)
  const points = new Points(g, material)
  points.frustumCulled = false
  points.renderOrder = 2
  return { points, position, size, uniforms: material.uniforms as unknown as Record<string, { value: number }> }
}

function parts(root: Object3D): Part[] {
  root.updateMatrixWorld(true)
  const inv = new Matrix4().copy(root.matrixWorld).invert()
  const out: Part[] = []
  root.traverse((o) => {
    if (o instanceof Mesh) out.push({ geometry: o.geometry, material: o.material as MeshStandardMaterial, own: new Matrix4().copy(inv).multiply(o.matrixWorld) })
  })
  return out
}

let kitLoad: Promise<{ kit: SignalKit; pieces: Map<Piece, Part[]> }> | null = null
function loadKit() {
  kitLoad ??= (async () => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const [kit, ...scenes] = await Promise.all([
      fetch(`${base}kit.json`).then((r) => r.json() as Promise<SignalKit>),
      ...PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)),
    ])
    return { kit, pieces: new Map(PIECES.map((p, i) => [p, parts(scenes[i].scene)])) }
  })()
  return kitLoad
}

/** The plates: a made-up number per signal, the letter its kind's. */
function plates(signals: SignalPlace[]): CanvasTexture {
  const rows = Math.ceil(signals.length / COLS)
  const canvas = document.createElement('canvas')
  canvas.width = TILE[0] * COLS
  canvas.height = TILE[1] * rows
  const g = canvas.getContext('2d')!
  g.fillStyle = '#f4f2ea'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.fillStyle = '#111'
  g.font = `bold ${TILE[1] * 0.62}px system-ui, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const s of signals) {
    const letter = s.kind === 'starter' ? 'S' : s.kind === 'home' ? 'H' : 'A'
    g.fillText(`${letter} ${100 + s.id}`, (s.id % COLS) * TILE[0] + TILE[0] / 2, Math.floor(s.id / COLS) * TILE[1] + TILE[1] / 2)
  }
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  tex.flipY = false
  tex.anisotropy = 8
  return tex
}

interface Placed {
  piece: Piece
  matrix: Matrix4
  /** The signal it belongs to (its lamps and plate), or -1. */
  signal: number
  x: number
  z: number
}

/** Every instance of every piece, in the scene, for the whole Route. */
function placeAll(kit: SignalKit, signals: SignalPlace[], gantries: GantryPlace[], hf: Heightfield): Placed[] {
  const out: Placed[] = []
  const up = new Vector3(0, 1, 0)
  const q = new Quaternion()
  const one = new Vector3(1, 1, 1)
  const at = (heading: number, x: number, y: number, z: number, scale = one) => new Matrix4().compose(new Vector3(x, y, z), q.setFromAxisAngle(up, heading), scale)
  const post = kit.pieces['post-signal']
  const G = kit.pieces['gantry-bay']
  const H_UNDER = 8.2
  const girderY = gantries.map((g) => Math.max(hf.railY(g.a[0], g.a[1]), hf.railY(g.b[0], g.b[1]), hf.railY((g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2)) + H_UNDER)
  for (const s of signals) {
    const railY = hf.railY(s.railX, s.railZ)
    if (s.gantry === null) {
      const foot = railY - BED_DEPTH_M
      const m = at(s.heading, s.x, foot, s.z)
      out.push({ piece: 'post-signal', matrix: m, signal: s.id, x: s.x, z: s.z })
      if (s.junction) {
        out.push({ piece: 'route-indicator', matrix: m.clone().multiply(new Matrix4().makeTranslation(post.headX, post.top + 0.05, 0)), signal: s.id, x: s.x, z: s.z })
        out.push({ piece: 'calling-on', matrix: m.clone().multiply(new Matrix4().makeTranslation(post.headX, post.headZ - kit.pieces['calling-on'].below + 0.3, 0)), signal: s.id, x: s.x, z: s.z })
      }
    } else {
      // The head's top a post signal's height over the rails, a rod up to the girder.
      const top = railY + post.top + 0.35
      const gy = girderY[s.gantry]
      out.push({ piece: 'gantry-head', matrix: at(s.heading, s.x, top, s.z), signal: s.id, x: s.x, z: s.z })
      out.push({ piece: 'gantry-hanger', matrix: at(s.heading, s.x, gy, s.z, new Vector3(1, Math.max(0.1, gy - top), 1)), signal: -1, x: s.x, z: s.z })
      if (s.junction) out.push({ piece: 'route-indicator', matrix: at(s.heading, s.x, top - 0.35, s.z).multiply(new Matrix4().makeTranslation(0.2, 0, 0)), signal: s.id, x: s.x, z: s.z })
    }
  }
  gantries.forEach((g, i) => {
    const dx = g.b[0] - g.a[0]
    const dz = g.b[1] - g.a[1]
    const len = Math.hypot(dx, dz)
    const n = Math.max(1, Math.ceil(len / G.length))
    const heading = Math.atan2(-dz, dx) // local +x along a → b
    const mx = (g.a[0] + g.b[0]) / 2
    const mz = (g.a[1] + g.b[1]) / 2
    for (let k = 0; k < n; k++) {
      const f = k / n
      out.push({
        piece: 'gantry-bay',
        matrix: at(heading, g.a[0] + dx * f, girderY[i], g.a[1] + dz * f, new Vector3(len / (n * G.length), 1, 1)),
        signal: -1,
        x: mx,
        z: mz,
      })
    }
    for (const [x, z] of [g.a, g.b]) {
      const y0 = hf.groundY(x, z)
      out.push({ piece: 'gantry-leg', matrix: at(heading, x, y0, z, new Vector3(1, girderY[i] + G.depth - y0, 1)), signal: -1, x: mx, z: mz })
    }
  })
  return out
}

interface Drawn {
  piece: Piece
  mesh: InstancedMesh
  own: Matrix4
  lamp: (typeof LIT)[string] | null
  tiles: InstancedBufferAttribute | null
  /** The signal each drawn instance shows. */
  signalOf: Int32Array
  /** A lamp's: its lens's middle in the part's frame, and each drawn instance's middle and facing in the world (x, y, z in turn). */
  lens: { centre: Vector3; at: Float32Array; toward: Float32Array } | null
}

export function Signals({
  track,
  marks,
  rails,
  platforms,
  heightfield,
  night,
}: {
  track: TrainTrack
  marks: StopMark[]
  rails: [number, number][][]
  platforms: [number, number][][]
  heightfield: Heightfield
  night: number
}) {
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadKit>> | null>(null)
  useEffect(() => {
    let cancelled = false
    loadKit()
      .then((k) => !cancelled && setLoaded(k))
      .catch((e) => console.warn('signals failed to load:', e))
    return () => {
      cancelled = true
    }
  }, [])

  const built = useMemo(() => {
    if (!loaded) return null
    const P = loaded.kit.place
    const { signals, gantries } = signalLayout(network, trackLayout, track, marks, {
      starter: P.STARTER,
      home: P.HOME,
      block: P.BLOCK,
      gap: P.GAP,
      clear: P.CLEAR,
      railClear: P.RAIL_CLEAR,
      rails,
      platforms,
    })
    const all = placeAll(loaded.kit, signals, gantries, heightfield)
    const atlas = plates(signals)
    const rows = Math.ceil(signals.length / COLS)
    const drawn: Drawn[] = []
    for (const piece of PIECES) {
      const cap = all.filter((p) => p.piece === piece).length
      if (!cap) continue
      for (const part of loaded.pieces.get(piece) ?? []) {
        const name = part.material.name
        const lamp = LIT[name] ?? null
        const material = lamp
          ? new MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
          : name === 'face'
            ? atlasMaterial(part.material, atlas, { tileW: TILE[0], tileH: TILE[1], cols: COLS, rows }, 0)
            : part.material
        if (name === 'face') {
          material.polygonOffset = true
          material.polygonOffsetFactor = -2
          material.polygonOffsetUnits = -2
        }
        const geometry = name === 'face' ? part.geometry.clone() : part.geometry
        const tiles = name === 'face' ? new InstancedBufferAttribute(new Float32Array(cap * 2), 2) : null
        if (tiles) geometry.setAttribute('aTile', tiles)
        const mesh = new InstancedMesh(geometry, material, cap)
        mesh.count = 0
        mesh.frustumCulled = false
        mesh.name = `signals:${piece}:${name}`
        if (lamp) mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(cap * 3), 3)
        let lens: Drawn['lens'] = null
        if (lamp) {
          part.geometry.computeBoundingBox()
          const centre = part.geometry.boundingBox!.getCenter(new Vector3())
          lens = { centre, at: new Float32Array(cap * 3), toward: new Float32Array(cap * 3) }
        }
        drawn.push({ piece, mesh, own: part.own, lamp, tiles, signalOf: new Int32Array(cap), lens })
      }
    }
    if (import.meta.env.DEV) (window as unknown as { signals?: unknown }).signals = { signals, gantries, aspects: null as Uint8Array | null, meshes: drawn.map((d) => d.mesh) }
    const most: Record<GlowColour, number> = { red: 0, yellow: 0, green: 0, white: 0 }
    for (const d of drawn) if (d.lens) most[GLOW_OF[d.mesh.name.split(':')[2]]] += d.signalOf.length
    const glows = Object.fromEntries((Object.keys(GLOW_COLOURS) as GlowColour[]).map((c) => [c, glowSet(GLOW_COLOURS[c], most[c])])) as Record<GlowColour, GlowSet>
    return { signals, gantries, all, drawn, atlas, glows, chains: signalChains(signals), aspects: new Uint8Array(signals.length).fill(GREEN) }
  }, [loaded, track, marks, rails, platforms, heightfield])

  useEffect(
    () => () => {
      built?.drawn.forEach((d) => d.mesh.dispose())
      built?.atlas.dispose()
      for (const g of Object.values(built?.glows ?? {})) {
        g.points.geometry.dispose()
        ;(g.points.material as { dispose(): void }).dispose()
      }
    },
    [built],
  )

  const state = useMemo(() => ({ cx: Infinity, cz: Infinity, since: Infinity }), [])
  const m4 = useMemo(() => new Matrix4(), [])
  const v = useMemo(() => new Vector3(), [])
  useFrame(({ camera, gl }, delta) => {
    if (!built) return
    drawGlows(camera, gl.domElement.height)
    // Refill with what is near once the camera has moved on.
    if (Math.hypot(camera.position.x - state.cx, camera.position.z - state.cz) > REFILL_M) {
      state.cx = camera.position.x
      state.cz = camera.position.z
      const near = built.all.filter((p) => Math.hypot(p.x - state.cx, p.z - state.cz) < DRAW_M)
      for (const d of built.drawn) {
        let n = 0
        for (const p of near) {
          if (p.piece !== d.piece) continue
          d.mesh.setMatrixAt(n, m4.multiplyMatrices(p.matrix, d.own))
          if (d.lens) {
            v.copy(d.lens.centre).applyMatrix4(m4).toArray(d.lens.at, n * 3)
            // A head faces the trains coming to it: its piece's +z (signal-layout.ts' heading).
            v.set(0, 0, 1).transformDirection(p.matrix).toArray(d.lens.toward, n * 3)
          }
          d.signalOf[n] = p.signal
          if (d.tiles && p.signal >= 0) d.tiles.setXY(n, p.signal % COLS, Math.floor(p.signal / COLS))
          n++
        }
        d.mesh.count = n
        d.mesh.instanceMatrix.needsUpdate = true
        if (d.tiles) d.tiles.needsUpdate = true
        d.mesh.computeBoundingSphere()
      }
      state.since = Infinity
    }
    // The aspects, a few times a second, onto the lamps drawn.
    state.since += delta
    if (state.since < ASPECT_EVERY_S) return
    state.since = 0
    signalAspects(built.signals, built.chains, drawnRakes, network.sections, network.railShares, built.aspects)
    if (import.meta.env.DEV) (window as unknown as { signals: { aspects: Uint8Array } }).signals.aspects = built.aspects
    for (const d of built.drawn) {
      if (!d.lamp || !d.mesh.instanceColor) continue
      const [on, off, lit] = d.lamp
      for (let i = 0; i < d.mesh.count; i++) d.mesh.setColorAt(i, lit(built.aspects[d.signalOf[i]]) ? on : off)
      d.mesh.instanceColor.needsUpdate = true
    }
  })

  /** Each lit lamp facing the camera as a glow of its colour, faded as it turns away. */
  function drawGlows(camera: import('three').Camera, heightPx: number) {
    if (!built) return
    const on = MathUtils.clamp((night - 0.03) / 0.3, 0, 1)
    const fov = camera instanceof PerspectiveCamera ? camera.fov : 50
    const scale = heightPx / (2 * Math.tan((fov * Math.PI) / 360))
    const n: Record<GlowColour, number> = { red: 0, yellow: 0, green: 0, white: 0 }
    for (const g of Object.values(built.glows)) {
      g.points.visible = on > 0
      g.uniforms.uNight.value = on
      g.uniforms.uScale.value = scale
    }
    if (on > 0) {
      const cx = camera.position.x
      const cy = camera.position.y
      const cz = camera.position.z
      for (const d of built.drawn) {
        if (!d.lens || !d.lamp) continue
        const lit = d.lamp[2]
        const g = built.glows[GLOW_OF[d.mesh.name.split(':')[2]]]
        const c = GLOW_OF[d.mesh.name.split(':')[2]]
        const { at, toward } = d.lens
        for (let i = 0; i < d.mesh.count; i++) {
          if (!lit(built.aspects[d.signalOf[i]])) continue
          const x = at[i * 3], y = at[i * 3 + 1], z = at[i * 3 + 2]
          const dx = cx - x, dy = cy - y, dz = cz - z
          const len = Math.hypot(dx, dy, dz) || 1
          const facing = (dx * toward[i * 3] + dy * toward[i * 3 + 1] + dz * toward[i * 3 + 2]) / len
          const k = MathUtils.smoothstep(facing, 0.05, 0.5)
          if (k <= 0) continue
          // Just in front of the lens, so its own hood does not hide it.
          g.position.setXYZ(n[c], x + toward[i * 3] * GLOW_OUT_M, y, z + toward[i * 3 + 2] * GLOW_OUT_M)
          g.size.setX(n[c], GLOW_M * k)
          n[c]++
        }
      }
    }
    for (const c of Object.keys(built.glows) as GlowColour[]) {
      const g = built.glows[c]
      g.points.geometry.setDrawRange(0, n[c])
      g.position.needsUpdate = true
      g.size.needsUpdate = true
    }
  }

  if (!built) return null
  return (
    <>
      {built.drawn.map((d) => (
        <primitive key={d.mesh.uuid} object={d.mesh} />
      ))}
      {Object.values(built.glows).map((g) => (
        <primitive key={g.points.uuid} object={g.points} />
      ))}
    </>
  )
}
