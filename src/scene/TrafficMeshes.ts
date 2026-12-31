/**
 * The city's traffic drawn (#118): our own bus, car, taxi, auto, scooter and
 * motorbike (`pnpm bake:vehicles`), one instanced mesh each, near the camera
 * only. Where each one is comes from traffic.ts, a pure function of the sim's
 * clock. A car's body and a two-wheeler's are tinted per instance (uv.x 1),
 * a rider's shirt by a second colour (uv.x 5); the buses' route boards are
 * drawn once on a canvas, a tile per station (uv.x 10 front, 20 rear); at
 * night the lamps glow and the buses' windows light up, each vehicle throws
 * its headlamps' beam on the road ahead (an additive quad, no real light), and
 * its head and tail lamps are points a pixel or two across however far, so a
 * road at night reads as streams of white and red.
 */
import { mix1 } from './hash'
import { glowMaterial } from './StreetLightMeshes'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MathUtils,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Points,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { busesOn, flowOn, poseAt, SMALL_KINDS, type BusPath, type FlowPath, type OnPath, type Pose } from './traffic'
import { meshGeometry } from './gltf-geometry'

const base = `${import.meta.env.BASE_URL}models/vehicles/`
const KINDS = ['bus', ...SMALL_KINDS] as const
type Kind = (typeof KINDS)[number]
/** Drawn within this of the camera. */
const DRAW_M: Record<Kind, number> = { bus: 1500, car: 800, taxi: 800, auto: 800, scooter: 450, motorbike: 450 }
/** How many of each can be drawn at once. */
const MOST: Record<Kind, number> = { bus: 300, car: 700, taxi: 400, auto: 900, scooter: 500, motorbike: 400 }
/** Half a vehicle's length, for where its wheels meet the road. */
const HALF: Record<Kind, number> = { bus: 4.5, car: 1.2, taxi: 1.2, auto: 0.9, scooter: 0.6, motorbike: 0.65 }
/** The cars' paints, the two-wheelers' and the riders' shirts. */
const CAR_PAINTS = ['f2f2f0', 'c9cbcc', '8d9093', '2b2d30', 'a3262a', '27477a', '6b1f2a', 'd9d2c0']
const BIKE_PAINTS = ['1d1d1f', 'b02424', 'e8e8e6', '2c4f8c', '7a7d80', '3f6b3a']
const SHIRTS = ['f0efe9', '3a5a8c', 'b8402e', '5c6b4a', 'd9c8a0', '2e2e33', '8a3a6a', 'e0b040']
/** From a vehicle's middle to its front bumper, metres. */
const FRONT: Record<Kind, number> = { bus: 6, car: 1.85, taxi: 1.85, auto: 1.35, scooter: 0.9, motorbike: 1.0 }
/** The beam its headlamps throw on the road ahead: how far and how wide, metres. */
const BEAM: Record<Kind, [number, number]> = { bus: [26, 9], car: [20, 7], taxi: [20, 7], auto: [13, 5], scooter: [11, 3.6], motorbike: [13, 4] }
/** Its lamps: half the gap between a pair (0 one lamp), their height, metres. */
const HEAD: Record<Kind, [number, number]> = { bus: [1.05, 0.95], car: [0.62, 0.72], taxi: [0.62, 0.72], auto: [0, 0.95], scooter: [0, 1.0], motorbike: [0, 1.05] }
const TAIL: Record<Kind, [number, number]> = { bus: [1.1, 1.1], car: [0.65, 0.85], taxi: [0.65, 0.85], auto: [0.5, 0.7], scooter: [0, 0.85], motorbike: [0, 0.9] }
/** Every lamp's glow this wide up close; the head lamps' and tail lamps' colours. */
const HEAD_GLOW_M = 0.9
const TAIL_GLOW_M = 0.6
const HEAD_ON = new Color(1, 0.93, 0.78)
const TAIL_ON = new Color(1, 0.08, 0.04)
/** The beam lies this far over the road, clear of its surface. */
const BEAM_LIFT_M = 0.12
const MOST_ALL = Object.values(MOST).reduce((a, b) => a + b, 0)

/** The route boards' atlas: tiles of BOARD_W × BOARD_H, BOARD_COLS across. */
const BOARD_W = 256
const BOARD_H = 32
const BOARD_COLS = 4
const BOARD_ROWS = 16

export type TrafficKit = Map<Kind, BufferGeometry>

export async function loadTrafficKit(): Promise<TrafficKit> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const gltfs = await Promise.all(KINDS.map((k) => loader.loadAsync(`${base}${k}.glb`)))
  const kit: TrafficKit = new Map()
  KINDS.forEach((k, i) => kit.set(k, meshGeometry(gltfs[i].scene)))
  return kit
}

