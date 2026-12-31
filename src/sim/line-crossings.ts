/**
 * Where two Lines' paths cross each other on the level (src/data/western-tracks.json,
 * `lines`, #260): the order of the Lines across the corridor changes, as the Up
 * slow and the Down fast swap sides about a kilometre out of Churchgate and back
 * at Mumbai Central. Each Line is a Track of its own there, so block working
 * alone let a train on one run through a train on the other on the diamond;
 * the real interlocking holds one at the signal before it until the other has
 * cleared it (src/sim/block-working.ts books each crossing as a block of its own).
 */
import { isHarbourLine } from './types'

export interface LineCrossing {
  a: number
  b: number
  /** Chainage where the two paths cross, metres. */
  atM: number
}

/** Closer than this the two paths share a rail (src/sim/rail-shares.ts), not cross. */
const SAME_RAIL_M = 2

/** Every place two Lines' paths change sides, between samples `stepM` apart. */
export function lineCrossings(lines: readonly (readonly number[])[], stepM: number): LineCrossing[] {
  const out: LineCrossing[] = []
  for (let a = 0; a < lines.length; a++)
    for (let b = a + 1; b < lines.length; b++) {
      if (isHarbourLine(a) || isHarbourLine(b)) continue
      const n = Math.min(lines[a].length, lines[b].length)
      // The last sample each side of which the two were apart, and on which side.
      let side = 0
      let at = -1
      for (let k = 0; k < n; k++) {
        const d = lines[a][k] - lines[b][k]
        if (!Number.isFinite(d) || Math.abs(d) < SAME_RAIL_M) continue
        const s = Math.sign(d)
        if (side !== 0 && s !== side) {
          // Where the gap closes, between the two samples either side.
          const d0 = lines[a][at] - lines[b][at]
          out.push({ a, b, atM: (at + (k - at) * (d0 / (d0 - d))) * stepM })
        }
        side = s
        at = k
      }
    }
  return out.sort((x, y) => x.atM - y.atM || x.a - y.a || x.b - y.b)
}
