/**
 * Every train's headlamps at night as a beam on the track ahead of its leading cab: an additive
 * quad lying on the rails, brightest just ahead and fading out (`beamTexture`, the road
 * traffic's), not a real light. The followed train carries a real one (`Headlight.tsx`), so
 * Fleet leaves it out here.
 */
import { AdditiveBlending, Color, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three'
import { beamTexture } from './beam-texture'
import { towardCamera } from './view-bias'

/** How far ahead of the cab the beam reaches and how wide it spreads, metres. */
export const TRAIN_BEAM_M: [number, number] = [70, 7]
/** It lies this far over the rail head, and starts this far back under the cab's nose. */
const LIFT_M = 0.15
const BACK_M = 1
/** The lamps' colour, a cool white. */
const COLOUR = new Color(0.95, 0.97, 1)

export class TrainBeams {
  readonly mesh: InstancedMesh
  private material = towardCamera(
    new MeshBasicMaterial({
      map: beamTexture(),
      color: COLOUR,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    }),
    0.006,
  )
  private n = 0
  private m4 = new Matrix4()
  private q = new Quaternion()
  private p = new Vector3()
  private s = new Vector3(TRAIN_BEAM_M[0], 1, TRAIN_BEAM_M[1])
  private up = new Vector3(0, 1, 0)

  constructor(most: number) {
    // A unit beam lying flat: from the cab (x 0) forward to x 1, 1 wide.
    const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0)
    this.mesh = new InstancedMesh(plane, this.material, most)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
    this.mesh.count = 0
    this.mesh.name = 'train-beams'
  }

  begin() {
    this.n = 0
  }

  /** A beam from the cab's nose at (x, z), rail height y, heading along (dx, dz) (unit). */
  add(x: number, y: number, z: number, dx: number, dz: number) {
    if (this.n >= this.mesh.instanceMatrix.count) return
    this.q.setFromAxisAngle(this.up, Math.atan2(-dz, dx))
    this.p.set(x - dx * BACK_M, y + LIFT_M, z - dz * BACK_M)
    this.m4.compose(this.p, this.q, this.s)
    this.mesh.setMatrixAt(this.n++, this.m4)
  }

  /** Show them by the night (0 day … 1 night). */
  end(night: number) {
    const on = Math.min(1, Math.max(0, (night - 0.05) / 0.3))
    this.material.opacity = on * 0.35
    this.mesh.count = on > 0 ? this.n : 0
    this.mesh.instanceMatrix.needsUpdate = true
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.material.map?.dispose()
    this.material.dispose()
  }
}