const hash = mix1

/** A headlamp beam seen from above, the vehicle at the left edge: brightest just ahead, spreading and fading out. */
function beamTexture(): CanvasTexture {
  const W = 128
  const H = 64
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const img = g.createImageData(W, H)
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const t = (i + 0.5) / W
      const across = Math.abs((j + 0.5) / H - 0.5) * 2
      const half = 0.3 + 0.7 * Math.sqrt(t)
      const side = 1 - MathUtils.smoothstep(across, half * 0.55, half)
      const a = side * MathUtils.smoothstep(t, 0, 0.06) * (1 - t) ** 1.6
      const k = (j * W + i) * 4
      img.data[k] = img.data[k + 1] = img.data[k + 2] = 255
      img.data[k + 3] = Math.round(a * 255)
    }
  g.putImageData(img, 0, 0)
  return new CanvasTexture(c)
}

/** The buses' route boards, a tile per station: a made-up route number and the station, in amber. */
function boardAtlas(names: string[]): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = BOARD_W * BOARD_COLS
  canvas.height = BOARD_H * BOARD_ROWS
  const g = canvas.getContext('2d')!
  g.fillStyle = '#0c0c0c'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.fillStyle = '#ffb21e'
  g.textBaseline = 'middle'
  names.slice(0, BOARD_COLS * BOARD_ROWS).forEach((name, i) => {
    const x = (i % BOARD_COLS) * BOARD_W
    const y = Math.floor(i / BOARD_COLS) * BOARD_H
    const route = String(1 + Math.floor(hash(i * 71 + 5) * 460))
    g.font = 'bold 24px sans-serif'
    g.fillText(route, x + 8, y + BOARD_H / 2 + 1, 64)
    g.font = 'bold 20px sans-serif'
    g.fillText(name, x + 80, y + BOARD_H / 2 + 1, BOARD_W - 88)
  })
  const t = new CanvasTexture(canvas)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  return t
}

function trafficMaterial(night: { value: number }, boards: { value: CanvasTexture }, glassGlow: number): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night
    shader.uniforms.uBoards = boards
    shader.uniforms.uGlassGlow = { value: glassGlow }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aTint;\nattribute vec3 aTint2;\nattribute float aBoard;\nvarying float vRole;\nvarying vec2 vBoardUv;')
      .replace(
        '#include <color_vertex>',
        /* glsl */ `#include <color_vertex>
        // uv.x: 0 paint, 1 tinted, 5 a shirt, 2 glass, 3 headlamp, 4 tail lamp, 10+ / 20+ a route board.
        vRole = uv.x;
        if (uv.x > 0.5 && uv.x < 1.5) vColor.rgb *= aTint;
        else if (uv.x > 4.5 && uv.x < 5.5) vColor.rgb *= aTint2;
        float across = fract(uv.x);
        if (uv.x > 19.5) across *= 0.3;
        float col = mod(aBoard, ${BOARD_COLS}.0);
        float row = floor(aBoard / ${BOARD_COLS}.0);
        // glTF flips v: 1 - uv.y is up the board.
        vBoardUv = vec2((col + across) / ${BOARD_COLS}.0, 1.0 - (row + 1.0) / ${BOARD_ROWS}.0 + (1.0 - uv.y) / ${BOARD_ROWS}.0);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nuniform float uGlassGlow;\nuniform sampler2D uBoards;\nvarying float vRole;\nvarying vec2 vBoardUv;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec3 glow = vec3(0.0);
        if (vRole > 9.5) {
          vec3 led = texture2D(uBoards, vBoardUv).rgb;
          diffuseColor.rgb = led * 0.4;
          glow = led * (0.5 + 0.6 * uNight);
        } else if (vRole > 3.5 && vRole < 4.5) {
          glow = vec3(0.9, 0.05, 0.04) * uNight;
        } else if (vRole > 2.5 && vRole < 3.5) {
          glow = vec3(1.0, 0.97, 0.85) * (0.15 + 1.2 * uNight);
        } else if (vRole > 1.5 && vRole < 2.5) {
          glow = vec3(1.0, 0.9, 0.7) * 0.45 * uNight * uGlassGlow;
        }`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow;')
  }
  m.customProgramCacheKey = () => 'traffic'
  return m
}

const m4 = new Matrix4()
const pos = new Vector3()
const q = new Quaternion()
const e = new Euler(0, 0, 0, 'YZX')
const scl = new Vector3()
const colour = new Color()
const pose: Pose = { x: 0, y: 0, z: 0, heading: 0, pitch: 0 }
const found: OnPath[] = []
const flat = new Quaternion()

