/**
 * The light a train's lit windows throw out at night, onto the platform beside it, the
 * track, the people and any train alongside. Fleet hands over each Rake a few coaches at a
 * time as a straight run (`add`, coach middles at rail height), and `bind` keeps the
 * TRAIN_RUNS nearest the camera in TUBE_UNIFORMS, which every material lit by the tubes
 * reads (`withTubeLight`): a line of light along each side of the run at window height,
 * falling off with the square of the distance, out to TRAIN_REACH_M. Not real lights: those
 * would be evaluated by every material in the scene.
 */
import { Vector3, Vector4 } from 'three'

/** How many runs of coaches light the scene at once, the nearest the camera. */
export const TRAIN_RUNS = 6
/** Coaches to a run: short enough that a run on a curve stays within a metre of its coaches. */
export const COACHES_PER_RUN = 4
/** A run's windows light nothing beyond this from its side. */
export const TRAIN_REACH_M = 10
/** A coach's half width (scripts/coach/layout.json's HW). */
export const COACH_HW_M = 1.8
/** Runs further than this from the camera are not bound. */
const BIND_WITHIN_M = 500

export interface TrainRun {
  ax: number
  az: number
  bx: number
  bz: number
  y: number
}

/** `window.trainGlow` (DEV): `.on = false` turns the windows' light off, to compare; `.bound` how many runs light the scene. */
export const trainGlow = { on: true, bound: 0 }
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { trainGlow: typeof trainGlow }).trainGlow = trainGlow

/** The runs Fleet handed over this frame. */
const runs: TrainRun[] = []
let count = 0

export const TRAIN_UNIFORMS = {
  /** Each run's ends (ax, az, bx, bz). */
  uTrainRun: { value: Array.from({ length: TRAIN_RUNS }, () => new Vector4()) },
  /** Each run's middle (x, z) and the square of how far from it it lights anything, to pass most pixels by at a glance. */
  uTrainMid: { value: Array.from({ length: TRAIN_RUNS }, () => new Vector3()) },
  /** Each run's rail height; runs not bound lie far below everything. */
  uTrainY: { value: Array.from({ length: TRAIN_RUNS }, () => -1e5) },
  /** Strength (0 by day). */
  uTrainLight: { value: 0 },
}

export function startTrainRuns() {
  count = 0
}

/**
 * A run from the middle of its first coach (a) to its last (b), at rail height y, stretched by
 * `halfA` past a and `halfB` past b: a coach's half length at the Rake's ends, none where the
 * next run starts, so runs meet without lighting the coach they share twice.
 */
export function addTrainRun(ax: number, az: number, bx: number, bz: number, y: number, halfA: number, halfB: number) {
  const dx = bx - ax
  const dz = bz - az
  const l = Math.hypot(dx, dz) || 1
  const r = runs[count] ?? (runs[count] = { ax: 0, az: 0, bx: 0, bz: 0, y: 0 })
  r.ax = ax - (dx / l) * halfA
  r.az = az - (dz / l) * halfA
  r.bx = bx + (dx / l) * halfB
  r.bz = bz + (dz / l) * halfB
  r.y = y
  count++
}

/** How far (x, z) is from a run. */
export function runDistance(r: TrainRun, x: number, z: number): number {
  const dx = r.bx - r.ax
  const dz = r.bz - r.az
  const l2 = dx * dx + dz * dz
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - r.ax) * dx + (z - r.az) * dz) / l2)) : 0
  return Math.hypot(x - (r.ax + t * dx), z - (r.az + t * dz))
}

/** The `n` runs nearest (x, z) within `within`, nearest first. */
export function nearestRuns(list: readonly TrainRun[], x: number, z: number, n: number, within = BIND_WITHIN_M): TrainRun[] {
  return list
    .map((r) => ({ r, d: runDistance(r, x, z) }))
    .filter((e) => e.d <= within)
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map((e) => e.r)
}

/** Bind the runs nearest the camera, at this strength (0 by day). */
export function bindTrainRuns(x: number, z: number, strength: number) {
  if (!trainGlow.on) strength = 0
  TRAIN_UNIFORMS.uTrainLight.value = strength
  trainGlow.bound = strength > 0 ? Math.min(count, TRAIN_RUNS) : 0
  const near = strength > 0 ? nearestRuns(runs.slice(0, count), x, z, TRAIN_RUNS) : []
  for (let i = 0; i < TRAIN_RUNS; i++) {
    const r = near[i]
    if (r) {
      TRAIN_UNIFORMS.uTrainRun.value[i].set(r.ax, r.az, r.bx, r.bz)
      const reach = Math.hypot(r.bx - r.ax, r.bz - r.az) / 2 + TRAIN_REACH_M + COACH_HW_M
      TRAIN_UNIFORMS.uTrainMid.value[i].set((r.ax + r.bx) / 2, (r.az + r.bz) / 2, reach * reach)
      TRAIN_UNIFORMS.uTrainY.value[i] = r.y
    } else {
      TRAIN_UNIFORMS.uTrainY.value[i] = -1e5
      TRAIN_UNIFORMS.uTrainMid.value[i].z = -1 // passed by everywhere
    }
  }
}
