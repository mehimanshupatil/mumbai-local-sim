/**
 * Where each Track really is: its sideways offset from the Route centreline
 * along each Section, measured from OSM by `pnpm bake:tracks` (#51).
 *
 * + is left of travel, the normal Fleet and track-geometry offset along.
 * Track t of a Section is the t-th from the right, as the evenly spaced
 * fan it replaces numbered them, so `trackForLine` keeps its meaning.
 */
export interface TrackLayoutSection {
  fromM: number
  toM: number
  tracks: number
  /**
   * How many of the Tracks OSM has no rails for here (a Track still being
   * built is mapped as railway=construction, which the context bake drops):
   * laid 5 m beyond the real ones, on the side away from the other Routes.
   */
  added: number
  /** Chainage of the first sample; samples run past both ends of the Section. */
  startM: number
  /** One array per Track: offset in metres at startM + i * stepM. */
  offsets: number[][]
}

export interface TrackLayout {
  source: string
  stepM: number
  /** One per network Section, in the same order. */
  sections: TrackLayoutSection[]
  /**
   * Where a train on each Line is drawn, by Line id: its offset from the
   * centreline every `stepM` from chainage 0, along the real rails (see
   * linePaths in scripts/bake-tracks.ts). The Tracks above are for what
   * stands beside them: masts, signals, platforms, bridges.
   */
  lines: number[][]
  /**
   * Where `lines` runs off the baked rails between its samples (a turnout's
   * lead, a curve), and past both ends of the Route (a terminus's rails run
   * on to its buffers: `from` below 0, or runs beyond the last sample): the
   * path every `stepM` there, as runs of samples from chainage
   * `from * stepM`, in centimetres, each the change from the one before (the
   * first from 0). Elsewhere `lines` is right.
   */
  lineDetail?: { stepM: number; patches: { line: number; from: number; cm: number[] }[] }
  /**
   * Each car shed's stabling roads, by yard id: real OSM yard tracks, as
   * [lon, lat] polylines, one parked Rake to a road.
   */
  yards: Record<string, [number, number][][]>
  /**
   * Each car shed's building (#128), by yard id, where OSM maps one: its OSM
   * id (the city leaves it out, the car shed kit stands on it), its outline as
   * [lon, lat], how many of the yard's first roads run through it, and whether
   * those are our own (OSM runs fewer than two of its tracks through it).
   */
  sheds?: Record<string, ShedRecord>
  /**
   * Where a Rake turned round at a terminus is drawn as it works its next run
   * (src/sim/turnback.ts): it arrived on Line `from` and leaves on Line `to`
   * from where it stands, on `from`'s rails, crossing to `to`'s on the real
   * crossovers (turnbackPaths in scripts/bake-tracks.ts). One per Station,
   * pair of Lines and Rake length (`cars`, which sets where it stands): the
   * path every `lineDetail.stepM` from chainage `fromK * stepM` up, in
   * centimetres, each the change from the one before. Before the path in
   * travel it is on `from`, beyond it on `to`.
   */
  turnbacks?: TurnbackPath[]
  /**
   * Each terminal road (src/data/terminal-roads.ts): where a train running in
   * stops (`noseM`, the chainage its cab reaches), how long a Rake it takes,
   * and its paths in from a Line and out onto one along the real rails, as
   * `turnbacks` has them (way `in` from Line `line`, `out` onto it).
   */
  roads?: TerminalRoad[]
  /**
   * Where a train can cross over between the two Lines of one direction at a
   * Station, along the real rails (#205): leaving (`side` 'leave', beyond its
   * platform) or arriving (`'arrive'`, before it), from Line `from` onto Line
   * `to`. `startM`–`endM` is the chainage over which it is on neither Line's
   * own rails; the path (as turnbacks', from cut `fromK`) runs a little past
   * both ends of that.
   */
  transfers?: TransferPath[]
}

export interface TransferPath {
  station: string
  side: 'leave' | 'arrive'
  from: number
  to: number
  startM: number
  endM: number
  fromK: number
  cm: number[]
}

export interface TerminalRoad {
  station: string
  road: string
  noseM: number
  lengthM: number
  paths: { way: 'in' | 'out'; line: number; cars: number; fromK: number; cm: number[] }[]
}

export interface TurnbackPath {
  station: string
  from: number
  to: number
  cars: number
  fromK: number
  cm: number[]
}

/** A Track's offset at a chainage, interpolated between samples, held past the ends. */
export function offsetInSection(layout: TrackLayout, section: TrackLayoutSection, track: number, chainageM: number): number {
  const row = section.offsets[Math.max(0, Math.min(section.tracks - 1, track))]
  const f = Math.max(0, Math.min(row.length - 1, (chainageM - section.startM) / layout.stepM))
  const i = Math.floor(f)
  if (i >= row.length - 1) return row[row.length - 1]
  return row[i] + (row[i + 1] - row[i]) * (f - i)
}

/** The Section index containing a chainage. */
export function sectionIndexAt(layout: TrackLayout, chainageM: number): number {
  const { sections } = layout
  for (let i = 0; i < sections.length; i++) if (chainageM < sections[i].toM) return i
  return sections.length - 1
}

/** The outermost Track offsets at a chainage: [right, left]. */
export function spanAt(layout: TrackLayout, chainageM: number): [number, number] {
  const section = layout.sections[sectionIndexAt(layout, chainageM)]
  return [
    offsetInSection(layout, section, 0, chainageM),
    offsetInSection(layout, section, section.tracks - 1, chainageM),
  ]
}

export interface ShedRecord {
  building: string
  /** Other buildings OSM draws inside the shed's box, which the city leaves out too. */
  covers: string[]
  ring: [number, number][]
  inShed: number
  own: boolean
}
