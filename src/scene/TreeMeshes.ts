/**
 * Draws the city's trees (#197) for City.tsx, from our own kit (pnpm bake:flora):
 * each species near (leaf cards on one atlas) within NEAR_M of the camera, far
 * (a few canopy blobs in the species' own green) out to FAR_M, one instanced
 * mesh per species, distance and part, refilled as the camera moves. The leaves
 * are alpha-tested, their alpha sharpened and kept from thinning out in the
 * smaller mips, so a canopy stays a canopy as it shrinks; and they sway a
 * little in the wind.
 */
import {
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  type Mesh,
  MeshLambertMaterial,
  type MeshStandardMaterial,
  NoColorSpace,
  Quaternion,
  type Texture,
  TextureLoader,
  Vector3,
  MathUtils,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { TREE_KINDS, type Tree } from './tree-layout'
import { weatherSurface } from './surface-weather'

const base = `${import.meta.env.BASE_URL}models/flora/`
/** Near trees (leaf cards) within this of the camera, far ones (blobs) out to FAR_M; refilled once it has moved REFILL_M. */
const NEAR_M = 160
const FAR_M = 1100
const REFILL_M = 40
/** New tiles' trees are taken in at most this often, seconds, while the city fills in. */
const TAKE_IN_S = 0.5
/** How far a leaf sways at the top of a tree, metres. */
const SWAY_M = 0.08

interface KitInfo {
  species: Record<string, { height: number; reach: number; canopy: string }>
}
interface Part {
  geometry: Mesh['geometry']
  material: MeshLambertMaterial
  own: Matrix4
}
export interface TreeKit {
  info: KitInfo
  /** Per species: its near parts, and its far ones. */
  near: Part[][]
  far: Part[][]
}

/** A hex colour's values taken as they are, as the city's colours are. */
const raw = (hex: string) => new Color().setRGB(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255)

// Lambert, not Standard: a leaf is matt, and with thousands of cards overlapping
// near the camera the cheaper lighting is what keeps a mangrove swamp in budget.
function leavesMaterial(atlas: Texture, time: { value: number }): MeshLambertMaterial {
  const m = weatherSurface(new MeshLambertMaterial({ map: atlas, alphaTest: 0.5, side: DoubleSide }), 'leaf')
  m.name = 'leaves'
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          // Swaying with the height up the tree, each tree in its own time.
          vec3 at = vec3(instanceMatrix[3]);
          // The kit is y up (glTF): sway across, more the higher up.
          float h = max(transformed.y, 0.0);
          float w = sin(uTime * 1.3 + at.x * 0.11 + at.z * 0.07 + transformed.x * 0.4) + 0.5 * sin(uTime * 2.7 + transformed.z * 0.9);
          transformed.xz += vec2(w, w * 0.6) * ${SWAY_M.toFixed(3)} * h / 10.0;
        }`,
      )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      /* glsl */ `{
        // Coverage kept as the atlas's mips average the leaves with the gaps between them, then sharpened to a pixel.
        vec2 texel = vMapUv * vec2(textureSize(map, 0));
        float lod = max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
        diffuseColor.a *= 1.0 + lod * 0.28;
        diffuseColor.a = (diffuseColor.a - alphaTest) / max(fwidth(diffuseColor.a), 1e-4) + 0.5;
        if (diffuseColor.a < 0.5) discard;
      }`,
    )
  }
  m.customProgramCacheKey = () => 'tree-leaves'
  return m
}

/** The leaves' wind time, one for every TreeMeshes. */
export const TREE_TIME = { value: 0 }
let kitLoad: Promise<TreeKit> | null = null

/** The kit, loaded once for everyone (the city's trees, the mangroves). */
export function loadTreeKit(): Promise<TreeKit> {
  kitLoad ??= loadKit(TREE_TIME).catch((e) => {
    kitLoad = null
    throw e
  })
  return kitLoad
}

async function loadKit(time: { value: number }): Promise<TreeKit> {
  const r = await fetch(base + 'kit.json')
  if (!r.ok) throw new Error(`kit.json: ${r.status}`)
  const info = (await r.json()) as KitInfo
  const atlas = await new TextureLoader().loadAsync(base + 'leaves.webp')
  atlas.colorSpace = NoColorSpace
  atlas.minFilter = LinearMipmapLinearFilter
  atlas.anisotropy = 4
  atlas.flipY = false
  const leaves = leavesMaterial(atlas, time)
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const parts = async (file: string, canopy: string): Promise<Part[]> => {
    const gltf = await loader.loadAsync(base + file)
    gltf.scene.updateMatrixWorld(true)
    const out: Part[] = []
    gltf.scene.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const src = mesh.material as MeshStandardMaterial
      let material: MeshLambertMaterial
      if (src.name === 'leaves') material = leaves
      else if (src.name.startsWith('canopy')) material = weatherSurface(new MeshLambertMaterial({ color: raw(canopy) }), 'leaf')
      else {
        // Bark: the kit's colour, taken as the city's colours are.
        material = new MeshLambertMaterial({ color: src.color.clone().convertLinearToSRGB() })
      }
      out.push({ geometry: mesh.geometry, material, own: mesh.matrixWorld.clone() })
    })
    return out
  }
  const near: Part[][] = []
  const far: Part[][] = []
  await Promise.all(
    TREE_KINDS.map(async (k, i) => {
      const canopy = info.species[k]?.canopy ?? '4a6e30'
      ;[near[i], far[i]] = await Promise.all([parts(`${k}.glb`, canopy), parts(`${k}-far.glb`, canopy)])
    }),
  )
  return { info, near, far }
}

export class TreeMeshes {
  readonly group = new Group()
  private tiles = new Map<string, Tree[]>()
  private dirty = false
  private lastRefill = -Infinity
  private at = new Vector3(Infinity, 0, Infinity)
  private meshes = new Map<string, InstancedMesh[]>()
  private readonly kit: TreeKit
  /** Near trees within this of the camera, far ones out to `far`. */
  private readonly near: number
  private readonly far: number
  /** Over this last stretch of `near` the trees shrink to `sink` of their size (into a canopy round them), so the edge of the near trees doesn't show. */
  private readonly fade: number
  private readonly sink: number

  constructor(kit: TreeKit, near = NEAR_M, far = FAR_M, fade = 0, sink = 1) {
    this.kit = kit
    this.near = near
    this.far = far
    this.fade = fade
    this.sink = sink
  }

  set(key: string, trees: Tree[]) {
    this.tiles.set(key, trees)
    this.dirty = true
  }

  remove(key: string) {
    if (this.tiles.delete(key)) this.dirty = true
  }

  has(key: string) {
    return this.tiles.has(key)
  }

  get count(): { trees: number; near: number; far: number } {
    let trees = 0
    for (const t of this.tiles.values()) trees += t.length
    let near = 0
    let far = 0
    for (const [k, list] of this.meshes) (k.endsWith('near') ? (n: number) => (near += n) : (n: number) => (far += n))(list[0]?.count ?? 0)
    return { trees, near, far }
  }

  private instanced(key: string, parts: Part[], n: number): InstancedMesh[] {
    let list = this.meshes.get(key)
    if (list && list[0] && list[0].instanceMatrix.count >= n) return list
    list?.forEach((m) => {
      this.group.remove(m)
      m.dispose()
    })
    const cap = Math.max(32, Math.ceil(n * 1.5))
    list = parts.map((p) => {
      const m = new InstancedMesh(p.geometry, p.material, cap)
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.userData.own = p.own
      m.frustumCulled = false
      m.receiveShadow = true
      this.group.add(m)
      return m
    })
    this.meshes.set(key, list)
    return list
  }

  private refill(x: number, z: number) {
    const near: Tree[][] = TREE_KINDS.map(() => [])
    const far: Tree[][] = TREE_KINDS.map(() => [])
    for (const list of this.tiles.values())
      for (const t of list) {
        const d = Math.hypot(t.x - x, t.z - z)
        if (d < this.near) near[t.kind].push(t)
        else if (d < this.far) far[t.kind].push(t)
      }
    const m4 = new Matrix4()
    const q = new Quaternion()
    const s = new Vector3()
    const p = new Vector3()
    const tint = new Color()
    const UP = new Vector3(0, 1, 0)
    for (const [lod, lists, kitParts] of [
      ['near', near, this.kit.near],
      ['far', far, this.kit.far],
    ] as const)
      lists.forEach((list, kind) => {
        const meshes = this.instanced(`${kind}-${lod}`, kitParts[kind], list.length)
        for (const mesh of meshes) {
          const own = mesh.userData.own as Matrix4
          list.forEach((t, i) => {
            let size = t.scale
            if (lod === 'near' && this.fade > 0) {
              const f = MathUtils.clamp((this.near - Math.hypot(t.x - x, t.z - z)) / this.fade, 0, 1)
              size *= this.sink + (1 - this.sink) * f
            }
            m4.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(UP, t.heading), s.setScalar(size))
            mesh.setMatrixAt(i, m4.multiply(own))
            mesh.setColorAt(i, tint.setScalar(t.tint))
          })
          mesh.count = list.length
          mesh.instanceMatrix.needsUpdate = true
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
        }
      })
  }

  /** Each frame: refill near the camera when it has moved or the tiles changed, and the wind's time. */
  update(camera: Vector3, seconds: number) {
    TREE_TIME.value = seconds
    const now = performance.now() / 1000
    if ((this.dirty && now - this.lastRefill > TAKE_IN_S) || Math.hypot(camera.x - this.at.x, camera.z - this.at.z) > REFILL_M) {
      this.dirty = false
      this.lastRefill = now
      this.at.copy(camera)
      this.refill(camera.x, camera.z)
    }
  }

  dispose() {
    // The geometries and materials are the kit's, shared: only the instanced meshes go.
    for (const list of this.meshes.values()) list.forEach((m) => m.dispose())
    this.meshes.clear()
  }
}
