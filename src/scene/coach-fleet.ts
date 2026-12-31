/**
 * Every coach of every Rake, drawn as instances of our coach models (coach-model.ts):
 * one InstancedMesh per piece of each part, in four tiers by distance from the camera.
 * Near coaches show the whole outside; the nearest also their saloon; the next the light
 * `far` version; beyond BOX_M, where a coach is a few pixels, a box in its colours.
 * Fleet.tsx poses the coaches and hands each one here, every frame.
 */
import { withTubeLight } from './tube-light'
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
import { AC_ATTRIBUTE, DOOR_STYLES_ATTRIBUTE, LAMP_UNIFORMS, LEAD_ATTRIBUTE } from './coach-livery'
import type { CoachModel, CoachModelType, CoachPartName } from './coach-model'
import { COACH_EXTENT } from './rake-coaches'

/** Past this a coach is drawn in its light version. */
export const NEAR_M = 450
/** Within this a coach's saloon is drawn too: close enough to see through its windows. */
export const INTERIOR_M = 90
/** Past this a coach is a few pixels long, and drawn as a box (ADR 0005: the rake markers say where it is). */
export const BOX_M = 1500

type Tier = 'near' | 'interior' | 'panes' | 'far' | 'box'
export const TIER_PARTS: Record<Exclude<Tier, 'box' | 'panes'>, CoachPartName[]> = {
  near: ['shell', 'roof', 'underframe', 'pantograph', 'cab', 'cab_door', 'display_left', 'display_right', 'ads', 'end_open_pos', 'end_open_neg', 'end_shut_pos', 'end_shut_neg'],
  interior: ['interior'],
  far: ['far'],
}
/** Whether an end part is drawn, from a coach's `shutEnds`: `neg` is its +Z end (1), `pos` its −Z end (2). */
const END_SHOWN: Partial<Record<CoachPartName, (shut: number) => boolean>> = {
  end_open_neg: (s) => !(s & 1),
  end_shut_neg: (s) => !!(s & 1),
  end_open_pos: (s) => !(s & 2),
  end_shut_pos: (s) => !!(s & 2),
}
/** An instance drawn as nothing: every vertex at the origin. */
export const COLLAPSED = new Matrix4().makeScale(0, 0, 0)
/** Whether a coach with these `shutEnds` shows `part`: an end part only its one way, every other part always. */
export const partShown = (part: CoachPartName, shutEnds: number) => END_SHOWN[part]?.(shutEnds) ?? true
/** The parts a click is tested against: the body, in any version. */
const PICKED: string[] = ['shell', 'far', 'box']
/** Every instanced mesh here moves every frame; one sphere holding the whole corridor saves recomputing it per frame (three.js sorts and raycasts by it). */
const EVERYWHERE = new Sphere(new Vector3(), 1e6)

