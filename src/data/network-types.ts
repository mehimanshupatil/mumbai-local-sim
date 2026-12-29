/**
 * Line-agnostic baked network data. One JSON file per line (western.json,
 * central.json, ...), produced offline by scripts/bake-network.ts — never
 * fetched at runtime.
 *
 * Coordinates are true-scale WGS84; chainage is metres along the corridor
 * centerline from the origin terminus. The scene draws them at the same real
 * scale (ADR 0005).
 */
import type { LonLat } from './geo'

export interface StationRecord {
  id: string
  name: string
  nameMr: string
  /** Hindi, as OSM spells it; the Marathi where OSM has none. */
  nameHi: string
  lat: number
  lon: number
  /** Distance along the corridor centerline from the origin terminus. */
  chainageM: number
  /** True if fast services halt here. */
  fastHalt: boolean
}

/** Contiguous stretch of corridor with a constant number of running tracks. */
export interface TrackSection {
  fromM: number
  toM: number
  tracks: number
}

/**
 * A real EMU car shed / yard where terminated rakes stable, verified against
 * OSM (not invented placements — see ticket #17).
 */
export interface YardRecord {
  id: string
  name: string
  lat: number
  lon: number
  /** Nearest point on the corridor centerline, in metres from the origin
   * terminus — where the siding branches off the running lines. */
  chainageM: number
  /** Siding centerline as [lon, lat] pairs, ordered from its corridor
   * junction outward into the yard. */
  siding: LonLat[]
}

/** Two Lines running the same way drawn on one rail from `fromM` to `toM` (src/sim/rail-shares.ts). */
export interface RailShare {
  /** The two Lines, lower first. */
  a: number
  b: number
  fromM: number
  toM: number
}

export interface NetworkData {
  line: string
  name: string
  /** Total corridor centerline length in metres. */
  lengthM: number
  /** Ordered origin → far terminus. */
  stations: StationRecord[]
  /** Corridor centerline as [lon, lat] pairs, ordered origin → far terminus. */
  corridor: LonLat[]
  /** Ordered, contiguous, covering [0, lengthM]. */
  sections: TrackSection[]
  /** Real car sheds/yards along the corridor, for parking terminated rakes. */
  yards: YardRecord[]
  /**
   * Where the baked track layout draws two Lines on one rail (src/sim/rail-shares.ts):
   * not in the JSON, attached from the layout by app-data.
   */
  railShares?: RailShare[]
  /** ISO date of the bake, for provenance only. */
  bakedAt: string
  source: string
}
