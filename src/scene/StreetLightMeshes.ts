/**
 * Draws the city's street lights (#117) for City.tsx, from our own kit
 * (pnpm bake:streetlights): the poles themselves within POLE_M of the camera,
 * one instanced mesh per piece and material; and, at night, every lamp of every
 * built tile as a glowing point a few pixels across however far it is, so the
 * roads read as lines of lamps from the cab and from above, and a pool of
 * light on the road under each lamp within POOL_M. Not a real light per lamp:
 * the glow and the pools are additive, unlit quads, faded in by the night.
 */
import { surfaceWetness } from './surface-weather'
import { towardCamera } from './view-bias'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  Vector3,
  MathUtils,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { StreetLight, StreetLightKind, StreetLightPlace } from './street-lights'

const base = `${import.meta.env.BASE_URL}models/streetlights/`
const PIECE: Record<StreetLightKind, string> = { single: 'pole-single', double: 'pole-double', mast: 'high-mast' }
/** Poles drawn within this of the camera; refilled once it has moved REFILL_M. */
const POLE_M = 900
const POOL_M = 1300
const REFILL_M = 120
/** New tiles' lights are taken in at most this often, seconds, while the city fills in. */
const TAKE_IN_S = 0.5
/** A lamp's glow: this wide in metres up close, never under GLOW_MIN_PX on screen. */
const GLOW_M = { single: 2.2, double: 2.2, mast: 6 }
const GLOW_MIN_PX = 2.5
/** The pool of light under a lamp: its radius, and its height over the foot (clears the road's lift). */
const POOL_R = { single: 13, double: 15, mast: 36 }
const POOL_LIFT_M = 0.55
/** …and drawn this share of its distance nearer the camera, so it never fights the road for depth (`towardCamera`). */
const POOL_TOWARD = 0.006
/** The lamps' colour, lit: a warm white, the newer LEDs a touch cooler than the old sodium. */
const LAMP_ON = new Color(1, 0.86, 0.62)
const LAMP_OFF = new Color(0.32, 0.31, 0.29)
const POOL_COLOUR = new Color(1, 0.78, 0.5)
/**
 * On a wet road at night each lamp near the camera is mirrored as a long, narrow streak
 * running from under it toward the camera, as a wet street shows its lamps: `STREAK_M` out,
 * `STREAK_W` wide by kind, longer the higher the lamp and the further away.
 */
const STREAK_M = 600
const STREAK_W = { single: 1.1, double: 1.1, mast: 3 }
/** A lamp's head over its foot, for how long its streak runs. */
const HEAD_M = { single: 9, double: 9, mast: 20 }
const STREAK_STRENGTH = 0.9

function streakMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColour: { value: POOL_COLOUR.clone() }, uStrength: { value: 0 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec2 corner;
      attribute vec4 aLamp;
      attribute float aWidth;
      varying vec2 vC;
      void main() {
        vC = corner;
        vec2 to = cameraPosition.xz - aLamp.xz;
        float dist = max(length(to), 1e-3);
        vec2 d = to / dist;
        vec2 side = vec2(-d.y, d.x);
        // Its image lies between the foot and the eye: a streak from under the lamp toward the camera.
        float len = min(dist * 0.8, aLamp.w * 2.5 + dist * 0.12);
        vec2 xz = aLamp.xz + d * corner.y * len + side * corner.x * aWidth;
        vec4 mvPosition = viewMatrix * vec4(xz.x, aLamp.y, xz.y, 1.0);
        mvPosition.xyz *= ${(1 - POOL_TOWARD).toFixed(5)};
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColour;
      uniform float uStrength;
      varying vec2 vC;
      void main() {
        #include <logdepthbuf_fragment>
        float across = 1.0 - abs(vC.x);
        float along = smoothstep(0.0, 0.12, vC.y) * (1.0 - vC.y);
        float a = across * across * along * along;
        gl_FragColor = vec4(uColour * a * uStrength, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    // Turned to face the camera in the shader, whichever way round its corners come.
    side: DoubleSide,
  })
}

interface Kit {
  place: StreetLightPlace
  pieces: { 'pole-single': { lamps: [number, number][] }; 'pole-double': { lamps: [number, number][] }; 'high-mast': { lamps: [number, number, number][] } }
}
interface Part {
  geometry: Mesh['geometry']
  material: MeshStandardMaterial
  own: Matrix4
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

export interface StreetLightKit {
  kit: Kit
  pieces: Map<StreetLightKind, Part[]>
}

let kitLoad: Promise<StreetLightKit> | null = null
export function loadStreetLightKit(): Promise<StreetLightKit> {
  kitLoad ??= (async () => {
    const kit = (await (await fetch(`${base}kit.json`)).json()) as Kit
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const pieces = new Map<StreetLightKind, Part[]>()
    await Promise.all(
      (Object.keys(PIECE) as StreetLightKind[]).map(async (k) => {
        pieces.set(k, parts((await loader.loadAsync(`${base}${PIECE[k]}.glb`)).scene))
      }),
    )
    return { kit, pieces }
  })()
  return kitLoad
}

/** A soft round spot, white in the middle, for the glows and the pools. */
function spot(falloff: number): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  // Falling off smoothly to nothing at the rim, so a pool has no edge.
  for (let i = 0; i <= 8; i++) {
    const t = i / 8
    const a = Math.exp(-((t / falloff) ** 2)) * (1 - t * t)
    r.addColorStop(t, `rgba(255,255,255,${a.toFixed(3)})`)
  }
  g.fillStyle = r
  g.fillRect(0, 0, 64, 64)
  return new CanvasTexture(c)
}

/** Points drawn GLOW_M across up close and never under GLOW_MIN_PX (with three's log-depth chunks: the scene's depth buffer is logarithmic). */
/** farFloor: how dim a glow held at minPx may go (1: never dimmed); nearFade: it fades out nearer the camera than this, metres (0: never). */
export function glowMaterial(colour: Color = LAMP_ON, minPx = GLOW_MIN_PX, farFloor = 0.4, nearFade = 0): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uMap: { value: spot(0.3) }, uColour: { value: colour.clone() }, uNight: { value: 0 }, uScale: { value: 600 }, uMinPx: { value: minPx }, uFarFloor: { value: farFloor }, uNearFade: { value: nearFade } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float size;
      uniform float uScale;
      uniform float uMinPx;
      uniform float uFarFloor;
      uniform float uNearFade;
      varying float vFar;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float nearFade = uNearFade > 0.0 ? smoothstep(uNearFade * 0.5, uNearFade, -mvPosition.z) : 1.0;
        float px = size * uScale / -mvPosition.z;
        // Held at uMinPx far off, and dimmed as it would have shrunk, so a dense street does not add up to a white smear.
        vFar = clamp(px / uMinPx, uFarFloor, 1.0) * nearFade;
        gl_PointSize = max(uMinPx, px);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uMap;
      uniform vec3 uColour;
      uniform float uNight;
      varying float vFar;
      void main() {
        #include <logdepthbuf_fragment>
        float a = texture2D(uMap, gl_PointCoord).a;
        gl_FragColor = vec4(uColour * a * uNight * vFar, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  })
}

const UP = new Vector3(0, 1, 0)

