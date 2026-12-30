import { LINE_SLOW_DOWN } from '../sim/types'

/**
 * Where a Line must run on one particular rail, which the bake's path search
 * (linePaths in scripts/bake-tracks.ts) would otherwise not choose: it keeps
 * a Line on the rail that moves least, and at some Stations that is the
 * wrong platform. Over `alongM` (chainage) the Line keeps to the rail whose
 * offset from the centreline lies within `lateralM` (+ to a down train's right),
 * and finds its own way there over the crossovers OSM maps.
 */
export interface LinePin {
  line: number
  alongM: [number, number]
  lateralM: [number, number]
  /** What real fact this pins, and how we know it. */
  why: string
}

export const LINE_PINS: LinePin[] = [
  {
    line: LINE_SLOW_DOWN,
    alongM: [34030, 34340],
    lateralM: [2, 8],
    why:
      "Borivali: a slow train from Churchgate stands at platform 4, doors on the right; platforms 1 to 3 lie west of it (maintainer, and the cab ride's frames). Left to itself the path stayed on platform 3's rail, over the bays' leads, and crossed every train leaving them.",
  },
]
