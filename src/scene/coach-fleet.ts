/**
 * Every coach of every Rake, drawn as instances of our coach models (coach-model.ts):
 * one InstancedMesh per piece of each part, in four tiers by distance from the camera.
 * Near coaches show the whole outside; the nearest also their saloon; the next the light
 * `far` version; beyond BOX_M, where a coach is a few pixels, a box in its colours.
 * Fleet.tsx poses the coaches and hands each one here, every frame.
 */
import {
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Sphere,
  type Camera,
  type Material,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { DISPLAY_ATTRIBUTE, type DisplayAtlas } from './coach-displays'
import { AC_ATTRIBUTE, DOOR_STYLES_ATTRIBUTE, LEAD_ATTRIBUTE } from './coach-livery'
import type { CoachModel, CoachModelType, CoachPartName } from './coach-model'
import { COACH_EXTENT } from './rake-coaches'

/** Past this a coach is drawn in its light version. */
export const NEAR_M = 450
/** Within this a coach's saloon is drawn too: close enough to see through its windows. */
export const INTERIOR_M = 90
/** Past this a coach is a few pixels long, and drawn as a box (ADR 0005: the rake markers say where it is). */
export const BOX_M = 1500

type Tier = 'near' | 'interior' | 'far' | 'box'
export const TIER_PARTS: Record<Exclude<Tier, 'box'>, CoachPartName[]> = {
  near: ['shell', 'roof', 'underframe', 'pantograph', 'cab', 'cab_door', 'display_left', 'display_right', 'ads'],
  interior: ['interior'],
  far: ['far'],
}
/** The parts a click is tested against: the body, in any version. */
const PICKED: string[] = ['shell', 'far', 'box']
/** Every instanced mesh here moves every frame; one sphere holding the whole corridor saves recomputing it per frame (three.js sorts and raycasts by it). */
const EVERYWHERE = new Sphere(new Vector3(), 1e6)

/** A coach as a box in its colours, seen from kilometres off: underframe, body, roof. */
function boxCoach(minZ: number, maxZ: number): BufferGeometry {
  const slab = (y0: number, y1: number, w: number, hex: number) => {
    const g = new BoxGeometry(w, y1 - y0, maxZ - minZ).toNonIndexed()
    g.translate(0, (y0 + y1) / 2, (minZ + maxZ) / 2)
    g.deleteAttribute('uv')
    const c = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]
    g.setAttribute('color', new Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => c).flat(), 3))
    return g
  }
  return mergeGeometries([slab(0.45, 1.0, 2.9, 0x2c2a28), slab(1.0, 3.62, 3.66, 0xd8d2be), slab(3.62, 4.05, 3.4, 0x8a8c8f)])
}
const boxMaterial = new MeshLambertMaterial({ vertexColors: true })
/** Coaches a tier can hold beyond the far one, which holds every Rake's. */
const CAPACITY: Record<'near' | 'interior', number> = { near: 160, interior: 48 }
/** Half a coach's length and a little: the sphere a coach is culled by. */
const COACH_RADIUS_M = 13.5

const noRaycast = () => {}

/** One tier of one coach type: its instanced pieces and who stands in each slot. */
class TierDraw {
  readonly meshes: InstancedMesh[] = []
  readonly rakeIds: string[] = []
  private readonly styles: InstancedBufferAttribute
  private readonly lead: InstancedBufferAttribute
  private readonly ac: InstancedBufferAttribute
  private readonly display: InstancedBufferAttribute
  count = 0

  constructor(
    pieces: { part: string; geometry: BufferGeometry; material: Material }[],
    readonly capacity: number,
    displays: DisplayAtlas | null,
  ) {
    this.styles = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    this.lead = new InstancedBufferAttribute(new Float32Array(capacity), 1)
    this.ac = new InstancedBufferAttribute(new Float32Array(capacity), 1)
    this.display = new InstancedBufferAttribute(new Float32Array(capacity), 1)
    {
      for (const { part, geometry, material: baked } of pieces) {
        geometry.setAttribute(DOOR_STYLES_ATTRIBUTE, this.styles)
        geometry.setAttribute(LEAD_ATTRIBUTE, this.lead)
        geometry.setAttribute(AC_ATTRIBUTE, this.ac)
        geometry.setAttribute(DISPLAY_ATTRIBUTE, this.display)
        const material =
          part === 'display_left' ? (displays?.left ?? baked) : part === 'display_right' ? (displays?.right ?? baked) : baked
        const mesh = new InstancedMesh(geometry, material, capacity)
        mesh.count = 0
        mesh.frustumCulled = false // every instance moves every frame; culled per coach below
        mesh.boundingSphere = EVERYWHERE
        mesh.userData = { tier: this, part }
        if (!PICKED.includes(part)) mesh.raycast = noRaycast
        this.meshes.push(mesh)
      }
    }
  }

  add(c: PlacedCoach): boolean {
    if (this.count >= this.capacity) return false
    const i = this.count++
    for (const mesh of this.meshes) mesh.setMatrixAt(i, c.matrix)
    const s = c.doorStyles
    this.styles.setXYZW(i, s[0], s[1], s[2], s[3])
    this.lead.setX(i, c.lead)
    this.ac.setX(i, c.ac)
    this.display.setX(i, c.display)
    this.rakeIds[i] = c.rakeId
    return true
  }

