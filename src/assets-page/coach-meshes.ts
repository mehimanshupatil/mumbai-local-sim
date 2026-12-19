/**
 * Our coach models put together as the Fleet does (coach-fleet.ts): each part
 * as an instanced mesh carrying its coaches' door styles and which one leads,
 * so a coach on this page is drawn exactly as in the sim.
 */
import { InstancedBufferAttribute, InstancedMesh, Matrix4 } from 'three'
import { DOOR_STYLES_ATTRIBUTE, LEAD_ATTRIBUTE } from '../scene/coach-livery'
import type { CoachModel, CoachPartName } from '../scene/coach-model'

export interface Placement {
  matrix: Matrix4
  doorStyles: readonly number[]
  lead: number
}

export function coachMeshes(model: CoachModel, parts: CoachPartName[], at: Placement[]): InstancedMesh[] {
  const n = at.length
  const styles = new InstancedBufferAttribute(new Float32Array(n * 4), 4)
  const lead = new InstancedBufferAttribute(new Float32Array(n), 1)
  at.forEach((p, i) => {
    styles.setXYZW(i, p.doorStyles[0] ?? 0, p.doorStyles[1] ?? 0, p.doorStyles[2] ?? 0, p.doorStyles[3] ?? 0)
    lead.setX(i, p.lead)
  })
  const meshes: InstancedMesh[] = []
  for (const part of parts)
    for (const piece of model.parts.get(part) ?? []) {
      const geometry = piece.geometry.clone()
      geometry.setAttribute(DOOR_STYLES_ATTRIBUTE, styles)
      geometry.setAttribute(LEAD_ATTRIBUTE, lead)
      const mesh = new InstancedMesh(geometry, piece.material, n)
      at.forEach((p, i) => mesh.setMatrixAt(i, p.matrix))
      mesh.computeBoundingSphere()
      mesh.computeBoundingBox()
      meshes.push(mesh)
    }
  return meshes
}
