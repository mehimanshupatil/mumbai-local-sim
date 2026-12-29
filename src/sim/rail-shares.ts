/**
 * Where the baked paths draw two Lines' trains on one rail (src/data/western-tracks.json,
 * `lines`): the bake fits each Line to OSM's rails, and where the rails will not give
 * every Line one of its own (south of Mahim, and the Through Lines beside the fast
 * ones) two Lines running the same way end up on one. The sim must then treat them
 * as one Track, or it lets two trains run through each other where the scene draws
 * them on the same rails (#234's follow-up: 90566 and an Up fast at Mahim).
 */
import type { RailShare } from '../data/network-types'
import { isHarbourLine } from './types'

export type { RailShare }

/** Within this, two Lines' paths are on the same rail. */
const SAME_RAIL_M = 2
/** Shorter than this, two paths only meet (a turnout's two roads part from 0 m). */
const MIN_RUN_M = 100

/** Every stretch over which two Lines running the same way are drawn on one rail. */
export function railShares(lines: readonly (readonly number[])[], stepM: number): RailShare[] {
  const out: RailShare[] = []
  for (let a = 0; a < lines.length; a++)
    for (let b = a + 1; b < lines.length; b++) {
      if (a % 2 !== b % 2 || isHarbourLine(a) || isHarbourLine(b)) continue
      const n = Math.min(lines[a].length, lines[b].length)
      let from = -1
      for (let k = 0; k <= n; k++) {
        const same = k < n && Math.abs(lines[a][k] - lines[b][k]) < SAME_RAIL_M
        if (same && from < 0) from = k
        if (!same && from >= 0) {
          if ((k - from) * stepM >= MIN_RUN_M) out.push({ a, b, fromM: from * stepM, toM: (k - 1) * stepM })
          from = -1
        }
      }
    }
  return out
}

/** The lowest Line drawn on the same rail as `lineId` at a chainage, following shares through each other. */
export function railLeader(shares: readonly RailShare[], lineId: number, chainageM: number): number {
  let low = lineId
  for (let changed = true; changed; ) {
    changed = false
    for (const s of shares) {
      if (chainageM < s.fromM || chainageM > s.toM) continue
      const other = s.a === low ? s.b : s.b === low ? s.a : -1
      if (other >= 0 && other < low) {
        low = other
        changed = true
      }
    }
  }
  return low
}