/** The window panes' material name in a coach's far version: drawn over a near coach's openings at night when its saloon is not (the `panes` tier). */
const PANE_MATERIAL = 'far_window'
/** A coach as a box in its colours, seen from kilometres off: underframe, body, roof, and a band of windows, lit at night. */
function boxCoach(minZ: number, maxZ: number): BufferGeometry {
  const slab = (y0: number, y1: number, w: number, hex: number, glow = 0) => {
    const g = new BoxGeometry(w, y1 - y0, maxZ - minZ - (glow ? 1.2 : 0)).toNonIndexed()
    g.translate(0, (y0 + y1) / 2, (minZ + maxZ) / 2)
    g.deleteAttribute('uv')
    const c = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]
    const n = g.attributes.position.count
    g.setAttribute('color', new Float32BufferAttribute(Array.from({ length: n }, () => c).flat(), 3))
    g.setAttribute('aGlow', new Float32BufferAttribute(new Array(n).fill(glow), 1))
    return g
  }
  return mergeGeometries([
    slab(0.45, 1.0, 2.9, 0x2c2a28),
    slab(1.0, 3.62, 3.66, 0xd8d2be),
    slab(1.75, 2.6, 3.7, 0x2a2b2c, 1),
    slab(3.62, 4.05, 3.4, 0x8a8c8f),
  ])
}
const boxMaterial = new MeshLambertMaterial({ vertexColors: true })
boxMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uNight = LAMP_UNIFORMS.uNight
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uNight;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow * uNight * vec3(1.0, 0.86, 0.62) * 1.1;')
}
boxMaterial.customProgramCacheKey = () => 'coach-box-glow'
/** Coaches a tier can hold beyond the far one, which holds every Rake's. */
const CAPACITY: Record<'near' | 'interior', number> = { near: 160, interior: 48 }
/** Night enough for the saloons' lights to be on (LAMP_UNIFORMS.uNight). */
const LIT_FROM = 0.03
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
        // Lit by a Station's tubes at night while it stands at or runs past a platform (tube-light.ts);
        // the lit panes and the destination boards glow on their own.
        if (part !== 'panes' && !part.startsWith('display_')) withTubeLight(material, { trains: false })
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

  /** Adds a coach, its pose `matrix` given relative to the fleet's origin (see CoachFleet.begin). */
  add(c: PlacedCoach, matrix: Matrix4): boolean {
    if (this.count >= this.capacity) return false
    const i = this.count++
    for (const mesh of this.meshes) {
      // An end drawn open or shut (`END_SHOWN`); the other way it collapses to nothing.
      mesh.setMatrixAt(i, partShown(mesh.userData.part as CoachPartName, c.shutEnds) ? matrix : COLLAPSED)
    }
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
  /** Which of its ends are shut (rake-coaches.ts `shutEnds`: 1 its +Z end, 2 its −Z end). */
  shutEnds: number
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
  /** A coach's pose relative to the fleet's origin, reused per coach. */
  private readonly local = new Matrix4()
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
        // A near coach past INTERIOR_M shows its window openings empty: at night its far version's lit panes fill them.
        panes: new TierDraw(
          (model.parts.get('far') ?? []).filter((p) => p.material.name === PANE_MATERIAL).map((p) => ({ part: 'panes', geometry: p.geometry.clone(), material: p.material })),
          Math.min(CAPACITY.near, cap),
          displays,
        ),
        far: new TierDraw(pieces(TIER_PARTS.far), cap, displays),
        box: new TierDraw([{ part: 'box', geometry: boxCoach(minZ, maxZ), material: boxMaterial }], cap, displays),
      }
      this.tiers.set(model.type, tiers)
      for (const tier of Object.values(tiers)) if (tier.meshes.length) this.group.add(...tier.meshes)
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
    // A floating origin at the camera: the instance matrices hold each coach's pose relative
    // to it, so their translations stay small. Written whole (tens of km out), float32 kept
    // only 4-8 mm of them, and as a train moved its parts a few mm apart (the cab desk's
    // screen, 4 mm proud of its bezel) took turns in front. The group's own offset from the
    // camera is worked out in doubles on the CPU, so nothing is lost there.
    this.group.position.set(Math.round(this.cameraAt.x), Math.round(this.cameraAt.y), Math.round(this.cameraAt.z))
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
    const local = this.local.copy(c.matrix)
    const o = this.group.position
    local.elements[12] -= o.x
    local.elements[13] -= o.y
    local.elements[14] -= o.z
    const near = d < NEAR_M && tiers.near.add(c, local)
    if (!near) (d < BOX_M ? tiers.far : tiers.box).add(c, local)
    if (near && d < INTERIOR_M) tiers.interior.add(c, local)
    else if (near && LAMP_UNIFORMS.uNight.value > LIT_FROM) tiers.panes.add(c, local)
    if (this.shadows < this.shadowCapacity) {
      this.shadow.setMatrixAt(this.shadows++, this.shadowMatrix.multiplyMatrices(local, this.shadowLocal.get(c.type)!))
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
