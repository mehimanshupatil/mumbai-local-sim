/*
 * What a railway bridge is built as, and where its spans, piers and abutments go
 * (#122), in metres along it: pure, so it is tested without a scene. A crossing
 * (OSM's rail bridge, railway-context.ts) is cut into equal spans no longer than
 * its kind allows; a pier stands at each joint and an abutment at each end.
 */

/**
 * - `slab`: precast prestressed concrete slabs, ballasted, one deck across the tracks
 *   side by side, as Western Railway now rebuilds its short bridges (Bridge 90,
 *   Virar-Vaitarna, 2024: 7 spans of 9.15 m; Bridge 61, Kandivali-Borivali, 2026).
 * - `girder`: open-deck plate girders a track to each (the maintainer's photos of
 *   the Mahim creek bridge, rebuilt in 2025).
 * - `river`: the same girders on longer spans and taller piers, an old bridge and a
 *   new one side by side (the maintainer's photos of the Vaitarna bridges).
 * - `creek`: a ballasted concrete deck on drum piers (the maintainer's photos of the
 *   Bhayander bridge over Vasai creek).
 */
export type SpanKind = 'slab' | 'girder' | 'river' | 'creek'

/** From this length an unnamed crossing is a creek's concrete deck. */
export const CREEK_MIN_M = 150
/** Rivers whose old girder bridge has a new one beside it (Vaitarna's bridge 92, 2026; Tansa's bridge 93). */
export const RIVER_BRIDGES = ['Vaitarna', 'Tansa']
/** OSM's names of the shorter bridges still on plate girders. */
export const GIRDER_BRIDGES = ['Mithi River', 'Valpu']

/**
 * Longest span of each kind: the slabs' 9.15 m (Bridge 90); Indian Railways' standard
 * girders (12.2, 18.3, 24.4, 30.5 m), Mahim's about 12 m between piers and the Vaitarna
 * bridges' about 18 m (the maintainer's photos); Vasai creek's long concrete spans.
 */
export const MAX_SPAN_M: Record<SpanKind, number> = { slab: 9.15, girder: 12.2, river: 18.3, creek: 30.5 }

export interface Span {
  kind: SpanKind
  fromM: number
  toM: number
}

export interface BridgePlan {
  kind: SpanKind
  spans: Span[]
  /** Where each pier stands, at the joints between spans. */
  piers: number[]
  /** Where the two abutments stand, at the crossing's ends. */
  abutments: [number, number]
}

/** What a crossing is built as, by its OSM name and length. */
export function bridgeKind(name: string | null, lengthM: number): SpanKind {
  if (name && RIVER_BRIDGES.includes(name)) return 'river'
  if (name && GIRDER_BRIDGES.includes(name)) return 'girder'
  return lengthM >= CREEK_MIN_M ? 'creek' : 'slab'
}

/** Cut a crossing from fromM to toM into equal spans of its kind, piers at the joints. */
export function planBridge(fromM: number, toM: number, kind: SpanKind): BridgePlan {
  const length = toM - fromM
  const n = Math.max(1, Math.ceil(length / MAX_SPAN_M[kind] - 1e-9))
  const step = length / n
  const spans: Span[] = []
  const piers: number[] = []
  for (let i = 0; i < n; i++) {
    spans.push({ kind, fromM: fromM + i * step, toM: i === n - 1 ? toM : fromM + (i + 1) * step })
    if (i > 0) piers.push(fromM + i * step)
  }
  return { kind, spans, piers, abutments: [fromM, toM] }
}
