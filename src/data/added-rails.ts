/**
 * Rails of our own, laid where OSM lacks one the service plainly needs: the
 * only rails the scene draws that are not OSM's. Each runs straight between
 * two points on OSM's running lines (WGS84 [lon, lat]); `pnpm bake:rails`
 * puts a vertex into each line there and joins them as it joins OSM's, a
 * turnout at either end.
 */
export interface AddedRail {
  why: string
  service: 'crossover' | 'siding'
  /** Where it leaves one line and where it joins the other, on their OSM centrelines. */
  points: [[number, number], [number, number]]
  /** Its ends may lie on OSM's sidings too, not only its running lines. */
  ontoSidings?: true
  /** Only for crossing over to the other Line of a direction (TrackLayout.transfers): no Line's own path runs along it. */
  transfersOnly?: true
}

// Borivali's bays, platforms 1 and 2, join only Slow Down south of the
// station (platform 2's road at 0.55 km, platform 1's by its siding at
// 1.8 km), and OSM has no crossover from Slow Down onto Slow Up for at least
// 6.3 km beyond: a train leaving them for Churchgate could not get onto its
// Line. A facing crossover just past each join, 1 in 12, as WR lays them.
//
// Between Borivali and Virar OSM maps no crossover joining a direction's fast
// and slow Lines near its Stations (it joins the two fast Lines to each other),
// so a train caught on its Line could never cross over (#205). Ours, after
// these: one each way of each direction beyond each end of the platforms,
// from the fast Line's rail onto the slow Line's, 1 in 12, laid straight
// across the Lines between, which bake:rails crosses by diamonds. Placed by a
// one-off search: the nearest spot past 250 m from the Station where both
// ends lie on OSM's rails and the diagonal meets no platform. None of those at
// Virar: there they cost its roads turns (platform-occupancy.test.ts).
//
// Virar itself: only the fast pair runs on through the Station (the main
// lines to Dahanu); the slow pair runs into the roads west of it, which end at
// buffer stops, and OSM maps no crossover from a slow Line onto its fast one
// south of it, so the Down slow's trains to Dahanu were drawn along a road and
// across open ground inside the platform, a train standing there across two.
// Ours, south of the platforms, about 1 in 12: the Down slow onto the Down
// fast, across the Up slow where no Up train runs on it any more; and south of
// that the Up fast onto the Up slow, across the Down fast.
//
// Between Mumbai Central and Mahalaxmi the Lines change order, from paired by
// direction to the south (Down slow, Down fast, Up slow, Up fast) to paired by
// speed to the north (Down slow, Up slow, Down fast, Up fast): the Up slow and
// the Down fast change rails here, crossing each other. OSM maps only the
// Down fast's crossover (two of them, about 4.9 and 5.0 km), so the Up slow
// had no way onto its own rail and ran on the Up fast's as far as Mahim, its
// trains drawn through the Up fast's (90566 at 15:37). Ours crosses the first
// of OSM's as a scissors, from the Up slow's southern rail onto its northern.
//
// Churchgate's throat (#247): OSM maps the Up slow onto road 1's rail (the
// Down slow's) only 900 m out, and onto the Down fast's rail (roads 3 and 4)
// only 950 m out, so a train running in on the Up slow ran that far along a
// Down Line's rail against its traffic, and crossed every move out. Ours, as
// a terminus throat is laid, just past the platforms: the Up slow onto road
// 1's rail, about 1 in 12, and further out the Up slow onto the Down fast's,
// about 1 in 14 (for road 3: it joins below OSM's crossover from the Down
// fast's rail onto the Up fast's, so road 4's way in still crosses 950 m out).
//
// Virar's bays west of the main lines (#261): platforms 1 and 2 lie end to end
// on one track along the west face of the island there, 1 to the south, and
// platforms 2 and 3 (the east face of the island's narrow north end) end at
// buffer stops to the north, so trains run into all three from the south. OSM
// breaks the west track at the 1/2 boundary (bending its south half off to a
// buffer stop) and maps no way into platform 3's track from the south. Ours:
// the west track joined across the break, and a turnout off the Down main
// into platform 3's track, about 1 in 30.
// And where OSM runs a track on that really ends at a buffer stop: the track
// is cut there, a buffer stop each side (bake:rails' withCuts), what lies
// beyond kept as OSM maps it. Virar's platforms 2 and 3 end at buffer stops
// to the north (#261), where OSM joins both tracks on to the main lines.
export interface CutRail {
  why: string
  /** Where the real track ends, on OSM's centreline (WGS84 [lon, lat]). */
  at: [number, number]
}
export const CUT_RAILS: CutRail[] = [
  { why: "Virar: platform 2's track ends at a buffer stop past its north end", at: [72.8111845, 19.4583258] },
  { why: "Virar: platform 3's track ends at a buffer stop past its north end", at: [72.8112822, 19.4583337] },
]

