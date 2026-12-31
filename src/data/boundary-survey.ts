/**
 * What really stands along the railway's edge, where we have seen it: read
 * off a front-view cab ride from Churchgate (git-ignored, kept as reference
 * only), each frame placed by the stops it makes (Marine Lines, Charni Road,
 * Grant Road, Mumbai Central) and the time between them, so an end is good to
 * a hundred metres or so. Elsewhere the lineside keeps its own guess
 * (`wallStyle` in src/scene/lineside-equipment.ts). Only what the ride showed
 * plainly is here: the far side is often hidden behind other tracks and
 * the trains running on them. Past Mumbai Central the ride is a fast train
 * running down the middle, so frames are placed by when each Station's name
 * comes up (Mahalaxmi, Lower Parel, Prabhadevi, Dadar, Matunga Road, Mahim,
 * Bandra, Khar Road, Santacruz, Vile Parle, Andheri and on) and by the road
 * flyovers overhead instead.
 */
/** `open`: nothing at all, scrub and fields right up to the ballast. */
export type BoundaryStyle = 'wall-precast' | 'wall-brick' | 'palisade' | 'open'

export interface BoundaryStretch {
  /** Which side of the line, east being a down train's right. */
  side: 'east' | 'west'
  /** Chainage, metres from Churchgate. */
  alongM: [number, number]
  style: BoundaryStyle
  /** What the ride shows there. */
  seen: string
}

