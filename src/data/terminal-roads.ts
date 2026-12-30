/**
 * Termini whose trains stand at roads of their own: each road the track
 * beside an OSM platform, by its `ref` (on an island `a;b`, road a is its
 * lower-offset side, as at Borivali and Churchgate), taken in the order
 * listed. A Rake turns round there only onto a road free for its whole stay
 * that its Line runs into and the next run's Line runs out of, and fits
 * (src/sim/terminal-roads.ts); the roads' paths are baked into
 * TrackLayout.roads by scripts/bake-tracks.ts.
 *
 * - Churchgate: every train runs into one of its four roads and out of one;
 *   two are kept spare for the trains that only call there (#247: with one,
 *   about a hundred a weekday found every road taken and were drawn on
 *   another's; with two, more Rakes go to the car shed instead of turning).
 * - Borivali: the slow trains from Churchgate run into the bays, platforms 1
 *   and 2, or platform 4 when both are taken, and leave from there back to
 *   Churchgate; only slow trains use them. With all three taken, a train turns
 *   on its own Line's platform (3), as any other Station's do.
 * - Virar: the trains from Churchgate that end there run into the tracks
 *   beside its platforms off the two main lines, which the trains running on
 *   to Dahanu keep, and leave from there back to Churchgate (#205). OSM's
 *   three platforms there carry no numbers, so its roads are named by place
 *   (`unnumbered`): the west face of the island west of the main lines (12
 *   coaches, from and to every Line) and the east face of the one east of
 *   them (only the fast Lines cross over to it); the short platform beyond
 *   holds no Rake. Which real platforms they are is a guess. With both
 *   taken, a train turns on its own Line's platform.
 */
export interface TerminalRoadsAt {
  stationId: string
  /** Which kinds of Service use the roads; all where absent. */
  serviceTypes?: ('slow' | 'fast' | 'ac')[]
  /** Which way a train runs into the roads: they end at the platforms' far end that way. */
  arriveDirection: 'up' | 'down'
  /** The Lines a train runs in on, and the Lines one leaving the roads runs out on. */
  arriveLines: number[]
  leaveLines: number[]
  /**
   * Its roads: by the platforms' refs, or where OSM numbers none
   * (`unnumbered`), by place, `${i}${side}`: the station's i-th platform
   * counted from the lowest offset across the line, and the side of it, `-`
   * its lower-offset side, `+` its higher.
   */
  roads: string[]
  unnumbered?: true
  /** Roads kept free of turning Rakes at every moment, for trains that only call. */
  spare: number
  /** Whether a Rake may turn round off the roads, on its own Line, when none is free. */
  ownLine: boolean
}

export const TERMINAL_ROADS: TerminalRoadsAt[] = [
  { stationId: 'churchgate', arriveDirection: 'up', arriveLines: [1, 3], leaveLines: [0, 2], roads: ['1', '2', '3', '4'], spare: 2, ownLine: false },
  { stationId: 'borivali', serviceTypes: ['slow'], arriveDirection: 'down', arriveLines: [0], leaveLines: [1], roads: ['1', '2', '4'], spare: 0, ownLine: true },
  { stationId: 'virar', arriveDirection: 'down', arriveLines: [0, 2], leaveLines: [1, 3], roads: ['1-', '2+'], unnumbered: true, spare: 0, ownLine: true },
]
