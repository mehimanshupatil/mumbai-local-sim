/**
 * Derives renderable per-track polylines from the baked network and the
 * baked track layout: each Track is the corridor centreline offset by where
 * that Track really is (src/data/western-tracks.json, `pnpm bake:tracks`).
 * Pure geometry — no three.js or React.
 */
import { clamp } from 'es-toolkit'
import { MathUtils } from 'three'
import type { NetworkData } from '../data/network-types'
import { offsetInSection, sectionIndexAt, type TrackLayout, type TrackLayoutSection } from '../data/track-layout'
import type { Projection } from './projection'

export interface TrackPolyline {
  /** Scene-space [x, z] vertices. */
  points: [number, number][]
}

// The polyline helpers below mirror scripts/bake-network.ts, but in planar
// scene metres rather than WGS84 haversine — a fix to one likely applies to
// the other.

/** Cumulative planar length of a scene-space polyline, per vertex. */
export function cumulativeLength(points: [number, number][]): number[] {
  const out = [0]
  for (let i = 1; i < points.length; i++) {
    out.push(out[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  }
  return out
}

/** Segment index and clamped interpolation factor at cumulative length m. */
function segmentAt(lengths: number[], m: number): { i: number; t: number } {
  // Binary search — called per coach per frame at fleet scale.
  let lo = 1
  let hi = lengths.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (lengths[mid] < m) lo = mid + 1
    else hi = mid
  }
  const i = lo
  return { i, t: clamp((m - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1), 0, 1) }
}


/** Parallel copy of the polyline, offset by d metres to its left. */
export function offsetPolyline(points: [number, number][], d: number): [number, number][] {
  return points.map((p, i) => {
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(points.length - 1, i + 1)]
    const dx = next[0] - prev[0]
    const dy = next[1] - prev[1]
    const len = Math.hypot(dx, dy) || 1
    return [p[0] + (-dy / len) * d, p[1] + (dx / len) * d]
  })
}

/** A polyline a train can be posed on by baked chainage. */
export interface TrainTrack {
  points: [number, number][]
  lengths: number[]
  /** Scene metres per baked chainage metre (projection distortion, ~1). */
  scale: number
}

/** The corridor centerline offset sideways, measured for chainage lookup. */
export function buildTrainTrack(
  network: NetworkData,
  projection: Projection,
  offsetM: number,
): TrainTrack {
  const centerline = network.corridor.map(projection.toScene)
  const points = offsetM === 0 ? centerline : offsetPolyline(centerline, offsetM)
  const lengths = cumulativeLength(points)
  return { points, lengths, scale: lengths[lengths.length - 1] / network.lengthM }
}

/** Where a scene-space point lands on a track: distance along, offset across. */
export function projectOnTrack(
  track: TrainTrack,
  x: number,
  z: number,
): { alongM: number; lateralM: number } {
  const { points, lengths } = track
  let bestD2 = Infinity
  let alongM = 0
  let lateralM = 0
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz || 1
    const t = clamp(((x - ax) * dx + (z - az) * dz) / len2, 0, 1)
    const px = ax + t * dx
    const pz = az + t * dz
    const d2 = (x - px) ** 2 + (z - pz) ** 2
    if (d2 >= bestD2) continue
    const len = Math.sqrt(len2)
    bestD2 = d2
    alongM = lengths[i - 1] + t * len
    // Same normal convention as offsetPolyline: left of travel = (-dz, dx).
    lateralM = ((x - px) * -dz + (z - pz) * dx) / len
  }
  return { alongM, lateralM }
}

export interface TrackPose {
  x: number
  z: number
  /** Heading for a mesh whose long axis is local +z. */
  angleRad: number
}

/**
 * Position + heading at a baked chainage, shifted alongOffsetSceneM scene
 * metres along the track (e.g. trailing coaches of a rake). Beyond either
 * terminus the pose extrapolates along the end tangent, so a rake berthed
 * at a terminus lines up instead of piling onto the clamped endpoint.
 */
export function poseAt(track: TrainTrack, chainageM: number, alongOffsetSceneM = 0): TrackPose {
  const { points, lengths } = track
  const m = chainageM * track.scale + alongOffsetSceneM
  const { i, t } = segmentAt(lengths, m)
  const [ax, az] = points[i - 1]
  const [bx, bz] = points[i]
  const segLen = lengths[i] - lengths[i - 1] || 1
  // Signed overshoot past the polyline ends, in segment-fraction units.
  const overshoot = m < 0 ? m / segLen : m > lengths[lengths.length - 1] ? (m - lengths[lengths.length - 1]) / segLen : 0
  const f = t + overshoot
  return {
    x: ax + f * (bx - ax),
    z: az + f * (bz - az),
    angleRad: Math.atan2(bx - ax, bz - az),
  }
}

/**
 * How far the platform roads run past Churchgate (chainage 0) before the
 * buffer stops. Has to clear the deepest a dwelling rake's cab nose reaches
 * south of the station (~PLATFORM_NOSE_OFFSET_M + NOSE_L, see rake-geometry),
 * or a berthed train renders through its own buffers.
 */
export const TERMINUS_STUB_M = 360

/**
 * The stub of track south of Churchgate, the line's southern terminus, where
 * the corridor data stops but the platforms carry on.
 *
 * Parallel, and square-ended at the buffers. It used to taper: the roads
 * converged to a single point ~690 m out, on the theory that a terminus is a
 * throat. It is the opposite — a throat is where roads *gather* on the
 * approach from the country end, while past the platforms they simply stop,
 * each at its own buffer stop. Drawn as a taper it read as the four tracks
 * being bunched into a knot beyond the station.
 */
