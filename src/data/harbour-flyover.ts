/*
 * The Harbour line's flyover over the Western line between Bandra and Khar
 * Road (#205): where the Harbour's own rails cross from the Western line's east
 * side to its west (OSM's bridge=yes layer=1 Harbour ways, about 15.3–15.95 km),
 * they climb from the embankment to a deck clear of the Western catenary and
 * come down again. Pure, from the baked Line paths and the Stations, so it is
 * tested without a scene: the scene lifts the Harbour's trains, rails and
 * bridge by `flyoverLift`.
 */
import type { TrackLayout } from './track-layout'
import { LINE_HARBOUR_DOWN, LINE_HARBOUR_UP, WESTERN_LINES } from '../sim/types'

/** A road over the rails stands this far above rail top, clear of the 25 kV wires (city-geometry's ROB clearance). */
export const FLYOVER_CLEAR_M = 7.5
/** From the deck's underside up to rail top: the kit's plate girder (1.4 m) and the rail on its sleepers. */
export const FLYOVER_DECK_M = 1.7
/** How far the Harbour's rail top rises over the Western rails' at the crossing. */
export const FLYOVER_LIFT_M = FLYOVER_CLEAR_M + FLYOVER_DECK_M
/** The steepest a ramp should climb, 1 in this, where the room allows. */
export const FLYOVER_GRADE = 50
/** Beyond the outermost Western path, a Harbour path is still over the Western line: its masts and wires. */
export const FLYOVER_BAND_M = 4
/** The Harbour's own reach along our Route: its paths are only real between these. */
export const HARBOUR_REACH = ['mahimjunction', 'goregaon'] as const
/** A ramp ends short of a Harbour halt's platform by this from the Station's middle. */
export const PLATFORM_REACH_M = 150

export interface Flyover {
  /** Where the climb starts, the deck is at full height, and the descent ends, chainage. */
  riseFromM: number
  fullFromM: number
  fullToM: number
  landM: number
  liftM: number
  /** The two ramps' gradients, 1 in this. */
  gradeUp: number
  gradeDown: number
}

const sampleAt = (path: number[], stepM: number, m: number): number => {
  const k = Math.max(0, Math.min(path.length - 1, Math.round(m / stepM)))
  return path[k]
}

/**
 * The flyover from where the Harbour paths cross the Western ones: at full
 * height wherever a Harbour path is within FLYOVER_BAND_M of the Western band,
 * around the crossing; the ramps 1 in FLYOVER_GRADE, or steeper where the
 * neighbouring Harbour halts' platforms leave less room. Null with no crossing.
 */
export function planFlyover(layout: TrackLayout, stations: { id: string; chainageM: number }[]): Flyover | null {
  const { lines, stepM } = layout
  if (lines.length <= LINE_HARBOUR_UP) return null
  const western = lines.slice(0, WESTERN_LINES)
  const over = (h: number, k: number) => {
    const ws = western.map((p) => p[k])
    return lines[h][k] > Math.min(...ws) - FLYOVER_BAND_M && lines[h][k] < Math.max(...ws) + FLYOVER_BAND_M
  }
  const at = (id: string) => stations.find((s) => s.id === id)?.chainageM
  const [reachFrom, reachTo] = HARBOUR_REACH.map(at)
  if (reachFrom === undefined || reachTo === undefined) return null
  let from = Infinity
  let to = -Infinity
  for (const h of [LINE_HARBOUR_DOWN, LINE_HARBOUR_UP]) {
    for (let k = Math.ceil(reachFrom / stepM); k < Math.floor(reachTo / stepM); k++) {
      const crosses = western.some((p) => Math.sign(lines[h][k] - p[k]) !== Math.sign(lines[h][k + 1] - p[k + 1]))
      if (!crosses) continue
      let a = k
      let b = k + 1
      while (a > 0 && over(h, a - 1)) a--
      while (b < lines[h].length - 1 && over(h, b + 1)) b++
      from = Math.min(from, a * stepM)
      to = Math.max(to, b * stepM)
    }
  }
  if (!Number.isFinite(from)) return null
  const liftM = FLYOVER_LIFT_M
  const before = Math.max(-Infinity, ...stations.filter((s) => s.chainageM < from).map((s) => s.chainageM)) + PLATFORM_REACH_M
  const after = Math.min(Infinity, ...stations.filter((s) => s.chainageM > to).map((s) => s.chainageM)) - PLATFORM_REACH_M
  const riseFromM = Math.max(from - liftM * FLYOVER_GRADE, before)
  const landM = Math.min(to + liftM * FLYOVER_GRADE, after)
  return { riseFromM, fullFromM: from, fullToM: to, landM, liftM, gradeUp: (from - riseFromM) / liftM, gradeDown: (landM - to) / liftM }
}

/** How far above the embankment a Harbour train's rails are, chainage along its Line. */
export function flyoverLift(f: Flyover | null, chainageM: number): number {
  if (!f || chainageM <= f.riseFromM || chainageM >= f.landM) return 0
  if (chainageM < f.fullFromM) return (f.liftM * (chainageM - f.riseFromM)) / (f.fullFromM - f.riseFromM)
  if (chainageM > f.fullToM) return (f.liftM * (f.landM - chainageM)) / (f.landM - f.fullToM)
  return f.liftM
}

/** The Harbour path's lateral offset there, for callers that only hold the layout. */
export const harbourLateral = (layout: TrackLayout, line: number, m: number) => sampleAt(layout.lines[line], layout.stepM, m)