export class StreetLightMeshes {
  readonly group = new Group()
  private tiles = new Map<string, StreetLight[]>()
  private dirty = false
  private lastRefill = -Infinity
  private at = new Vector3(Infinity, 0, Infinity)
  private meshes = new Map<StreetLightKind, InstancedMesh[]>()
  private lampMaterial = new MeshBasicMaterial({ color: LAMP_OFF.clone(), toneMapped: false })
  private glow: Points
  private glowMat = glowMaterial(LAMP_ON, GLOW_MIN_PX, 0.6)
  private pools: InstancedMesh
  private poolMat = towardCamera(
    new MeshBasicMaterial({
      map: spot(0.5),
      color: POOL_COLOUR.clone(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    }),
    POOL_TOWARD,
  )

  private streaks: Mesh<InstancedBufferGeometry, ShaderMaterial>
  private streakLamp: InstancedBufferAttribute
  private streakWidth: InstancedBufferAttribute

  private night = -1
  private readonly kit: StreetLightKit

  constructor(kit: StreetLightKit) {
    this.kit = kit
    this.glow = new Points(new BufferGeometry(), this.glowMat)
    this.glow.frustumCulled = false
    this.glow.renderOrder = 2
    const plane = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
    this.pools = new InstancedMesh(plane, this.poolMat, 1)
    this.pools.count = 0
    this.pools.frustumCulled = false
    this.pools.renderOrder = 1
    this.group.add(this.glow, this.pools)
    this.streakLamp = new InstancedBufferAttribute(new Float32Array(4), 4)
    this.streakWidth = new InstancedBufferAttribute(new Float32Array(1), 1)
    this.streaks = new Mesh(this.streakGeometry(256), streakMaterial())
    this.streaks.frustumCulled = false
    this.streaks.renderOrder = 1
    this.streaks.visible = false
    this.group.add(this.streaks)
  }

  /**
   * The streaks' quad, with room for `n` of them: made afresh to grow, since three caches an
   * instanced geometry's largest count the first time it draws it.
   */
  private streakGeometry(n: number): InstancedBufferGeometry {
    const sg = new InstancedBufferGeometry()
    sg.setAttribute('position', new BufferAttribute(new Float32Array(12), 3))
    sg.setAttribute('corner', new BufferAttribute(new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]), 2))
    sg.setIndex([0, 1, 2, 0, 2, 3])
    this.streakLamp = new InstancedBufferAttribute(new Float32Array(n * 4), 4)
    this.streakWidth = new InstancedBufferAttribute(new Float32Array(n), 1)
    sg.setAttribute('aLamp', this.streakLamp)
    sg.setAttribute('aWidth', this.streakWidth)
    sg.instanceCount = 0
    return sg
  }

  get placeRules(): StreetLightPlace {
    return this.kit.kit.place
  }

  set(key: string, lights: StreetLight[]) {
    this.tiles.set(key, lights)
    this.dirty = true
  }

  remove(key: string) {
    if (this.tiles.delete(key)) this.dirty = true
  }

  get count(): { lights: number; poles: number; pools: number } {
    let lights = 0
    for (const l of this.tiles.values()) lights += l.length
    let poles = 0
    for (const m of this.meshes.values()) poles += m[0]?.count ?? 0
    return { lights, poles, pools: this.pools.count }
  }

  /** A lamp's head in the scene, for one of the kit's lamp positions. */
  private heads(l: StreetLight, out: number[], sizes: number[]) {
    const c = Math.cos(l.heading)
    const s = Math.sin(l.heading)
    const add = (lx: number, ly: number, lz: number) => {
      // Turned about +y by heading: +x goes to (cos, 0, -sin).
      out.push(l.x + lx * c + lz * s, l.y + ly, l.z - lx * s + lz * c)
      sizes.push(GLOW_M[l.kind])
    }
    if (l.kind === 'mast') for (const [x, y, z] of this.kit.kit.pieces['high-mast'].lamps) add(x, z, -y)
    else for (const [x, z] of this.kit.kit.pieces[l.kind === 'single' ? 'pole-single' : 'pole-double'].lamps) add(x, z, 0)
  }

  private instanced(kind: StreetLightKind, n: number): InstancedMesh[] {
    let list = this.meshes.get(kind)
    if (list && list[0].instanceMatrix.count >= n) return list
    list?.forEach((m) => {
      this.group.remove(m)
      m.dispose()
    })
    const cap = Math.max(64, Math.ceil(n * 1.5))
    list = this.kit.pieces.get(kind)!.map((p) => {
      const lamp = p.material.name === 'lamp'
      const m = new InstancedMesh(p.geometry, lamp ? this.lampMaterial : p.material, cap)
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.userData.own = p.own
      m.castShadow = false
      m.receiveShadow = !lamp
      m.frustumCulled = false
      this.group.add(m)
      return m
    })
    this.meshes.set(kind, list)
    return list
  }

  private refill(x: number, z: number) {
    const near = new Map<StreetLightKind, StreetLight[]>([
      ['single', []],
      ['double', []],
      ['mast', []],
    ])
    const heads: number[] = []
    const sizes: number[] = []
    const pools: StreetLight[] = []
    for (const list of this.tiles.values())
      for (const l of list) {
        this.heads(l, heads, sizes)
        const d = Math.hypot(l.x - x, l.z - z)
        if (d < POLE_M) near.get(l.kind)!.push(l)
        if (d < POOL_M) pools.push(l)
      }
    const m4 = new Matrix4()
    const q = new Quaternion()
    const one = new Vector3(1, 1, 1)
    const p = new Vector3()
    for (const [kind, list] of near) {
      const meshes = this.instanced(kind, list.length)
      for (const mesh of meshes) {
        const own = mesh.userData.own as Matrix4
        list.forEach((l, i) => {
          m4.compose(p.set(l.x, l.y, l.z), q.setFromAxisAngle(UP, l.heading), one)
          mesh.setMatrixAt(i, m4.multiply(own))
        })
        mesh.count = list.length
        mesh.instanceMatrix.needsUpdate = true
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(heads), 3))
    g.setAttribute('size', new BufferAttribute(new Float32Array(sizes), 1))
    this.glow.geometry.dispose()
    this.glow.geometry = g
    if (this.pools.instanceMatrix.count < pools.length) {
      this.group.remove(this.pools)
      this.pools.dispose()
      this.pools = new InstancedMesh(this.pools.geometry, this.poolMat, Math.ceil(pools.length * 1.5))
      this.pools.frustumCulled = false
      this.pools.renderOrder = 1
      this.pools.visible = this.night > 0
      this.group.add(this.pools)
    }
    pools.forEach((l, i) => {
      // Under the lamp's head, a little out over the road for a pole.
      const reach = l.kind === 'single' ? 2 : 0
      const r = POOL_R[l.kind]
      m4.compose(p.set(l.x + Math.cos(l.heading) * reach, l.y + POOL_LIFT_M, l.z - Math.sin(l.heading) * reach), q.identity(), new Vector3(r, 1, r))
      this.pools.setMatrixAt(i, m4)
    })
    this.pools.count = pools.length
    this.pools.instanceMatrix.needsUpdate = true
    // The wet road's streaks, from each pool's middle within STREAK_M.
    const wetNear = pools.filter((l) => Math.hypot(l.x - x, l.z - z) < STREAK_M)
    if (this.streakWidth.count < wetNear.length) {
      this.streaks.geometry.dispose()
      this.streaks.geometry = this.streakGeometry(Math.ceil(wetNear.length * 1.5))
    }
    const sg = this.streaks.geometry
    wetNear.forEach((l, i) => {
      const reach = l.kind === 'single' ? 2 : 0
      this.streakLamp.setXYZW(i, l.x + Math.cos(l.heading) * reach, l.y + POOL_LIFT_M, l.z - Math.sin(l.heading) * reach, HEAD_M[l.kind])
      this.streakWidth.setX(i, STREAK_W[l.kind])
    })
    this.streakLamp.needsUpdate = true
    this.streakWidth.needsUpdate = true
    sg.instanceCount = wetNear.length
  }

  /** Each frame: refill near the camera when it has moved or the tiles changed, and light the lamps by the night (0 day … 1 night). */
  update(camera: Vector3, night: number, pixelScale: number) {
    const now = performance.now() / 1000
    if ((this.dirty && now - this.lastRefill > TAKE_IN_S) || Math.hypot(camera.x - this.at.x, camera.z - this.at.z) > REFILL_M) {
      this.dirty = false
      this.lastRefill = now
      this.at.copy(camera)
      this.refill(camera.x, camera.z)
    }
    this.glowMat.uniforms.uScale.value = pixelScale
    const on = MathUtils.clamp((night - 0.03) / 0.3, 0, 1)
    const streak = on * surfaceWetness.wet * STREAK_STRENGTH
    this.streaks.material.uniforms.uStrength.value = streak
    this.streaks.visible = streak > 0
    if (on === this.night) return
    this.night = on
    this.lampMaterial.color.copy(LAMP_OFF).lerp(LAMP_ON, on).multiplyScalar(1 + on * 1.5)
    this.glowMat.uniforms.uNight.value = on
    this.poolMat.opacity = on * 0.6
    this.glow.visible = on > 0
    this.pools.visible = on > 0
  }

  dispose() {
    for (const list of this.meshes.values()) list.forEach((m) => m.dispose())
    this.glow.geometry.dispose()
    this.glowMat.dispose()
    this.poolMat.dispose()
    this.streaks.geometry.dispose()
    this.streaks.material.dispose()
    this.lampMaterial.dispose()
  }
}
