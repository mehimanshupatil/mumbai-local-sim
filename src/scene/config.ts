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

/**
 * Centre to centre of two neighbouring vehicles in a Rake: the authored
 * model's spacing (pnpm bake:rake reads it off the supplied placement, and
 * rake-model.test.ts holds the two together). A 12-car Rake is ~282 m.
 */
export const COACH_PITCH_M = 23.52

/**
 * Height of the overhead contact wire above the rail. Indian 25 kV OHE runs
 * the contact wire at ~5.5–5.6 m in the open, which is where the authored
 * Rake's raised pantographs reach. Wayside strings the wire at it.
 */
export const CONTACT_WIRE_Y = 5.55

/** Platform length, shared by StationDressing (draws it) and Fleet (aligns
 * a dwelling Rake within it). A 12-car Rake is ~272 m; WR's 12-car halts run
 * ~270–310 m, extended to ~400 m where 15-car Rakes call. */
export const PLATFORM_LENGTH_M = 320

/** Scene Y of the sea surface (slightly above the 0 m seabed contour). */
export const SEA_LEVEL_Y = 0.4

/**
 * Desktop-first: coarse-pointer devices get reduced pixel ratio and building
 * density, same UI.
 */
export const IS_COARSE_POINTER =
  typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
