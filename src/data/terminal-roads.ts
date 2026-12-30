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
 *   to 3, or platform 4, the Down slow's own, when all three are taken, and
 *   leave from there back to Churchgate; only slow trains use them (confirmed
 *   by the maintainer: all four turn trains). With all four taken, a train
 *   turns on its own Line's platform, as any other Station's do.
 * - Virar: the trains from Churchgate that end there run into the tracks
 *   beside its platforms off the two main lines, which the trains running on
 *   to Dahanu keep, and leave from there back to Churchgate (#205). OSM's
 *   platforms there carry no numbers, so its roads are placed by place
 *   (`places`, #261): west of the main lines, platforms 1 and 2 end to end on
 *   the west face of the island there, 1 to the south, and platform 3 on the
 *   east face of its narrow north end, both of those ending at buffer stops to
 *   the north, so 2 is reached only through 1 (`through`); and the east face
 *   of the island east of the main lines (`east`: only the fast Lines cross
 *   over to it; which real platform it is, a guess). The short platform
 *   beyond holds no Rake. With all taken, a train turns on its own Line's
 *   platform.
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
  /** Its roads: by the platforms' refs, or where OSM numbers none, by `places`. */
  roads: string[]
  /**
   * Where OSM numbers none of the platforms: each road's place, `${i}${side}`
   * (the station's i-th platform counted from the lowest offset across the
   * line, and the side of it, `-` its lower-offset side, `+` its higher), and
   * where one face holds two roads end to end, the stretch of it each takes
   * (`along`, chainages).
   */
  places?: Record<string, { at: string; along?: [number, number] }>
  /** A road reached only through another, end to end on one track: a Rake there needs that one clear its whole stay. */
  through?: Record<string, string>
  /** Roads kept free of turning Rakes at every moment, for trains that only call. */
  spare: number
  /** Whether a Rake may turn round off the roads, on its own Line, when none is free. */
  ownLine: boolean
}

export const TERMINAL_ROADS: TerminalRoadsAt[] = [
  { stationId: 'churchgate', arriveDirection: 'up', arriveLines: [1, 3], leaveLines: [0, 2], roads: ['1', '2', '3', '4'], spare: 2, ownLine: false },
  { stationId: 'borivali', serviceTypes: ['slow'], arriveDirection: 'down', arriveLines: [0], leaveLines: [1], roads: ['1', '2', '3', '4'], spare: 0, ownLine: true },
  {
    stationId: 'virar',
    arriveDirection: 'down',
    arriveLines: [0, 2],
    leaveLines: [1, 3],
    roads: ['2', '1', '3', 'east'],
    // The west island narrows at about 60.165 km: platform 1 beside its wide south end, 2 and 3 its narrow north end.
    places: { '1': { at: '1-', along: [59600, 60165] }, '2': { at: '1-', along: [60165, 60600] }, '3': { at: '1+', along: [60165, 60600] }, east: { at: '2+' } },
    through: { '2': '1' },
    spare: 0,
    ownLine: true,
  },
]
