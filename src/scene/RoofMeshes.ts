/**
 * The city's roof tops drawn (#116): our own water tank, stair head and tower
 * head (`pnpm bake:rooftops`), one instanced mesh each, near the camera only.
 * A head's walls (uv.x 1) take its building's wall colour. The props stand
 * still, so the instances are refilled only when the camera has moved on or a
 * tile changed. Placement in rooftop-layout.ts; City.tsx works out each tile's
 * with its trees and hands them here.
 */
import { BufferAttribute, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3, type BufferGeometry } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { meshGeometry } from './gltf-geometry'
import { ROOF_PIECES, type RoofProp } from './rooftop-layout'

const base = `${import.meta.env.BASE_URL}models/rooftops/`
/** Drawn within this of the camera: a tank is small, a tower's head stands out far off. */
const DRAW_M = [700, 1200, 2200]
/** How many of each can be drawn at once. */
const MOST = [12000, 4000, 1500]
/** Refill the instances once the camera has moved this far. */
const REFILL_M = 40

export type RoofKit = BufferGeometry[]

export async function loadRoofKit(): Promise<RoofKit> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const gltfs = await Promise.all(ROOF_PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)))
  return gltfs.map((g) => {
    const geometry = meshGeometry(g.scene)
    // Its role (uv.x) as an attribute of its own: Lambert with no map declares no uv.
    const uv = geometry.getAttribute('uv')
    const role = new Float32Array(uv.count)
    for (let i = 0; i < uv.count; i++) role[i] = uv.getX(i)
    geometry.setAttribute('aRole', new BufferAttribute(role, 1))
    return geometry
  })
}

function roofMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true })
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRole;')
      // Only a wall (role 1) takes its building's colour.
      .replace('vColor.xyz *= instanceColor.xyz;', 'vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, step(0.5, aRole));')
  }
  m.customProgramCacheKey = () => 'roof-tops'
  return m
}

const m4 = new Matrix4()
const pos = new Vector3()
const q = new Quaternion()
const UP = new Vector3(0, 1, 0)
const ONE = new Vector3(1, 1, 1)
const colour = new Color()

export class RoofMeshes {
  readonly group = new Group()
  private tiles = new Map<string, RoofProp[]>()
  private meshes: InstancedMesh[]
  private material = roofMaterial()
  private at = new Vector3(Infinity, 0, Infinity)
  private dirty = true
  drawn = [0, 0, 0]

  constructor(kit: RoofKit) {
    this.group.name = 'roof-tops'
    this.meshes = kit.map((geometry, i) => {
      const mesh = new InstancedMesh(geometry, this.material, MOST[i])
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.setColorAt(0, colour.set(1, 1, 1))
      mesh.instanceColor!.setUsage(DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.count = 0
      mesh.name = `roof:${ROOF_PIECES[i]}`
      this.group.add(mesh)
      return mesh
    })
  }

  set(key: string, props: RoofProp[]) {
    if (props.length) this.tiles.set(key, props)
    else this.tiles.delete(key)
    this.dirty = true
  }
  remove(key: string) {
    if (this.tiles.delete(key)) this.dirty = true
  }
  get count() {
    let n = 0
    for (const p of this.tiles.values()) n += p.length
    return { props: n, drawn: Object.fromEntries(ROOF_PIECES.map((p, i) => [p, this.drawn[i]])) }
  }

  update(camera: Vector3) {
    if (!this.dirty && Math.hypot(camera.x - this.at.x, camera.z - this.at.z) < REFILL_M) return
    this.dirty = false
    this.at.copy(camera)
    const n = [0, 0, 0]
    const reach = Math.max(...DRAW_M)
    for (const props of this.tiles.values()) {
      for (const p of props) {
        const dx = p.x - camera.x
        const dz = p.z - camera.z
        if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue
        const i = p.piece
        if (n[i] >= MOST[i] || dx * dx + dz * dz > DRAW_M[i] * DRAW_M[i]) continue
        m4.compose(pos.set(p.x, p.y, p.z), q.setFromAxisAngle(UP, p.yaw), ONE)
        this.meshes[i].setMatrixAt(n[i], m4)
        this.meshes[i].setColorAt(n[i], colour.setRGB(p.tint[0], p.tint[1], p.tint[2]))
        n[i]++
      }
    }
    this.meshes.forEach((mesh, i) => {
      mesh.count = n[i]
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor!.needsUpdate = true
    })
    this.drawn = n
  }

  dispose() {
    for (const m of this.meshes) m.geometry.dispose()
    this.material.dispose()
  }
}
