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
 * - `flyover`: the Harbour line's viaduct over the Western line between Bandra and
 *   Khar Road (#205), as the cab ride shows it: one concrete deck carrying both its
 *   tracks (the creek's, white railings) on capped columns along its ramps, none
 *   among the Western tracks, which one long span clears, a steel through truss.
 */
export type SpanKind = 'slab' | 'girder' | 'river' | 'creek' | 'flyover'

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
export const MAX_SPAN_M: Record<SpanKind, number> = { slab: 9.15, girder: 12.2, river: 18.3, creek: 30.5, flyover: 18.3 }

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

/**
 * A viaduct from fromM to toM: piers no more than its kind's span apart, but
 * none where `blocked` (among another line's tracks and masts), which one span
 * clears from the last clear spot before to the first after.
 */
export function planViaduct(fromM: number, toM: number, kind: SpanKind, blocked: (m: number) => boolean, stepM = 1): BridgePlan {
  const max = MAX_SPAN_M[kind]
  const piers: number[] = []
  let last = fromM
  let m = fromM
  while (m < toM) {
    // Where the next pier would go, at most a span on; back off to a clear spot, or on past a blocked stretch.
    let next = Math.min(toM, last + max)
    if (next >= toM) break
    let p = next
    while (p > last + stepM && blocked(p)) p -= stepM
    if (p <= last + stepM) {
      p = next
      while (p < toM && blocked(p)) p += stepM
      if (p >= toM) break
    }
    piers.push(p)
    last = p
    m = p
  }
  const joints = [fromM, ...piers, toM]
  const spans: Span[] = joints.slice(1).map((b, i) => ({ kind, fromM: joints[i], toM: b }))
  return { kind, spans, piers, abutments: [fromM, toM] }
}