interface Drawn {
  mesh: InstancedMesh
  tint: InstancedBufferAttribute
  tint2: InstancedBufferAttribute
  board: InstancedBufferAttribute
  n: number
}

export class TrafficMeshes {
  readonly group = new Group()
  private meshes = new Map<Kind, Drawn>()
  private night = { value: 0 }
  private boards: { value: CanvasTexture }
  private materials: MeshLambertMaterial[] = []
  private beams: InstancedMesh
  private beamMat = new MeshBasicMaterial({
    map: beamTexture(),
    color: HEAD_ON.clone(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  })
  private nBeams = 0
  private heads = this.lamps(HEAD_ON, 2 * MOST_ALL)
  private tails = this.lamps(TAIL_ON, 2 * MOST_ALL)
  drawn: Record<string, number> = {}

  constructor(
    kit: TrafficKit,
    private buses: BusPath[],
    private flows: FlowPath[],
    stationNames: string[],
  ) {
    this.group.name = 'traffic'
    this.boards = { value: boardAtlas(stationNames) }
    for (const kind of KINDS) {
      const g = kit.get(kind)!.clone()
      const most = MOST[kind]
      const attr = (n: number) => new InstancedBufferAttribute(new Float32Array(most * n).fill(1), n).setUsage(DynamicDrawUsage)
      const tint = attr(3)
      const tint2 = attr(3)
      const board = attr(1)
      g.setAttribute('aTint', tint)
      g.setAttribute('aTint2', tint2)
      g.setAttribute('aBoard', board)
      const material = trafficMaterial(this.night, this.boards, kind === 'bus' ? 1 : 0)
      this.materials.push(material)
      const mesh = new InstancedMesh(g, material, most)
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.count = 0
      mesh.name = `traffic:${kind}`
      this.group.add(mesh)
      this.meshes.set(kind, { mesh, tint, tint2, board, n: 0 })
    }
    // A unit beam: from the vehicle's front (x 0) forward to x 1, 1 wide.
    const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0)
    this.beams = new InstancedMesh(plane, this.beamMat, MOST_ALL)
    this.beams.instanceMatrix.setUsage(DynamicDrawUsage)
    this.beams.frustumCulled = false
    this.beams.renderOrder = 1
    this.beams.count = 0
    this.beams.name = 'traffic:beams'
    this.group.add(this.beams, this.heads.points, this.tails.points)
  }

