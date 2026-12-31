/**
 * Distance haze. The corridor is 124 km long and gets looked at from 150 m
 * and from 190 km, so a fixed fog density can't work: tuned for the station
 * view it erases the whole map on the landing view, and tuned for the map it
 * does nothing up close. Density is therefore keyed to how far the camera is
 * from what it's orbiting — haze always starts to bite a couple of view
 * distances out, whatever the scale.
 *
 * The sea has its own fog (see WaterMaterial) because it's a raw
 * ShaderMaterial; both take their colour from daylight.skyColor, so land,
 * sea and sky stay one atmosphere.
 */
import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import type { FogExp2 } from 'three'

/**
 * Fog reaches ~50% opacity at ~3 view-distances out (f = 1 - exp(-(d*k)^2)),
 * which leaves the subject and its surroundings clear and hazes only what is
 * well behind them. Pushed much past this the ground around a station starts
 * washing out, which reads as a dirty lens rather than as distance.
 */
const FOG_K = 0.28
/**
 * Never so thin it does nothing, never so thick the subject fogs up. The
 * thickest, for a view down at the track, is what the cab ride shows: towers
 * a kilometre or two off already pale, half gone by three (about 15% at 1 km,
 * 75% at 3 km on a winter's day, `haze` 1.3).
 */
const MIN_DENSITY = 1.5e-6
const MAX_DENSITY = 3e-4

/** `haze` thickens it: 1 on a clear day, more in the monsoon's rain. */
export function Atmosphere({ color, haze = 1 }: { color: string; haze?: number }) {
  const fog = useRef<FogExp2>(null)
  useFrame(({ camera, controls }) => {
    if (!fog.current) return
    const target = (controls as { target?: { x: number; y: number; z: number } } | null)?.target
    const viewDist = target
      ? Math.hypot(camera.position.x - target.x, camera.position.y - target.y, camera.position.z - target.z)
      : camera.position.y
    fog.current.density = Math.min(
      MAX_DENSITY * haze,
      Math.max(MIN_DENSITY * haze, (FOG_K * haze) / Math.max(1, viewDist)),
    )
  })
  return <fogExp2 ref={fog} attach="fog" args={[color, MIN_DENSITY]} />
}
