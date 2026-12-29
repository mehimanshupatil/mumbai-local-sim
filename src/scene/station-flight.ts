/**
 * The camera's flight from where it is to a Station picked from the route
 * panel or the search: up and out, along the line, and down onto the Station,
 * as a map app flies between places, so the viewer sees where they went from
 * and to. Pure: from the start and end poses and the line, a pose at each
 * moment of the flight.
 */
import { clamp } from 'es-toolkit'
import { MathUtils } from 'three'
import { poseAt, projectOnTrack, type TrainTrack } from './track-geometry'

export type V3 = [number, number, number]

/** Pose of the camera: where it is and what it looks at. */
export interface CameraPose {
  position: V3
  target: V3
}

/** Closer than this the camera eases straight across, as before: no flight. */
export const FLIGHT_MIN_M = 1500
/** How far up and out the flight goes, as a share of the distance flown, and at most. */
const RISE_SHARE = 0.45
const RISE_MAX_M = 30000
/** The rise's direction: up and to the south, the landing view's slant (Scene.tsx' LANDING_UP, LANDING_SOUTH). */
const RISE_DIR: V3 = [0, 0.64, 0.77]

/** How long a flight of `distanceM` takes, seconds: longer the further, but never long. */
export function flightSeconds(distanceM: number): number {
  return Math.min(5.5, 1.6 + 0.9 * Math.log2(1 + distanceM / FLIGHT_MIN_M))
}

const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2)
const { lerp } = MathUtils

/**
 * A flight from `from` to `to`. What the camera looks at slides along the
 * line (from the nearest point of it to the start's target to the Station's),
 * carrying the start's and end's own offsets from the line; the camera keeps
 * its slant from the target, eased from the start's to the end's, lifted by a
 * hump that tops out halfway. `at(u)` for u from 0 to 1.
 */
export function planFlight(track: TrainTrack, from: CameraPose, to: CameraPose) {
  const a0 = projectOnTrack(track, from.target[0], from.target[2]).alongM
  const a1 = projectOnTrack(track, to.target[0], to.target[2]).alongM
  const onLine = (along: number) => {
    const p = poseAt(track, along / track.scale)
    return [p.x, p.z] as const
  }
  const [s0x, s0z] = onLine(a0)
  const [s1x, s1z] = onLine(a1)
  const off0 = [from.target[0] - s0x, from.target[2] - s0z]
  const off1 = [to.target[0] - s1x, to.target[2] - s1z]
  const eye0 = from.position.map((v, i) => v - from.target[i])
  const eye1 = to.position.map((v, i) => v - to.target[i])
  const distanceM = Math.hypot(to.target[0] - from.target[0], to.target[2] - from.target[2])
  const rise = Math.min(RISE_MAX_M, RISE_SHARE * distanceM)
  return {
    distanceM,
    seconds: flightSeconds(distanceM),
    at(u: number): CameraPose {
      const t = clamp(u, 0, 1)
      const e = easeInOut(t)
      const [lx, lz] = onLine(lerp(a0, a1, e))
      const target: V3 = [lx + lerp(off0[0], off1[0], e), lerp(from.target[1], to.target[1], e), lz + lerp(off0[1], off1[1], e)]
      const hump = rise * Math.sin(Math.PI * t)
      const position = target.map((v, i) => v + lerp(eye0[i], eye1[i], e) + hump * RISE_DIR[i]) as V3
      return { position, target }
    },
  }
}
