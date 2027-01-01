/**
 * Closed-form stop-to-stop motion profile: accelerate, cruise, brake.
 * Short legs that never reach cruise speed get a triangular profile.
 * Pure math — deterministic for a given leg.
 */

export interface LegProfile {
  /** Total leg time in seconds. */
  durationS: number
  /** Distance covered (m) and speed (m/s) at time tS into the leg. */
  at: (tS: number) => { distanceM: number; speedMps: number }
  /**
   * What the leg was made from, as plain data, so `legOf` (leg-spec.ts) makes
   * the same leg again where `at` cannot go: out of the worker that builds the day.
   */
  spec: LegSpec
}

/** How a leg was made: its maker (`k`), its numbers, and the leg it wraps. */
export interface LegSpec {
  k: 'phys' | 'eased' | 'stretch' | 'ease' | 'held'
  a?: number[]
  base?: LegSpec
  /** The held leg's own data (block-working.ts' `HeldData`). */
  h?: unknown
}

export function legProfile(distanceM: number, vmaxMps: number, accel: number, decel: number): LegProfile {
  const spec: LegSpec = { k: 'phys', a: [distanceM, vmaxMps, accel, decel] }
  if (distanceM <= 0) {
    return { durationS: 0, at: () => ({ distanceM: 0, speedMps: 0 }), spec }
  }
  // Peak speed actually reached (may be below vmax on short legs).
  const vPeak = Math.min(vmaxMps, Math.sqrt((2 * distanceM * accel * decel) / (accel + decel)))
  const tAccel = vPeak / accel
  const tDecel = vPeak / decel
  const dAccel = (vPeak * vPeak) / (2 * accel)
  const dDecel = (vPeak * vPeak) / (2 * decel)
  const dCruise = Math.max(0, distanceM - dAccel - dDecel)
  const tCruise = dCruise / vPeak
  const durationS = tAccel + tCruise + tDecel

  const at = (tS: number) => {
    const t = Math.max(0, Math.min(durationS, tS))
    if (t <= tAccel) {
      return { distanceM: 0.5 * accel * t * t, speedMps: accel * t }
    }
    if (t <= tAccel + tCruise) {
      return { distanceM: dAccel + vPeak * (t - tAccel), speedMps: vPeak }
    }
    const tb = t - tAccel - tCruise
    return {
      distanceM: dAccel + dCruise + vPeak * tb - 0.5 * decel * tb * tb,
      speedMps: vPeak - decel * tb,
    }
  }
  return { durationS, at, spec }
}

/**
 * A leg over a known real duration (from a real timetable — we already
 * have the true inter-station time, so there's nothing to derive from
 * accel/decel physics). Eases in and out with a cubic smoothstep rather
 * than moving at constant speed, so it still reads as acceleration/braking
 * rather than a robotic glide.
 */
export function easedLegProfile(distanceM: number, durationS: number): LegProfile {
  const spec: LegSpec = { k: 'eased', a: [distanceM, durationS] }
  if (distanceM <= 0 || durationS <= 0) {
    return { durationS: Math.max(0, durationS), at: () => ({ distanceM: 0, speedMps: 0 }), spec }
  }
  const at = (tS: number) => {
    const t = Math.max(0, Math.min(durationS, tS)) / durationS
    const smoothstep = t * t * (3 - 2 * t)
    const smoothstepDerivative = (6 * t * (1 - t)) / durationS
    return {
      distanceM: distanceM * smoothstep,
      speedMps: distanceM * smoothstepDerivative,
    }
  }
  return { durationS, at, spec }
}
