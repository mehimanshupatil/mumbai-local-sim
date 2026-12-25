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
 *   one is kept spare for the trains that only call there.
 * - Borivali: the slow trains from Churchgate run into the bays, platforms 1
 *   and 2, or platform 4 when both are taken, and leave from there back to
 *   Churchgate; only slow trains use them. With all three taken, a train turns
 *   on its own Line's platform (3), as any other Station's do.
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
  roads: string[]
  /** Roads kept free of turning Rakes at every moment, for trains that only call. */
  spare: number
  /** Whether a Rake may turn round off the roads, on its own Line, when none is free. */
  ownLine: boolean
}

export const TERMINAL_ROADS: TerminalRoadsAt[] = [
  { stationId: 'churchgate', arriveDirection: 'up', arriveLines: [1, 3], leaveLines: [0, 2], roads: ['1', '2', '3', '4'], spare: 1, ownLine: false },
  { stationId: 'borivali', serviceTypes: ['slow'], arriveDirection: 'down', arriveLines: [0], leaveLines: [1], roads: ['1', '2', '4'], spare: 0, ownLine: true },
]