  /** A set of lamp glows, at most n, refilled every frame. */
  private lamps(colour: Color, n: number) {
    const material = glowMaterial(colour, 1.5, 0.5)
    const g = new BufferGeometry()
    const position = new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage)
    const size = new BufferAttribute(new Float32Array(n), 1).setUsage(DynamicDrawUsage)
    g.setAttribute('position', position)
    g.setAttribute('size', size)
    g.setDrawRange(0, 0)
    const points = new Points(g, material)
    points.frustumCulled = false
    points.renderOrder = 2
    return { points, material, position, size, n: 0, most: n }
  }

  /** A lamp (or a pair of them) at `along` metres ahead of the middle, `half` either side, `up` above the road. */
  private lamp(set: TrafficMeshes['heads'], along: number, half: number, up: number, glow: number, k: number) {
    const c = Math.cos(pose.heading)
    const s = Math.sin(pose.heading)
    // Heading turns +x (forward) to (c, -s) in x, z; the vehicle's left is then (-s, -c).
    for (const side of half > 0 ? [-1, 1] : [0]) {
      if (set.n >= set.most) return
      const a = along * k
      const b = side * half * k
      set.position.setXYZ(set.n, pose.x + c * a - s * b, pose.y + up * k + Math.sin(pose.pitch) * a, pose.z - s * a - c * b)
      set.size.setX(set.n, glow * k)
      set.n++
    }
  }

  get paths() {
    return { buses: this.buses.length, flows: this.flows.length }
  }

  /** The bus paths, to aim a camera at. */
  busPaths(): BusPath[] {
    return this.buses
  }

  private put(kind: Kind, d: Drawn, path: BusPath | FlowPath, v: OnPath, seed: number) {
    if (d.n >= MOST[kind]) return
    poseAt(path, v.s, HALF[kind], pose)
    e.set(0, pose.heading, pose.pitch)
    q.setFromEuler(e)
    const k = Math.max(0.001, v.scale)
    m4.compose(pos.set(pose.x, pose.y, pose.z), q, scl.set(k, k, k))
    d.mesh.setMatrixAt(d.n, m4)
    if (kind === 'car') colour.set(`#${CAR_PAINTS[Math.floor(hash(seed) * CAR_PAINTS.length)]}`)
    else if (kind === 'scooter' || kind === 'motorbike') colour.set(`#${BIKE_PAINTS[Math.floor(hash(seed) * BIKE_PAINTS.length)]}`)
    else colour.set(1, 1, 1)
    d.tint.setXYZ(d.n, colour.r, colour.g, colour.b)
    colour.set(`#${SHIRTS[Math.floor(hash(seed * 3 + 1) * SHIRTS.length)]}`)
    d.tint2.setXYZ(d.n, colour.r, colour.g, colour.b)
    d.board.setX(d.n, 'board' in path ? path.board % (BOARD_COLS * BOARD_ROWS) : 0)
    d.n++
    if (this.night.value <= 0) return
    // The beam on the road ahead, lying flat, turned with the vehicle.
    const [len, wide] = BEAM[kind]
    const c = Math.cos(pose.heading)
    const s = Math.sin(pose.heading)
    const f = FRONT[kind] * k
    flat.setFromEuler(e.set(0, pose.heading, 0))
    m4.compose(pos.set(pose.x + c * f, pose.y + BEAM_LIFT_M, pose.z - s * f), flat, scl.set(len * k, 1, wide * k))
    this.beams.setMatrixAt(this.nBeams++, m4)
    this.lamp(this.heads, FRONT[kind] + 0.02, HEAD[kind][0], HEAD[kind][1], HEAD_GLOW_M, k)
    this.lamp(this.tails, -FRONT[kind] - 0.02, TAIL[kind][0], TAIL[kind][1], TAIL_GLOW_M, k)
  }

  /** Pose every vehicle near the camera at sim time t; night 0 … 1. */
  update(camera: Vector3, t: number, night: number, pixelScale = 600) {
    this.night.value = night
    for (const d of this.meshes.values()) d.n = 0
    this.nBeams = 0
    this.heads.n = 0
    this.tails.n = 0
    const cx = camera.x
    const cz = camera.z
    const bus = this.meshes.get('bus')!
    for (const p of this.buses) {
      if (Math.hypot(p.mid[0] - cx, p.mid[1] - cz) > p.radius + DRAW_M.bus) continue
      found.length = 0
      for (const v of busesOn(p, t, found)) {
        poseAt(p, v.s, 0, pose)
        if (Math.hypot(pose.x - cx, pose.z - cz) > DRAW_M.bus) continue
        this.put('bus', bus, p, v, p.id * 1000 + v.seed)
      }
    }
    for (const p of this.flows) {
      if (Math.hypot(p.mid[0] - cx, p.mid[1] - cz) > p.radius + DRAW_M.car) continue
      found.length = 0
      for (const v of flowOn(p, t, found)) {
        const kind = SMALL_KINDS[v.kind]
        poseAt(p, v.s, 0, pose)
        if (Math.hypot(pose.x - cx, pose.z - cz) > DRAW_M[kind]) continue
        this.put(kind, this.meshes.get(kind)!, p, v, p.id * 100003 + v.seed)
      }
    }
    for (const [kind, d] of this.meshes) {
      d.mesh.count = d.n
      this.drawn[kind] = d.n
      d.mesh.instanceMatrix.needsUpdate = true
      d.tint.needsUpdate = true
      d.tint2.needsUpdate = true
      d.board.needsUpdate = true
    }
    // Lit with the street lamps, from dusk.
    const on = MathUtils.clamp((night - 0.03) / 0.3, 0, 1)
    this.beamMat.opacity = on * 0.55
    this.beams.count = on > 0 ? this.nBeams : 0
    this.beams.instanceMatrix.needsUpdate = true
    for (const set of [this.heads, this.tails]) {
      set.material.uniforms.uNight.value = on
      set.material.uniforms.uScale.value = pixelScale
      set.points.geometry.setDrawRange(0, on > 0 ? set.n : 0)
      set.position.needsUpdate = true
      set.size.needsUpdate = true
    }
    this.drawn.beams = this.beams.count
  }

  dispose() {
    for (const d of this.meshes.values()) d.mesh.geometry.dispose()
    for (const m of this.materials) m.dispose()
    this.boards.value.dispose()
    this.beams.geometry.dispose()
    this.beamMat.map?.dispose()
    this.beamMat.dispose()
    for (const set of [this.heads, this.tails]) {
      set.points.geometry.dispose()
      set.material.uniforms.uMap.value.dispose()
      set.material.dispose()
    }
  }
}