export const ADDED_RAILS: AddedRail[] = [
  {
    why: "Churchgate: from the Up slow onto road 1's rail just past the platforms, for trains running in on the Up slow to road 1",
    service: 'crossover',
    points: [
      [72.8268867, 18.9381655],
      [72.8268983, 18.9375791],
    ],
  },
  {
    why: "Churchgate: from the Up slow onto the Down fast's rail (roads 3 and 4) 430–540 m out, for trains running in on the Up slow to roads 3 and 4",
    service: 'crossover',
    points: [
      [72.826477, 18.940275],
      [72.8267755, 18.9393241],
    ],
  },
  {
    why: 'Mumbai Central: the Up slow from its own rail north of the station onto its own rail south of it, crossing the Down fast as it crosses over the other way (a scissors with OSM\'s crossover)',
    service: 'crossover',
    points: [
      [72.8200166, 18.9748358],
      [72.8201939, 18.9754444],
    ],
  },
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
  {
    why: "Vasai Road: our own crossover (not OSM's), Down fast to Down slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8309783, 19.3847766],
      [72.8300711, 19.3864003],
    ],
  },
  {
    why: "Vasai Road: our own crossover (not OSM's), Down fast to Down slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8328554, 19.380643],
      [72.8335278, 19.3787455],
    ],
  },
  {
    why: "Vasai Road: our own crossover (not OSM's), Up fast to Up slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8310981, 19.3848246],
      [72.8300189, 19.3866468],
    ],
  },
  {
    why: "Vasai Road: our own crossover (not OSM's), Up fast to Up slow south of the platforms, 500 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8338747, 19.3786249],
      [72.8344757, 19.3770835],
    ],
  },
  {
    why: "Bhayandar: our own crossover (not OSM's), Down fast to Down slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8529675, 19.3080288],
      [72.8530614, 19.3053372],
    ],
  },
  {
    why: "Bhayandar: our own crossover (not OSM's), Up fast to Up slow north of the platforms, 275 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8528014, 19.3126833],
      [72.8526461, 19.3149965],
    ],
  },
  {
    why: "Bhayandar: our own crossover (not OSM's), Up fast to Up slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8530324, 19.308037],
      [72.8529974, 19.3063628],
    ],
  },
  {
    why: "Borivali: our own crossover (not OSM's), Down fast to Down slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8573216, 19.2314383],
      [72.8575881, 19.2341222],
    ],
  },
  {
    why: "Borivali: our own crossover (not OSM's), Down fast to Down slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8564851, 19.2270025],
      [72.8557318, 19.224466],
    ],
  },
  {
    why: "Borivali: our own crossover (not OSM's), Up fast to Up slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8574255, 19.2314237],
      [72.8575346, 19.2333489],
    ],
  },
  {
    why: "Borivali: our own crossover (not OSM's), Up fast to Up slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8566207, 19.2269778],
      [72.8559454, 19.2246906],
    ],
  },
  {
    why: "Nallasopara: our own crossover (not OSM's), Down fast to Down slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8184926, 19.4202401],
      [72.8179529, 19.422197],
    ],
  },
  {
    why: "Nallasopara: our own crossover (not OSM's), Down fast to Down slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8193181, 19.4158072],
      [72.8194673, 19.4136286],
    ],
  },
  {
    why: "Nallasopara: our own crossover (not OSM's), Up fast to Up slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8185321, 19.4202466],
      [72.818027, 19.4221107],
    ],
  },
  {
    why: "Nallasopara: our own crossover (not OSM's), Up fast to Up slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8193551, 19.4158124],
      [72.819511, 19.4136596],
    ],
  },
  {
    why: "Naigaon: our own crossover (not OSM's), Down fast to Down slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8454322, 19.3531724],
      [72.8444132, 19.3550121],
    ],
  },
  {
    why: "Naigaon: our own crossover (not OSM's), Down fast to Down slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8476676, 19.3492002],
      [72.8488052, 19.3466622],
    ],
  },
  {
    why: "Naigaon: our own crossover (not OSM's), Up fast to Up slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8454818, 19.3531965],
      [72.8444318, 19.3550907],
    ],
  },
  {
    why: "Naigaon: our own crossover (not OSM's), Up fast to Up slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8477185, 19.3492249],
      [72.8488688, 19.3466427],
    ],
  },
  {
    why: "Mira Road: our own crossover (not OSM's), Down fast to Down slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.855644, 19.2839916],
      [72.8553952, 19.2852215],
    ],
  },
  {
    why: "Mira Road: our own crossover (not OSM's), Down fast to Down slow south of the platforms, 275 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8562126, 19.2793008],
      [72.8562563, 19.2774058],
    ],
  },
  {
    why: "Mira Road: our own crossover (not OSM's), Up fast to Up slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8556902, 19.2839961],
      [72.8554333, 19.2852787],
    ],
  },
  {
    why: "Mira Road: our own crossover (not OSM's), Up fast to Up slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8562326, 19.2795289],
      [72.8562754, 19.2777241],
    ],
  },
  {
    why: "Dahisar: our own crossover (not OSM's), Down fast to Down slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8593108, 19.2516724],
      [72.8589116, 19.2537413],
    ],
  },
  {
    why: "Dahisar: our own crossover (not OSM's), Down fast to Down slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8594887, 19.247167],
      [72.859264, 19.2452972],
    ],
  },
  {
    why: "Dahisar: our own crossover (not OSM's), Up fast to Up slow north of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8593668, 19.2516767],
      [72.8589582, 19.2537899],
    ],
  },
  {
    why: "Dahisar: our own crossover (not OSM's), Up fast to Up slow south of the platforms, 250 m out, 1 in 12, so a train can cross over to the other Line of its direction there (#205)",
    service: 'crossover',
    transfersOnly: true,
    points: [
      [72.8595442, 19.2471666],
      [72.8593161, 19.2453147],
    ],
  },
  {
    why: 'Virar: our own crossover (not OSM\'s), Down slow onto Down fast south of the platforms, across the Up slow, so the Down slow\'s trains run on to Dahanu on the main line',
    service: 'crossover',
    points: [
      [72.8129076, 19.4496613],
      [72.8127546, 19.4510040],
    ],
  },
  {
    why: 'Virar: our own track (not OSM\'s), joining platform 1\'s to platform 2\'s, end to end along the west face of the island west of the main lines (#261)',
    service: 'siding',
    ontoSidings: true,
    points: [
      [72.811871, 19.454556],
      [72.811769, 19.45513],
    ],
  },
  {
    why: 'Virar: our own turnout (not OSM\'s), off the Down main into platform 3\'s track from the south (#261)',
    service: 'siding',
    ontoSidings: true,
    points: [
      [72.811908, 19.4550598],
      [72.811774, 19.455661],
    ],
  },
  {
    why: 'Virar: our own crossover (not OSM\'s), Up fast onto Up slow south of the platforms, across the Down fast, so the Up slow\'s trains from Dahanu reach their own Line',
    service: 'crossover',
    points: [
      [72.8132265, 19.4487994],
      [72.8133729, 19.4474086],
    ],
  },
]
