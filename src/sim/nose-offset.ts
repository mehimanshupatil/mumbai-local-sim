/**
 * Where a Rake's cab is drawn, ahead of its sim chainage, near a halt (the
 * scene draws it so, rake-geometry.ts and Fleet; block working holds trains
 * by it, so they stand with the cab at a signal). Pure.
 */
import { clamp } from 'es-toolkit'
import { PLATFORM_LENGTH_M } from './sizes'

/** How close a dwelling rake's nose pulls up to the platform's far edge (in
 * the direction of travel) — a real driver pulls up as far as the starter
 * signal allows, not to the platform's midpoint. */
const PLATFORM_NOSE_MARGIN_M = 10
export const PLATFORM_NOSE_OFFSET_M = PLATFORM_LENGTH_M / 2 - PLATFORM_NOSE_MARGIN_M
/**
 * Distance (from the relevant stop, approaching or departing) over which the
 * nose offset blends in/out. Keyed on DISTANCE rather than speed: a speed-based
 * blend stalls near a stop, where speed is ~0 but position is still changing —
 * it reads as "hesitates, then darts to the platform edge" on arrival, and on
 * departure it regresses outright, sliding the rake backwards. A distance-keyed
 * smoothstep grows and shrinks in step with actual position instead.
 *
 * The margin above PLATFORM_NOSE_OFFSET_M keeps the nose's net motion
 * non-negative even at the steepest point of the smoothstep curve (its
 * derivative peaks at 1.5x the linear rate at the midpoint) — 2x leaves the
 * nose visibly still advancing there, not just barely non-decreasing.
 */
const PLATFORM_EDGE_BLEND_M = PLATFORM_NOSE_OFFSET_M * 2

function edgeBlend(distanceM: number, offsetM: number): number {
  // Twice the offset, so the nose never backs (the smoothstep's slope peaks at 1.5x).
  const window = Math.max(PLATFORM_EDGE_BLEND_M, 2 * Math.abs(offsetM))
  const t = clamp(distanceM / window, 0, 1)
  return 1 - t * t * (3 - 2 * t) // smoothstep, inverted: 1 at distance 0, 0 past the blend window
}

/**
 * How far ahead of its sim chainage a rake is actually drawn, unsigned.
 *
 * TrainState.chainageM is the rake's leading edge while moving (correct for a
 * real train's front relative to signals/platforms) — but while dwelling it
 * equals the station's own chainage exactly, and platforms are centred on that
 * same point, so an unshifted rake hangs most of its length off the back of
 * the platform. Blended continuously rather than gated on `dwelling`, which
 * would snap the whole rake forward the instant dwelling starts.
 *
 * `approachM` and `departM` are where the cab stops at the next and the last
 * halt, ahead of the Station's chainage in the direction of travel (negative
 * where its platform ends short of it): stop-marks.ts finds them from the
 * real platforms; without them, PLATFORM_NOSE_OFFSET_M.
 *
 * Shared with CameraRig: a cab camera placed at the sim chainage sits inside
 * its own rake wherever this offset is non-zero, which is every approach to
 * and departure from a station.
 */
export function platformNoseOffsetM(
  chainageM: number,
  nextStopChainageM: number,
  legDistanceM: number,
  approachM = PLATFORM_NOSE_OFFSET_M,
  departM = PLATFORM_NOSE_OFFSET_M,
): number {
  const approach = edgeBlend(Math.abs(nextStopChainageM - chainageM), approachM)
  const depart = edgeBlend(legDistanceM, departM)
  return approach >= depart ? approachM * approach : departM * depart
}
