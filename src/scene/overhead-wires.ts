/**
 * The overhead wires, once Overhead.tsx has laid them out (#197): each run's
 * samples and the catenary's height at a point, for the birds that sit on it.
 * Null until then.
 */
import type { WireSample } from './ohe-layout'

export const overheadWires: {
  runs: WireSample[][] | null
  /** The catenary's height at (x, z), sagging `sag` below its supports. */
  catenaryY: ((x: number, z: number, sag: number) => number) | null
} = { runs: null, catenaryY: null }
