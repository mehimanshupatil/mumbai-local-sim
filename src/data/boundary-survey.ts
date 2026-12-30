/**
 * What really stands along the railway's edge, where we have seen it: read
 * off a front-view cab ride from Churchgate (git-ignored, kept as reference
 * only), each frame placed by the stops it makes (Marine Lines, Charni Road,
 * Grant Road, Mumbai Central) and the time between them, so an end is good to
 * a hundred metres or so. Elsewhere the lineside keeps its own guess
 * (`wallStyle` in src/scene/lineside-equipment.ts). Only what the ride showed
 * plainly is here: the far side is mostly hidden behind other tracks and
 * standing rakes.
 */
export type BoundaryStyle = 'wall-precast' | 'wall-brick' | 'palisade'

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
]

/** The surveyed style at a chainage on one side, if the ride showed it. */
export function surveyedBoundary(c: number, side: 'east' | 'west'): BoundaryStyle | null {
  return BOUNDARY_SURVEY.find((s) => s.side === side && c >= s.alongM[0] && c <= s.alongM[1])?.style ?? null
}
