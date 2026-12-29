/**
 * The followed train's headlight: a real spot light from its leading cab's nose down
 * the track ahead, so from the cab (or riding alongside) the rails, ballast and
 * whatever stands by the line show in its beam at night. Only the followed Rake gets
 * one: a light per train would cost every lit material in the scene. It stays mounted
 * with its intensity at nothing when not wanted, since adding or removing a light
 * recompiles every material. Mounted after Fleet, which poses the followed Rake
 * (followed-rake.ts) earlier in the same frame.
 */
import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import { Matrix4, Object3D, SpotLight, Vector3, MathUtils } from 'three'
import { followedRake } from './followed-rake'

/** The lamps' height on the cab front, and how far ahead of the driver's eye they sit, metres. */
const LAMP_Y_M = 1.9
const LAMP_AHEAD_M = 1.2
/** Where the beam is aimed: down the track this far ahead, at rail height. */
const AIM_AHEAD_M = 150
/** The beam: its reach, half-angle and soft edge. */
const REACH_M = 420
const HALF_ANGLE = 0.26
const PENUMBRA = 0.6
/** Its strength at full night (three's physical units, candela-like with decay 1). */
const STRENGTH = 200

const eye = new Vector3()
const local = new Vector3()

export function Headlight({ night }: { night: number }) {
  const { light, target } = useMemo(() => {
    const light = new SpotLight(0xfff2dc, 0, REACH_M, HALF_ANGLE, PENUMBRA, 1)
    const target = new Object3D()
    light.target = target
    return { light, target }
  }, [])

  useFrame(() => {
    const coaches = followedRake.coaches
    const on = followedRake.id !== null && coaches.length > 0 ? MathUtils.clamp((night - 0.03) / 0.3, 0, 1) : 0
    light.intensity = STRENGTH * on
    if (!on) return
    // The leading coach is a cab coach, its cab at +Z of its own frame.
    const lead = followedRake.dirSign === 1 ? coaches[coaches.length - 1] : coaches[0]
    const cab: Matrix4 = lead.matrix
    const eyeZ = followedRake.cabCamera ? eye.setFromMatrixPosition(followedRake.cabCamera).z : 12.4
    light.position.copy(local.set(0, LAMP_Y_M, eyeZ + LAMP_AHEAD_M).applyMatrix4(cab))
    target.position.copy(local.set(0, 0.2, eyeZ + AIM_AHEAD_M).applyMatrix4(cab))
    target.updateMatrixWorld()
  })

  return (
    <>
      <primitive object={light} />
      <primitive object={target} />
    </>
  )
}