export const BOUNDARY_SURVEY: BoundaryStretch[] = [
  {
    side: 'east',
    alongM: [150, 1100],
    style: 'palisade',
    seen: 'Churchgate to Marine Lines: past the platform ends a maroon steel palisade on a low plinth runs right beside the eastern track, to the covered way into Marine Lines.',
  },
  {
    side: 'east',
    alongM: [1400, 1950],
    style: 'palisade',
    seen: 'Marine Lines to Charni Road: the same palisade, with bushes behind it.',
  },
  {
    side: 'east',
    alongM: [2350, 3400],
    style: 'wall-brick',
    seen: 'Charni Road to Grant Road: a plastered wall, stained dark at its foot, and the backs of buildings.',
  },
  {
    side: 'west',
    alongM: [4800, 5650],
    style: 'wall-precast',
    seen: 'Mumbai Central to Mahalaxmi: a long wall of white precast panels beyond the slow tracks, old sheds behind it; the coaching yard fills the east side.',
  },
  {
    side: 'east',
    alongM: [6150, 6750],
    style: 'wall-brick',
    seen: 'Past Mahalaxmi: a dark weathered masonry wall beyond the eastern track, trees behind it.',
  },
  {
    side: 'west',
    alongM: [7950, 8750],
    style: 'wall-precast',
    seen: 'Lower Parel to Prabhadevi: a tall plain grey concrete wall, posters and paint on it toward Prabhadevi.',
  },
  {
    side: 'east',
    alongM: [7850, 8450],
    style: 'wall-brick',
    seen: 'Past Lower Parel: a low dark masonry wall on the east, grass beyond.',
  },
  {
    side: 'west',
    alongM: [9650, 9950],
    style: 'wall-brick',
    seen: 'Prabhadevi to Dadar: a low wall of rubble stone below a bank of trees.',
  },
  {
    side: 'east',
    alongM: [11850, 12650],
    style: 'wall-brick',
    seen: 'Matunga Road to Mahim: a low grey plastered wall, stained, with white blocks of flats behind it.',
  },
  {
    side: 'east',
    alongM: [13800, 14100],
    style: 'wall-brick',
    seen: 'Mahim to Bandra: a low dark wall with the mangroves behind it.',
  },
  {
    side: 'east',
    alongM: [15050, 15200],
    style: 'wall-precast',
    seen: 'Past Bandra, before the Harbour line rises: a plain grey concrete wall beyond the eastern track, palms behind it.',
  },
  {
    side: 'west',
    alongM: [15200, 15500],
    style: 'wall-precast',
    seen: 'Under the Harbour flyover: a long grey plastered wall beyond the western tracks, posters on it, pale blocks of flats behind.',
  },
  {
    side: 'east',
    alongM: [15750, 15900],
    style: 'palisade',
    seen: 'Into Khar Road: a rusty maroon palisade behind the bushes beyond the eastern track.',
  },
  {
    side: 'east',
    alongM: [19980, 20080],
    style: 'wall-precast',
    seen: 'Past Vile Parle: a dark grey concrete wall beyond the eastern track, blocks of flats behind it.',
  },
  {
    side: 'west',
    alongM: [20100, 20350],
    style: 'wall-precast',
    seen: 'Past Vile Parle, up to the Captain Gore flyover: a long low pale plastered wall beyond the western tracks, posters and graffiti on it, trees and flats behind.',
  },
  {
    side: 'west',
    alongM: [22900, 23500],
    style: 'wall-precast',
    seen: 'Andheri to Jogeshwari: a long grey concrete wall beyond the western tracks, blocks of flats behind.',
  },
  {
    side: 'east',
    alongM: [23000, 23500],
    style: 'wall-precast',
    seen: 'Andheri to Jogeshwari: a grey concrete wall beyond the eastern tracks too, huts and flats behind.',
  },
  {
    side: 'east',
    alongM: [28650, 28850],
    style: 'wall-brick',
    seen: 'Past the Veer Savarkar flyover toward Malad: an old grey stone wall beyond the eastern track, trees over it.',
  },
  {
    side: 'east',
    alongM: [31650, 32050],
    style: 'wall-precast',
    seen: 'Out of Kandivali: a plain grey concrete wall close beside the eastern track, stained dark along its foot, a long shed with a zigzag roof behind it.',
  },
  {
    side: 'east',
    alongM: [33650, 33900],
    style: 'wall-precast',
    seen: 'Past the FM Cariappa flyover into Borivali: a grey concrete wall beyond the eastern tracks under big hoardings.',
  },
  {
    side: 'east',
    alongM: [35850, 36100],
    style: 'wall-precast',
    seen: 'Past the Sudheer Phadke flyover into Dahisar: a pale grey wall close beside the eastern track, painted with adverts.',
  },
  {
    side: 'west',
    alongM: [36750, 39700],
    style: 'open',
    seen: 'Dahisar to Mira Road: no wall at all, scrub and trees right up to the ballast on both sides, under the C S Link Road bridge.',
  },
  {
    side: 'east',
    alongM: [36750, 39700],
    style: 'open',
    seen: 'Dahisar to Mira Road: open scrub on the east too, a few huts.',
  },
  {
    side: 'west',
    alongM: [40450, 41500],
    style: 'open',
    seen: 'Mira Road to the Mira-Bhayandar flyover: open ground beyond the western tracks, no wall, towers far off.',
  },
  {
    side: 'west',
    alongM: [43600, 47600],
    style: 'open',
    seen: 'Bhayandar to Naigaon, over the creek: palms, scrub and salt marsh up to the ballast, no wall on either side.',
  },
  {
    side: 'east',
    alongM: [43600, 47600],
    style: 'open',
    seen: 'Bhayandar to Naigaon: open on the east as well.',
  },
  {
    side: 'west',
    alongM: [48200, 51000],
    style: 'open',
    seen: 'Naigaon to Vasai Road: flat open grass and salt pans on both sides, no wall, until the goods yard before Vasai.',
  },
  {
    side: 'east',
    alongM: [48200, 51000],
    style: 'open',
    seen: 'Naigaon to Vasai Road: open on the east too.',
  },
  {
    side: 'west',
    alongM: [53800, 55500],
    style: 'open',
    seen: 'Past the Vasai flyover toward Nallasopara: salt pans and grass to the west, no wall.',
  },
  {
    side: 'east',
    alongM: [53800, 55500],
    style: 'open',
    seen: 'Toward Nallasopara: open grass beyond the eastern tracks, new towers far back.',
  },
  {
    side: 'west',
    alongM: [56700, 58200],
    style: 'wall-precast',
    seen: 'Past the Nalasopara flyover toward Virar: a long low blue-grey plastered wall beyond the western tracks, flats and sheds behind it.',
  },
  {
    side: 'east',
    alongM: [56900, 58200],
    style: 'open',
    seen: 'Toward Virar: dry grass and scrub beyond the eastern track, no wall, towers far back.',
  },
]

/**
 * The surveyed style at a chainage on one side, if the ride showed it. Where
 * it showed only the other side (the far side hidden behind tracks and
 * trains), that side's style: the railway fences both sides of a stretch
 * alike.
 */
export function surveyedBoundary(c: number, side: 'east' | 'west'): BoundaryStyle | null {
  const at = (sd: 'east' | 'west') => BOUNDARY_SURVEY.find((s) => s.side === sd && c >= s.alongM[0] && c <= s.alongM[1])?.style
  return at(side) ?? at(side === 'east' ? 'west' : 'east') ?? null
}