export function terminusStub(
  network: NetworkData,
  projection: Projection,
  layout: TrackLayout,
): { points: [number, number][]; buffer: [number, number]; angleRad: number }[] {
  const centerline = network.corridor.map(projection.toScene)
  const [ox, oz] = centerline[0]
  const [nx, nz] = centerline[1]
  const dx = nx - ox
  const dz = nz - oz
  const len = Math.hypot(dx, dz) || 1
  const dirX = dx / len
  const dirZ = dz / len
  const normX = -dz / len
  const normZ = dx / len
  const angleRad = Math.atan2(dirX, dirZ)
  const stubs: { points: [number, number][]; buffer: [number, number]; angleRad: number }[] = []
  const first = layout.sections[0]
  for (let t = 0; t < first.tracks; t++) {
    // Each road carries on straight from where its Track is at Churchgate.
    const off = offsetInSection(layout, first, t, 0)
    const at = (s: number): [number, number] => [
      ox - dirX * s + normX * off,
      oz - dirZ * s + normZ * off,
    ]
    // Sampled every TRACK_SAMPLE_M, like every Track, not as one 360 m
    // chord: the ballast strip under it follows these same points. Both take their height
    // from the terrain, so a track that chords a span the bed follows sinks
    // straight through it — which is exactly what a single-segment stub did,
    // by up to a few metres, burying the rails at the terminus.
    const points: [number, number][] = []
    for (let s = TERMINUS_STUB_M; s > 0; s -= TRACK_SAMPLE_M) points.push(at(s))
    stubs.push({ points, buffer: at(TERMINUS_STUB_M), angleRad })
  }
  return stubs
}

/** Eased 0 to 1 over x from 0 to 1 (three's smoothstep). */
export const smoothstep = (x: number): number => MathUtils.smoothstep(x, 0, 1)

/** Sample spacing along every drawn Track and the bed under them. */
const TRACK_SAMPLE_M = 10
/**
 * A Track with no rails of its own in the next Section ends at a turnout:
 * it runs on past the boundary and eases into the nearest Track there over
 * this far, so it diverges as a curve rather than stopping dead.
 */
const TURNOUT_M = 200
/** Two Sections' Tracks closer than this at their shared boundary are the same rails. */
const SAME_RAILS_M = 1.5

/** The Track of `section` nearest `offsetM` at a chainage, and how far off it is. */
function nearestTrack(
  layout: TrackLayout,
  section: TrackLayoutSection,
  chainageM: number,
  offsetM: number,
): { track: number; gapM: number } {
  let best = { track: 0, gapM: Infinity }
  for (let t = 0; t < section.tracks; t++) {
    const gapM = Math.abs(offsetInSection(layout, section, t, chainageM) - offsetM)
    if (gapM < best.gapM) best = { track: t, gapM }
  }
  return best
}

/**
 * One polyline per Track per Section, where the Track really is (#51).
 *
 * Where a Section boundary changes the Track count, the Tracks the two
 * Sections share are the same rails and meet at the boundary on their own;
 * a Track only one side has ends at a turnout into its nearest neighbour,
 * beyond the boundary (TURNOUT_M) — a diverging-curve throat, with no moving
 * parts.
 */
export function buildTrackPolylines(
  network: NetworkData,
  projection: Projection,
  layout: TrackLayout,
): TrackPolyline[] {
  const centre = buildTrainTrack(network, projection, 0)
  const { sections } = layout
  const out: TrackPolyline[] = []
  sections.forEach((section, s) => {
    const prev = sections[s - 1]
    const next = sections[s + 1]
    for (let t = 0; t < section.tracks; t++) {
      const own = (c: number) => offsetInSection(layout, section, t, c)
      const join = (other: TrackLayoutSection | undefined, at: number) => {
        if (!other) return null
        const n = nearestTrack(layout, other, at, own(at))
        return n.gapM > SAME_RAILS_M ? n.track : null
      }
      const startJoin = join(prev, section.fromM)
      const endJoin = join(next, section.toM)
      const from = section.fromM - (startJoin === null ? 0 : TURNOUT_M)
      const to = Math.min(network.lengthM, section.toM + (endJoin === null ? 0 : TURNOUT_M))
      const points: [number, number][] = []
      for (let c = from; ; c = Math.min(to, c + TRACK_SAMPLE_M)) {
        let off = own(c)
        if (startJoin !== null && c < section.fromM) {
          const into = offsetInSection(layout, prev!, startJoin, c)
          off += smoothstep((section.fromM - c) / TURNOUT_M) * (into - off)
        }
        if (endJoin !== null && c > section.toM) {
          const into = offsetInSection(layout, next!, endJoin, c)
          off += smoothstep((c - section.toM) / TURNOUT_M) * (into - off)
        }
        const pose = poseAt(centre, c)
        points.push([pose.x - Math.cos(pose.angleRad) * off, pose.z + Math.sin(pose.angleRad) * off])
        if (c >= to) break
      }
      out.push({ points })
    }
  })
  return out
}

/** Where every Track of the Section at a chainage is, right to left. */
export function trackOffsetsAt(layout: TrackLayout, chainageM: number): number[] {
  const section = layout.sections[sectionIndexAt(layout, chainageM)]
  return Array.from({ length: section.tracks }, (_, t) => offsetInSection(layout, section, t, chainageM))
}
