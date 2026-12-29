/**
 * Our coach models put together as the Fleet does (coach-fleet.ts): each part
 * as an instanced mesh carrying its coaches' door styles and which one leads,
 * so a coach on this page is drawn exactly as in the sim.
 */
import { InstancedBufferAttribute, InstancedMesh, Matrix4 } from 'three'
import { AC_ATTRIBUTE, DOOR_STYLES_ATTRIBUTE, LEAD_ATTRIBUTE } from '../scene/coach-livery'
import type { CoachModel, CoachPartName } from '../scene/coach-model'
import { COLLAPSED, partShown } from '../scene/coach-fleet'

export interface Placement {
  matrix: Matrix4
  doorStyles: readonly number[]
  lead: number
  /** 1 draws it in the AC colours. */
  ac?: number
  /** Its shut ends (rake-coaches.ts `shutEnds`); none, both ends open, when left out. */
  shutEnds?: number
}

export function coachMeshes(model: CoachModel, parts: CoachPartName[], at: Placement[]): InstancedMesh[] {
  const n = at.length
  const styles = new InstancedBufferAttribute(new Float32Array(n * 4), 4)
  const lead = new InstancedBufferAttribute(new Float32Array(n), 1)
  const ac = new InstancedBufferAttribute(new Float32Array(n), 1)
  at.forEach((p, i) => {
    ac.setX(i, p.ac ?? 0)
    styles.setXYZW(i, p.doorStyles[0] ?? 0, p.doorStyles[1] ?? 0, p.doorStyles[2] ?? 0, p.doorStyles[3] ?? 0)
    lead.setX(i, p.lead)
  })
  const meshes: InstancedMesh[] = []
  for (const part of parts)
    for (const piece of model.parts.get(part) ?? []) {
      const geometry = piece.geometry.clone()
      geometry.setAttribute(DOOR_STYLES_ATTRIBUTE, styles)
      geometry.setAttribute(LEAD_ATTRIBUTE, lead)
      geometry.setAttribute(AC_ATTRIBUTE, ac)
      const mesh = new InstancedMesh(geometry, piece.material, n)
      at.forEach((p, i) => mesh.setMatrixAt(i, partShown(part, p.shutEnds ?? 0) ? p.matrix : COLLAPSED))
      mesh.computeBoundingSphere()
      mesh.computeBoundingBox()
      meshes.push(mesh)
    }
  return meshes
}