  finish(): void {
    // Upload only the slots in use, not the whole capacity.
    const upload = (a: InstancedBufferAttribute) => {
      a.clearUpdateRanges()
      if (!this.count) return
      a.addUpdateRange(0, this.count * a.itemSize)
      a.needsUpdate = true
    }
    for (const mesh of this.meshes) {
      mesh.count = this.count
      upload(mesh.instanceMatrix)
    }
    upload(this.styles)
    upload(this.lead)
    upload(this.ac)
    upload(this.display)
    this.rakeIds.length = this.count
  }
}

export interface PlacedCoach {
  type: CoachModelType
  /** The coach's pose: its model frame in the world. */
  matrix: Matrix4
  doorStyles: readonly number[]
  /** 1 on the cab coach leading its Rake. */
  lead: number
  /** 1 on an AC Rake's coaches: drawn in the AC colours. */
  ac: number
  /** The destination displays' cell in the DisplayAtlas. */
  display: number
  rakeId: string
}

export class CoachFleet {
  readonly group = new Group()
  private readonly tiers = new Map<CoachModelType, Record<Tier, TierDraw>>()
  private readonly shadow: InstancedMesh
  private readonly shadowCapacity: number
  private readonly frustum = new Frustum()
  private readonly sphere = new Sphere()
  private readonly cameraAt = new Vector3()
  private readonly shadowMatrix = new Matrix4()
  private readonly shadowLocal = new Map<CoachModelType, Matrix4>()
  private shadows = 0

  constructor(
    models: CoachModel[],
    capacityPerType: Record<CoachModelType, number>,
    private readonly displays: DisplayAtlas | null = null,
  ) {
    for (const model of models) {
      const cap = capacityPerType[model.type]
      const pieces = (parts: CoachPartName[]) =>
        parts.flatMap((part) => (model.parts.get(part) ?? []).map((p) => ({ part, geometry: p.geometry, material: p.material })))
      const { minZ, maxZ } = COACH_EXTENT[model.type]
      const tiers = {
        near: new TierDraw(pieces(TIER_PARTS.near), Math.min(CAPACITY.near, cap), displays),
        interior: new TierDraw(pieces(TIER_PARTS.interior), Math.min(CAPACITY.interior, cap), displays),
        far: new TierDraw(pieces(TIER_PARTS.far), cap, displays),
        box: new TierDraw([{ part: 'box', geometry: boxCoach(minZ, maxZ), material: boxMaterial }], cap, displays),
      }
      this.tiers.set(model.type, tiers)
      for (const tier of Object.values(tiers)) this.group.add(...tier.meshes)
      this.shadowLocal.set(
        model.type,
        new Matrix4().makeTranslation(0, 0.02, (minZ + maxZ) / 2).multiply(new Matrix4().makeScale(3.4, 1, maxZ - minZ)),
      )
    }
    // A soft dark patch on the ballast under each coach, to seat it there.
    this.shadowCapacity = Object.values(capacityPerType).reduce((a, b) => a + b, 0)
    const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    const shade = new MeshBasicMaterial({ color: '#111827', transparent: true, opacity: 0.39, depthWrite: false, side: DoubleSide })
    this.shadow = new InstancedMesh(plane, shade, this.shadowCapacity)
    this.shadow.frustumCulled = false
    this.shadow.renderOrder = -1
    this.shadow.raycast = noRaycast
    this.shadow.boundingSphere = EVERYWHERE
    this.group.add(this.shadow)
  }

  /** Ads shown or hidden on every coach. */
  set showAds(show: boolean) {
    for (const tiers of this.tiers.values())
      for (const mesh of tiers.near.meshes) if (mesh.userData.part === 'ads') mesh.visible = show
  }

  begin(camera: Camera): void {
    camera.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(
      this.shadowMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    camera.getWorldPosition(this.cameraAt)
    for (const tiers of this.tiers.values()) for (const tier of Object.values(tiers)) tier.count = 0
    this.shadows = 0
  }

  /** Draws one coach this frame, in the tier its distance calls for; off screen, not at all. */
  place(c: PlacedCoach): void {
    const tiers = this.tiers.get(c.type)
    if (!tiers) return
    this.sphere.center.setFromMatrixPosition(c.matrix)
    this.sphere.radius = COACH_RADIUS_M
    if (!this.frustum.intersectsSphere(this.sphere)) return
    const d = this.sphere.center.distanceTo(this.cameraAt)
    const near = d < NEAR_M && tiers.near.add(c)
    if (!near) (d < BOX_M ? tiers.far : tiers.box).add(c)
    if (near && d < INTERIOR_M) tiers.interior.add(c)
    if (this.shadows < this.shadowCapacity) {
      this.shadow.setMatrixAt(this.shadows++, this.shadowMatrix.multiplyMatrices(c.matrix, this.shadowLocal.get(c.type)!))
    }
  }

  end(): void {
    for (const tiers of this.tiers.values()) for (const tier of Object.values(tiers)) tier.finish()
    this.shadow.count = this.shadows
    this.shadow.instanceMatrix.clearUpdateRanges()
    if (this.shadows) {
      this.shadow.instanceMatrix.addUpdateRange(0, this.shadows * 16)
      this.shadow.instanceMatrix.needsUpdate = true
    }
  }

  /** The Service whose coach a click hit, from the hit mesh and instance. */
  static rakeAt(object: { userData: { tier?: TierDraw } }, instanceId: number | undefined): string | undefined {
    return instanceId === undefined ? undefined : object.userData.tier?.rakeIds[instanceId]
  }

  dispose(): void {
    this.displays?.dispose()
    this.group.traverse((o) => {
      const mesh = o as InstancedMesh
      if (!mesh.isInstancedMesh) return
      mesh.geometry.dispose()
      ;(mesh.material as Material).dispose()
      mesh.dispose()
    })
  }
}
