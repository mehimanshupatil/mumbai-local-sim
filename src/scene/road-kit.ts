/**
 * The road kit's measurements (#116): what the city lays along its roads
 * (city-geometry.ts) and what the roads' shader paints on them (road-surface.ts).
 * Read off Mumbai's own streets: cement concrete carriageways in slabs, raised footpaths of paver blocks behind a kerb,
 * a concrete median down a main road, its kerbs painted black and yellow, white
 * lane lines and zebras at the junctions of main roads.
 */
export const ROAD_KIT = {
  /** A footpath's top over the road. */
  kerb: 0.18,
  /** A footpath's width on a main road (rank 4 and up), and on a smaller one. */
  walkMain: 2.2,
  walk: 1.5,
  /** The smallest rank that gets footpaths, markings, and its kerbs painted. */
  walkRank: 2,
  markRank: 2,
  paintRank: 4,
  /** A footpath's kerb is painted from this rank (a median's always is). */
  paintKerbRank: 5,
  /** How far a kerb's faces reach down, under the road's top, into the ground. */
  drop: 0.6,
  /** A footpath's outer face slopes down to the ground over this much, a verge rather than a wall. */
  verge: 1.2,
  /** Where roads meet at a shallow angle, their junction reaches along no further than at this sine. */
  minSin: 0.45,
  /** Two ways meeting straighter than this (about 15°) are one road carrying on. */
  straightSin: 0.26,
  /** A two-way road this wide (and of rank paintRank or up) gets a median. */
  medianWidth: 12,
  median: 1.0,
  medianTop: 0.3,
  /** On a one-way main road, the half median along its right side. */
  medianSide: 0.5,
  /** A zebra: its length along the road, its gap from the junction, its stripes across. */
  zebra: 3,
  zebraGap: 1,
  zebraStripe: 0.5,
  /** How far past a junction a zebra can reach, so a piece of road keeps the junctions just off its ends. */
  zebraReach: 6,
  /** A zebra where both roads are at least zebraRank and one is at least zebraMain. */
  zebraRank: 3,
  zebraMain: 4,
  /** Lines: their width, a lane, and the dashes' length and period. */
  line: 0.15,
  lane: 3.3,
  dash: 3,
  dashPeriod: 9,
  /** A concrete road's slab length, and its joints' width. */
  slab: 4.5,
  joint: 0.02,
  /** Past a junction's half width, this much more corner before footpaths and lines start. */
  corner: 1,
} as const

/**
 * What a road vertex is, for the shader (its `road` attribute's w): at 0 and up a
 * carriageway with markings, `roadCode` packing its rank, one way, a median and a
 * zebra; below, the kit's other surfaces.
 */
export const ROAD_CODE = {
  /** No surface of the kit: a deck's side, a pier, a barrier. */
  none: -1,
  /** A footpath's top, or a pedestrian street: paver blocks. */
  paving: -2,
  /** A kerb's face painted black and yellow. */
  painted: -3,
  /** A kerb's face, plain concrete. */
  kerb: -4,
  /** A carriageway with no markings: a lane, or the middle of a junction. */
  plain: -6,
} as const

export function roadCode(rank: number, oneway: boolean, median: boolean, zebra: boolean): number {
  return rank + (oneway ? 8 : 0) + (median ? 16 : 0) + (zebra ? 32 : 0)
}
