/**
 * Real-life sizes, in metres, shared across the scene. The sim is drawn at
 * real-life scale (ADR 0005): the network data is true-scale, and so is
 * everything drawn on it — the scale of the authored assets (Rake, stations,
 * overhead line, people), which can then be placed unstretched. Trains stay
 * visible from far away as screen-space markers (Fleet), not by being drawn
 * bigger.
 */

/**
 * Gap between neighbouring Track centrelines. Indian Railways' Schedule of
 * Dimensions asks 5.3 m for new broad-gauge work; Mumbai's older suburban
 * quadrupling sits nearer 4.7–5 m. 5 m splits the two.
 */
export const TRACK_SPACING_M = 5

/** Platform length: the sim's (src/sim/sizes.ts), which places the cab by it. */
export { PLATFORM_LENGTH_M } from '../sim/sizes'

/** Scene Y of the sea surface (slightly above the 0 m seabed contour). */
export const SEA_LEVEL_Y = 0.4

/**
 * Desktop-first: coarse-pointer devices get reduced pixel ratio and building
 * density, same UI.
 */
export const IS_COARSE_POINTER =
  typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
