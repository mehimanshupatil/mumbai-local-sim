/**
 * Rails of our own, laid where OSM lacks one the service plainly needs: the
 * only rails the scene draws that are not OSM's. Each runs straight between
 * two points on OSM's running lines (WGS84 [lon, lat]); `pnpm bake:rails`
 * puts a vertex into each line there and joins them as it joins OSM's, a
 * turnout at either end.
 */
export interface AddedRail {
  why: string
  service: 'crossover'
  /** Where it leaves one line and where it joins the other, on their OSM centrelines. */
  points: [[number, number], [number, number]]
}

// Borivali's bays, platforms 1 and 2, join only Slow Down south of the
// station (platform 2's road at 0.55 km, platform 1's by its siding at
// 1.8 km), and OSM has no crossover from Slow Down onto Slow Up for at least
// 6.3 km beyond: a train leaving them for Churchgate could not get onto its
// Line. A facing crossover just past each join, 1 in 12, as WR lays them.
export const ADDED_RAILS: AddedRail[] = [
  {
    why: "Borivali: from Slow Down onto Slow Up just south of where platform 2's road joins, for trains leaving platforms 2 and 3 for Churchgate",
    service: 'crossover',
    points: [
      [72.8555857, 19.2237027],
      [72.8555213, 19.2230984],
    ],
  },
  {
    why: "Borivali: from Slow Down onto Slow Up just south of where platform 1's siding joins, for trains leaving platform 1 for Churchgate",
    service: 'crossover',
    points: [
      [72.8534434, 19.2123327],
      [72.8533662, 19.2116799],
    ],
  },
]
