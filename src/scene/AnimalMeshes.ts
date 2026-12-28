/**
 * The street animals drawn (#197): our own dog, cow and cat (`pnpm bake:fauna`),
 * standing and lying, one instanced mesh per kind and pose, near the camera
 * only. Each tinted to its coat; a walker's legs swung in the vertex shader by
 * its `aGait` (phase, stride), and every tail swaying a little. Placement and
 * walking in animal-layout.ts; City.tsx works out each tile's animals with its
 * trees and hands them here.
 */
import {
  Color,
  DynamicDrawUsage,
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
import { ANIMAL_KINDS, animalPose, COATS, type Animal } from './animal-layout'
import { meshGeometry } from './gltf-geometry'

const base = `${import.meta.env.BASE_URL}models/fauna/`
/** Drawn within DRAW_M of the camera (cats, being small, within half that). */
const DRAW_M = 170
/** How many of each kind and pose can be drawn at once. */
const MOST = 700

export type AnimalKit = Map<string, BufferGeometry>

export async function loadAnimalKit(): Promise<AnimalKit> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const names = ANIMAL_KINDS.flatMap((k) => [k, `${k}-lying`])
  const gltfs = await Promise.all(names.map((n) => loader.loadAsync(`${base}${n}.glb`)))
  const kit: AnimalKit = new Map()
  names.forEach((n, i) => kit.set(n, meshGeometry(gltfs[i].scene)))
  return kit
}

function animalMaterial(time: { value: number }): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aGait;\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        // uv.x: 0 body, 1 and 2 a diagonal pair of legs each, 3 the tail; 1 - uv.y where it swings from.
        float pivot = 1.0 - uv.y;
        if (uv.x > 0.5 && uv.x < 2.5) {
          float swing = sin(aGait.x) * (uv.x < 1.5 ? 1.0 : -1.0) * aGait.y * 0.45;
          transformed.x += swing * max(pivot - transformed.y, 0.0);
        } else if (uv.x > 2.5) {
          float far_ = abs(transformed.x - pivot);
          transformed.z += sin(uTime * (2.0 + aGait.z * 5.0) + aGait.z * 40.0) * far_ * 0.25;
        }`,
      )
  }
  m.customProgramCacheKey = () => 'street-animal'
  return m
}

const m4 = new Matrix4()
const pos = new Vector3()
const q = new Quaternion()
const UP = new Vector3(0, 1, 0)
const ONE = new Vector3(1, 1, 1)
const colour = new Color()

export class AnimalMeshes {
  readonly group = new Group()
  private tiles = new Map<string, Animal[]>()
  private meshes = new Map<string, { mesh: InstancedMesh; gait: InstancedBufferAttribute; n: number }>()
  private time = { value: 0 }
  private material: MeshLambertMaterial
  drawn = 0

  constructor(kit: AnimalKit) {
    this.group.name = 'street-animals'
    this.material = animalMaterial(this.time)
    for (const [name, geometry] of kit) {
      const g = geometry.clone()
      const gait = new InstancedBufferAttribute(new Float32Array(MOST * 3), 3).setUsage(DynamicDrawUsage)
      g.setAttribute('aGait', gait)
      const mesh = new InstancedMesh(g, this.material, MOST)
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.setColorAt(0, colour.set(1, 1, 1))
      mesh.instanceColor!.setUsage(DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.count = 0
      mesh.name = `animals:${name}`
      this.group.add(mesh)
      this.meshes.set(name, { mesh, gait, n: 0 })
    }
  }

  set(key: string, animals: Animal[]) {
    if (animals.length) this.tiles.set(key, animals)
    else this.tiles.delete(key)
  }
  remove(key: string) {
    this.tiles.delete(key)
  }
  get count() {
    let n = 0
    for (const a of this.tiles.values()) n += a.length
    return { animals: n, drawn: this.drawn }
  }
  /** Every animal worked out, to aim a camera at. */
  all(): Animal[] {
    return [...this.tiles.values()].flat()
  }

  update(camera: Vector3, t: number) {
    this.time.value = t
    for (const m of this.meshes.values()) m.n = 0
    const cx = camera.x
    const cz = camera.z
    for (const animals of this.tiles.values()) {
      for (const a of animals) {
        const kind = ANIMAL_KINDS[a.kind]
        const reach = kind === 'cat' ? DRAW_M / 2 : DRAW_M
        // A walker's stretch is at most 35 m, so its start says near enough.
        if (Math.abs(a.x - cx) > reach + 35 || Math.abs(a.z - cz) > reach + 35) continue
        const p = animalPose(a, t)
        if (Math.hypot(p.x - cx, p.z - cz) > reach) continue
        const m = this.meshes.get(a.pose === 'lie' ? `${kind}-lying` : kind)!
        if (m.n >= MOST) continue
        m4.compose(pos.set(p.x, p.y, p.z), q.setFromAxisAngle(UP, p.heading), ONE)
        m.mesh.setMatrixAt(m.n, m4)
        m.mesh.setColorAt(m.n, colour.set(`#${COATS[kind][a.coat]}`))
        m.gait.setXYZ(m.n, p.phase, p.stride, a.seed)
        m.n++
      }
    }
    this.drawn = 0
    for (const m of this.meshes.values()) {
      m.mesh.count = m.n
      this.drawn += m.n
      m.mesh.instanceMatrix.needsUpdate = true
      m.mesh.instanceColor!.needsUpdate = true
      m.gait.needsUpdate = true
    }
  }

  dispose() {
    for (const m of this.meshes.values()) m.mesh.geometry.dispose()
    this.material.dispose()
  }
}
