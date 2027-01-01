/**
 * Our coach as the sim uses it: a type's model (public/models/coach-<type>.glb, baked
 * by `pnpm bake:coach`) and its texture set, as parts the Fleet can instance and show
 * or hide per coach. Each part is a list of pieces, one per material, every piece's
 * geometry in the coach's own frame (metres, Y up, rail at 0, the cab end toward +Z),
 * with the meshopt quantization undone, so a coach's pose is its instance matrix alone.
 */
import {
  BufferAttribute,
  type BufferGeometry,
  type Material,
  type Matrix4,
  type Mesh,
  type Object3D,
  type PerspectiveCamera,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import {
  buildLiveryMaterial,
  type CoachTextures,
  type LiveryColours,
  loadCoachTextures,
  NON_AC,
  saloonLight,
  simMaterials,
} from './coach-livery'

/** The coach types the Rake Plan uses, and C-plain: a C inside the Rake, with no cab. */
/** The coach of a non-AC Rake: A trailer, B motor coach, C cab coach, C-plain a C inside the Rake. */
export type BaseCoachType = 'A' | 'B' | 'C' | 'C-plain'
/** A model the sim loads: a base coach, or its AC twin (#57: closed sliding doors, sealed windows, roof AC units). */
export type CoachModelType = BaseCoachType | `${BaseCoachType}-ac`
export const BASE_COACH_TYPES: readonly BaseCoachType[] = ['A', 'B', 'C', 'C-plain']
export const COACH_TYPES: readonly CoachModelType[] = [...BASE_COACH_TYPES, ...BASE_COACH_TYPES.map((t) => `${t}-ac` as const)]
/** The base coach a model is built on. */
export const baseOf = (t: CoachModelType): BaseCoachType => t.replace(/-ac$/, '') as BaseCoachType

/** The model's parts, as sim_export.py names them. */
export type CoachPartName =
  | 'shell'
  | 'interior'
  | 'roof'
  | 'underframe'
  | 'pantograph'
  | 'cab'
  | 'cab_door'
  | 'ads'
  | 'display_left'
  | 'display_right'
  | 'far'
  | EndPart
  | CabLivePart

/**
 * An AC coach's ends that can face another, built both ways (coach.py): open through its
 * bellows, or shut like a non-AC coach's where it meets a motor coach's closed end; `neg`
 * is the model's +Z end, `pos` its −Z end (Blender's y, which the glTF export turns round).
 */
export type EndPart = 'end_open_pos' | 'end_open_neg' | 'end_shut_pos' | 'end_shut_neg'

/** The cab's controls the sim moves in the followed Rake's leading cab (#131): drawn there only. */
export type CabLivePart = 'cab_speed' | 'cab_pressure' | 'cab_controller' | 'cab_brake'
export const CAB_LIVE_PARTS: readonly CabLivePart[] = ['cab_speed', 'cab_pressure', 'cab_controller', 'cab_brake']
/** The cab part's materials that are inside the cab (cab.py), lit by its lamp after dark. */
const CAB_INSIDE = /^(interior|floor_tread|cab_desk|cab_fascia|cab_wing|cab_btn_.*|cab_gauge|cab_seat)$/

/** Where each live control turns, in the coach's frame (cab.py writes it as cab-live.json). */
export type CabLive = Partial<Record<CabLivePart, { pivot: [number, number, number]; axis: [number, number, number] }>>

export interface CoachPiece {
  geometry: BufferGeometry
  material: Material
}

export interface CoachModel {
  type: CoachModelType
  parts: Map<CoachPartName, CoachPiece[]>
  /** The driver's eye in an end cab coach, in the coach's frame. */
  cabCamera: Matrix4 | null
  /** The cab camera's vertical field of view, degrees. */
  cabFovDeg: number | null
  textures: CoachTextures
  livery: Material
  /** An end cab coach's live controls: where each turns. */
  live: CabLive | null
}

/** Plain float attributes: quantized ones cannot take the node's transform. */
function dequantize(geometry: BufferGeometry): BufferGeometry {
  const g = geometry.clone()
  for (const [name, attr] of Object.entries(g.attributes)) {
    if (attr instanceof BufferAttribute && attr.array instanceof Float32Array && !attr.normalized) continue
    const n = attr.count * attr.itemSize
    const out = new Float32Array(n)
    for (let i = 0; i < attr.count; i++) for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c)
    g.setAttribute(name, new BufferAttribute(out, attr.itemSize))
  }
  return g
}

export async function loadCoachModel(type: CoachModelType, colours: LiveryColours = NON_AC): Promise<CoachModel> {
  const base = `${import.meta.env.BASE_URL}models/coach-${type}`
  const [gltf, textures] = await Promise.all([
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${base}.glb`),
    loadCoachTextures(`${base}/`),
  ])
  const livery = buildLiveryMaterial(textures, colours)
  const swap = simMaterials(textures, livery)
  const root = gltf.scene
  root.updateMatrixWorld(true)
  const parts = new Map<CoachPartName, CoachPiece[]>()
  let cabCamera: Matrix4 | null = null
  let cabFovDeg: number | null = null
  // A part is a node directly under the scene; the loader splits it into a mesh per material.
  for (const node of root.children) {
    if (node.name === 'cab_camera') {
      cabCamera = node.matrixWorld.clone()
      node.traverse((o) => {
        if ((o as PerspectiveCamera).isPerspectiveCamera) cabFovDeg = (o as PerspectiveCamera).fov
      })
      continue
    }
    const pieces: CoachPiece[] = []
    node.traverse((o: Object3D) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const geometry = dequantize(mesh.geometry).applyMatrix4(mesh.matrixWorld)
      geometry.computeBoundingSphere()
      const material = swap(mesh.material as Material)
      // The saloon is lit after dark; afar, its windows; and an AC coach's sealed
      // glass, which hides its saloon, near and far alike (coach-livery.ts).
      const lit =
        node.name === 'interior' ||
        (node.name === 'cab' && (material.name === 'cab_screen' || material.name === 'cab_readout')) ||
        (node.name === 'far' && material.name === 'far_window') ||
        ((node.name === 'shell' || node.name === 'far') && material.name === 'glass')
      // The cab's inside (its lining, desk, seat, floor and controls) has a dim lamp of its own;
      // the nose, glass and lamps outside stay as they are.
      const cabInside =
        !lit &&
        ((node.name === 'cab' && CAB_INSIDE.test(material.name)) || (CAB_LIVE_PARTS as readonly string[]).includes(node.name))
      pieces.push({ geometry, material: lit ? saloonLight(material) : cabInside ? saloonLight(material, 'cab') : material })
    })
    if (pieces.length) parts.set(node.name as CoachPartName, pieces)
  }
  const live = parts.has('cab') ? await loadCabLive(`${base}/cab-live.json`) : null
  return { type, parts, cabCamera, cabFovDeg, textures, livery, live }
}

async function loadCabLive(url: string): Promise<CabLive | null> {
  try {
    const r = await fetch(url)
    return r.ok ? ((await r.json()) as CabLive) : null
  } catch {
    return null
  }
}
