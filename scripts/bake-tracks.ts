/**
 * pnpm bake:tracks — where each Track really is, from OSM (#51).
 *
 * The network bake gives the Route as one centreline plus a Track count per
 * Section, and the scene used to fan the Tracks out from it at a fixed
 * spacing. The real tracks are neither centred on that line nor evenly
 * spaced, so this bake measures them: every STEP_M along each Section it cuts
 * across the corridor, finds where the OSM running rails (public/context,
 * baked by `pnpm bake:context`) cross the cut, and picks the Section's Tracks
 * out of them. The result is each Track's sideways offset from the centreline,
 * in the scene's own convention (+ is left of travel, the normal Fleet and
 * track-geometry use), written to src/data/western-tracks.json.
 *
 * The OSM rails include other Routes laid alongside (the Harbour line from
 * Mahim to Goregaon, the Central line at Dadar, the freight corridor north of
 * Virar). Named ones are dropped; unnamed ones are told apart by continuity:
 * each cut picks a run of N adjacent crossings, chosen over the whole Section
 * at once so the Tracks move least from cut to cut. A cut nothing fits is
 * filled in from its neighbours.
 *
 * Reads only committed files, so it needs no network and no cache:
 * `--check` compares a fresh bake with the committed file, and so does
 * src/data/track-layout.test.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeContext } from '../src/data/context'
import { decodeBlock, type RailsIndex } from '../src/data/rails-blocks'
import type { NetworkData } from '../src/data/network-types'
import { type TrackLayout, type TrackLayoutSection, type TurnbackPath } from '../src/data/track-layout'
import { createProjection } from '../src/scene/projection'
import { PLATFORM_NOSE_OFFSET_M, trackLateralAtChainage } from '../src/scene/rake-geometry'
import { rakeLengthM } from '../src/scene/rake-coaches'
import { corridorLocator, platformOutlines } from '../src/scene/railway-context'
import { stopKey, stopMarks } from '../src/scene/stop-marks'
import { buildRealDay, possibleTurns, type RealService } from '../src/sim/turnback'
import { buildTrainTrack, poseAt, type TrainTrack } from '../src/scene/track-geometry'
import { trackForLine } from '../src/sim/lines'
import { YARD_CAPACITY } from '../src/sim/simulate'

const ROOT = resolve(fileURLToPath(import.meta.url), '../..')
const NETWORK = resolve(ROOT, 'src/data/western.json')
const RAILWAY = resolve(ROOT, 'public/context/railway.pbf')
const RAILS = resolve(ROOT, 'public/context/rails')
const TIMETABLE = resolve(ROOT, 'src/data/western-real-timetable.json')
const OUT = resolve(ROOT, 'src/data/western-tracks.json')

/** Distance between cuts. */
const STEP_M = 25
/** How far either side of the centreline a cut looks for rails. */
const CUT_HALF_M = 45
/**
 * How far each Section's offsets run past its ends, so a Rake easing between
 * two Sections' Tracks has both sides' offsets wherever it is in the easing.
 * At least TRACK_SHIFT_M in rake-geometry.
 */
export const SECTION_MARGIN_M = 500
/** Crossings closer than this are one track mapped twice. */
const SAME_TRACK_M = 1.5
/** Crossings closer than this are not two neighbouring running tracks. */
const MIN_SPACING_M = 3.4
/**
 * Track centres are at least this far apart in the result: enough for two
 * 3.66 m coaches to pass with a hand's width between them. OSM tracks are
 * traced from imagery and come closer in places; they are eased apart.
 */
export const MIN_TRACK_CENTRES_M = 4
/** A Line's path is refined along the baked rails at this step, where it differs from its STEP_M path. */
export const LINE_DETAIL_STEP_M = 5
/** Rails closer than MIN_TRACK_CENTRES_M for at least this long are eased apart (see linePaths). */
const EASE_MIN_RUN_M = 100
/**
 * Binomial (1 2 1) passes over the LINE_DETAIL_STEP_M path. On a baked rail
 * the offset is already smooth and barely moves; where the path has to leave
 * the rails (more Lines than rails, a Track OSM lacks) it rounds the corner.
 */
const FINE_SMOOTH_PASSES = 6
/** A refined sample is kept where it differs from the STEP_M path by more than this. */
const DETAIL_MIN_M = 0.06
/**
 * Where OSM maps fewer Western tracks than the Section has (a Track still
 * being built is mapped as railway=construction, which the context bake does
 * not keep), the missing Tracks are laid this far apart beyond the real ones,
 * on the side away from the other Routes.
 */
const ADDED_SPACING_M = 5
/** A Section counts as short of tracks when fewer than this share of its cuts find them all. */
const ENOUGH_EXACT = 0.25
/**
 * A Line's path along the rails (`linePaths`): what a 5 m sample costs it.
 * Every metre it moves sideways from one sample to the next costs
 * STEP_WEIGHT times its square; every sample off the rails costs
 * OFF_RAIL_COST; and it is pulled toward its Section's Track by
 * TARGET_WEIGHT times the squared distance, capped at TARGET_CAP_M: far
 * enough off that the Track is plainly not these rails (a station's splay, a
 * crossover the Sections put elsewhere), the rails win, and only staying off
 * its Track for some hundreds of metres moves it.
 */
const OFF_RAIL_COST = 1.8
const TARGET_WEIGHT = 0.02
const TARGET_CAP_M = 4
const STEP_WEIGHT = 10
/**
 * The most a Line moves sideways in STEP_M, as a test checks: a crossover's
 * angle, about 1 in 8.
 */
export const MAX_LINE_STEP_M = 4
/**
 * The most it moves from one 5 m sample to the next without paying
 * LEAP_COST: a 1 in 8.5 lead moves 0.6 m in 5 m, and the centreline's own
 * curves add a little. Not barred: barred, a rail that ends further than that
 * from where its Line should be is a dead end, and the only paths left keep
 * off it altogether.
 */
const FINE_MAX_STEP_M = 1
const LEAP_COST = 2000
/**
 * A rail a Line running the other way already takes: dearer than leaving the
 * rails, so two trains are never drawn on one rail coming at each other.
 * Lines running the same way may share one, as fast and through trains
 * really do where the through Tracks have not begun yet.
 */
const TAKEN_RAIL_COST = 8
/**
 * A rail a Line running the same way takes, where the Sections give the two
 * Lines Tracks of their own (within SHARE_NEAR_M): per sample, above the most
 * a Line pays for being off its Track (TARGET_WEIGHT * TARGET_CAP_M ** 2), so
 * a Line that joins another's rail crosses back at the first crossover that
 * takes it home. Without it Slow Up joined Fast Up's rail out of Churchgate
 * and stayed on it to Virar, 59 km, the two drawn through each other.
 */
const SHARED_RAIL_COST = 0.5
/**
 * How near a Section with fewer Tracks two Lines may share a rail anyway:
 * Lines that share a Track there close up onto one rail on the way in, as
 * Slow Up and Fast Up do into Virar.
 */
const SHARE_NEAR_M = 2000
/**
 * How far each Line's path runs on past both ends of the Route: a train
 * standing at Churchgate reaches 140 m past chainage 0, on rails that curve
 * to their buffers (stored as detail, from below 0: TrackLayout.lineDetail).
 */
const LINE_END_M = 300
/**
 * Passing through a Line running the other way, between two samples: never,
 * if there is any other way. Moving onto its rail (within SAME_RAIL_M / 2)
 * costs half, and off it half, so crossing it by sharing its rail a while
 * costs as much as crossing it outright.
 */
const CROSSING_COST = 1000
/** Within this, two Lines are on the same rail. */
const SAME_RAIL_M = 2
/**
 * How far either side of the centreline a Line's path looks for rails: wider
 * than the Tracks' cut, as a station's fast lines can swing out past it
 * around the platforms (Bhayandar's, by some 50 m).
 */
export const LINE_CUT_HALF_M = 80
/** Every Line a Service can be booked on (LINE_* in src/sim/types.ts). */
const LINE_IDS = [0, 1, 2, 3, 4, 5]
/** A car shed's stabling roads are its real yard tracks within this of it. */
const YARD_REACH_M = 1500
/** A stabling road holds a 12-coach Rake (282 m) with room either end. */
export const MIN_YARD_ROAD_M = 322

/** Named rails of other Routes running alongside. */
const OTHER_ROUTE = /central|harbour|freight|pune/i

type Point = [number, number]
interface Segment {
  a: Point
  b: Point
}

/**
 * Running rails as scene-space segments: the Western Route's, or (`other`)
 * the named rails of the Routes alongside it.
 */
function runningRails(project: (p: [number, number]) => Point, other: boolean): Segment[] {
  const fc = decodeContext(readFileSync(RAILWAY))
  const out: Segment[] = []
  for (const f of fc.features) {
    const t = f.properties
    if (t.railway !== 'rail' || t.service) continue
    if ((OTHER_ROUTE.test(String(t.name ?? '')) || t.ref === 'WDFC') !== other) continue
    const g = f.geometry
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) {
        out.push({ a: project(line[i - 1] as [number, number]), b: project(line[i] as [number, number]) })
      }
    }
  }
  return out
}

/**
 * The baked rails' track centrelines (`pnpm bake:rails`): OSM's, smoothed,
 * with every turnout's lead curve from its real toe. What a train is drawn on.
 */
function bakedCentrelines(): Segment[] {
  const index = JSON.parse(readFileSync(resolve(RAILS, 'index.json'), 'utf8')) as RailsIndex
  const chunks = new Map<number, { s0: number; points: Point[] }[]>()
  for (const k of index.blocks)
    for (const r of decodeBlock(readFileSync(resolve(RAILS, `${k}.json`), 'utf8')).routes)
      chunks.set(r.id, [...(chunks.get(r.id) ?? []), r])
  const out: Segment[] = []
  for (const list of [...chunks.keys()].sort((a, b) => a - b).map((id) => chunks.get(id)!)) {
    list.sort((a, b) => a.s0 - b.s0)
    const points = list.flatMap((c) => c.points)
    for (let i = 1; i < points.length; i++)
      if (points[i][0] !== points[i - 1][0] || points[i][1] !== points[i - 1][1]) out.push({ a: points[i - 1], b: points[i] })
  }
  return out
}

/** Which side of another Line an offset is on: 0 on its rail. */
const sideOf = (d: number) => (d > SAME_RAIL_M / 2 ? 1 : d < -SAME_RAIL_M / 2 ? -1 : 0)

/** `passes` of a (1 2 1)/4 filter, the ends held. */
function smoothed(path: number[], passes: number): number[] {
  let p = path
  for (let k = 0; k < passes; k++) p = p.map((v, i) => (i === 0 || i === p.length - 1 ? v : (p[i - 1] + 2 * v + p[i + 1]) / 4))
  return p
}

/** A uniform grid over the segments, for cutting fast. */
function indexSegments(segments: Segment[], cell: number) {
  const grid = new Map<string, number[]>()
  segments.forEach((s, i) => {
    const [x0, x1] = [Math.min(s.a[0], s.b[0]), Math.max(s.a[0], s.b[0])]
    const [z0, z1] = [Math.min(s.a[1], s.b[1]), Math.max(s.a[1], s.b[1])]
    for (let x = Math.floor(x0 / cell); x <= Math.floor(x1 / cell); x++) {
      for (let z = Math.floor(z0 / cell); z <= Math.floor(z1 / cell); z++) {
        const key = `${x},${z}`
        const list = grid.get(key)
        if (list) list.push(i)
        else grid.set(key, [i])
      }
    }
  })
  return (p: Point, q: Point): number[] => {
    const seen = new Set<number>()
    for (let x = Math.floor(Math.min(p[0], q[0]) / cell); x <= Math.floor(Math.max(p[0], q[0]) / cell); x++) {
      for (let z = Math.floor(Math.min(p[1], q[1]) / cell); z <= Math.floor(Math.max(p[1], q[1]) / cell); z++) {
        for (const i of grid.get(`${x},${z}`) ?? []) seen.add(i)
      }
    }
    return [...seen].sort((a, b) => a - b)
  }
}

/** Where the rails cross the cut through `centre` along `normal`: offsets, ascending, deduplicated. */
function crossings(
  segments: Segment[],
  near: ReturnType<typeof indexSegments>,
  centre: Point,
  normal: Point,
  halfM = CUT_HALF_M,
  /** Crossings closer than this are one rail: OSM draws some twice. */
  sameM = SAME_TRACK_M,
): number[] {
  const p: Point = [centre[0] - normal[0] * halfM, centre[1] - normal[1] * halfM]
  const q: Point = [centre[0] + normal[0] * halfM, centre[1] + normal[1] * halfM]
  const d: Point = [q[0] - p[0], q[1] - p[1]]
  const out: number[] = []
  for (const i of near(p, q)) {
    const { a, b } = segments[i]
    const r: Point = [b[0] - a[0], b[1] - a[1]]
    const den = r[0] * d[1] - r[1] * d[0]
    if (Math.abs(den) < 1e-9) continue
    const w: Point = [p[0] - a[0], p[1] - a[1]]
    const t = (w[0] * d[1] - w[1] * d[0]) / den
    const u = (w[0] * r[1] - w[1] * r[0]) / den
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push((u - 0.5) * 2 * halfM)
  }
  out.sort((x, y) => x - y)
  return out.filter((v, i) => i === 0 || v - out[i - 1] > sameM)
}

function evenlySpaced(o: number[]): boolean {
  for (let i = 1; i < o.length; i++) if (o[i] - o[i - 1] < MIN_SPACING_M) return false
  return true
}

/**
 * Ease Tracks apart to MIN_TRACK_CENTRES_M, each too-close pair split evenly
 * about its midpoint, repeated until no pair is too close (a push can close
 * the next gap along).
 */
function spreadApart(row: number[]): number[] {
  const out = row.slice()
  for (let pass = 0; pass < out.length * 2; pass++) {
    let moved = false
    for (let t = 1; t < out.length; t++) {
      const short = MIN_TRACK_CENTRES_M - (out[t] - out[t - 1])
      if (short <= 1e-6) continue
      out[t - 1] -= short / 2
      out[t] += short / 2
      moved = true
    }
    if (!moved) break
  }
  return out
}

/** Linear interpolation of per-track rows between two samples. */
function lerpRow(a: number[], b: number[], t: number): number[] {
  return a.map((v, i) => v + (b[i] - v) * t)
}

/** Centred, evenly spaced Tracks: what the scene drew before, and the fallback. */
function fanned(n: number, spacingM: number): number[] {
  return Array.from({ length: n }, (_, t) => (t - (n - 1) / 2) * spacingM)
}

/**
 * Where the Western Route's OSM running rails (or every baked track
 * centreline, `baked`) cross the corridor at a chainage, as offsets: what the
 * bake fits the Tracks to, for tests to check the result against.
 */
export function railCrossingsAt(halfM = CUT_HALF_M, of: 'osm' | 'baked' = 'osm'): (chainageM: number) => number[] {
  const network = JSON.parse(readFileSync(NETWORK, 'utf8')) as NetworkData
  const projection = createProjection(network)
  const centre = buildTrainTrack(network, projection, 0)
  const segments = of === 'osm' ? runningRails(projection.toScene, false) : bakedCentrelines()
  const near = indexSegments(segments, of === 'osm' ? 200 : 50)
  return (chainageM) => {
    const pose = poseAt(centre, chainageM)
    return crossings(segments, near, [pose.x, pose.z], [-Math.cos(pose.angleRad), Math.sin(pose.angleRad)], halfM, of === 'osm' ? SAME_TRACK_M : 0.02)
  }
}

/**
 * Each car shed's stabling roads: the YARD_CAPACITY yard or siding tracks
 * nearest it that are long enough for a Rake, as OSM has them. They replace
 * roads the scene used to lay out by itself beside the running lines.
 */
function yardRoads(network: NetworkData, project: (p: [number, number]) => Point): Record<string, [number, number][][]> {
  const fc = decodeContext(readFileSync(RAILWAY))
  const tracks: { coords: [number, number][]; points: Point[]; lengthM: number }[] = []
  for (const f of fc.features) {
    const t = f.properties
    if (t.railway !== 'rail' || (t.service !== 'yard' && t.service !== 'siding')) continue
    const g = f.geometry
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []
    for (const line of lines) {
      const coords = line.map((p) => [p[0], p[1]] as [number, number])
      const points = coords.map(project)
      let lengthM = 0
      for (let i = 1; i < points.length; i++) lengthM += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
      if (lengthM >= MIN_YARD_ROAD_M) tracks.push({ coords, points, lengthM })
    }
  }
  const out: Record<string, [number, number][][]> = {}
  for (const yard of network.yards) {
    const [yx, yz] = project([yard.lon, yard.lat])
    const near = tracks
      .map((t) => ({ t, d: Math.min(...t.points.map(([x, z]) => Math.hypot(x - yx, z - yz))) }))
      .filter((n) => n.d <= YARD_REACH_M)
      .sort((a, b) => a.d - b.d || b.t.lengthM - a.t.lengthM)
      .slice(0, YARD_CAPACITY)
    out[yard.id] = near.map((n) => n.t.coords.map(([lon, lat]) => [Math.round(lon * 1e7) / 1e7, Math.round(lat * 1e7) / 1e7]))
  }
  return out
}

export interface SectionReport {
  fromM: number
  toM: number
  tracks: number
  /** Tracks OSM does not have here, laid beside the real ones. */
  added: number
  cuts: number
  /** Cuts whose crossings were exactly the Section's Tracks. */
  exact: number
  /** Cuts fitted from a larger set of crossings by continuity. */
  fitted: number
  /** Cuts filled in from their neighbours. */
  filled: number
}

export function bake(): { layout: TrackLayout; report: SectionReport[] } {
  const network = JSON.parse(readFileSync(NETWORK, 'utf8')) as NetworkData
  const projection = createProjection(network)
  const centre = buildTrainTrack(network, projection, 0)
  const segments = runningRails(projection.toScene, false)
  const near = indexSegments(segments, 200)
  const others = runningRails(projection.toScene, true)
  const nearOthers = indexSegments(others, 200)

  const sections: TrackLayoutSection[] = []
  const report: SectionReport[] = []
  for (const section of network.sections) {
    const startM = Math.max(-SECTION_MARGIN_M, Math.floor((section.fromM - SECTION_MARGIN_M) / STEP_M) * STEP_M)
    const endM = Math.min(network.lengthM + SECTION_MARGIN_M, section.toM + SECTION_MARGIN_M)
    const cuts: number[][] = []
    /** Which side the other Routes are on, summed over the Section. */
    let otherSide = 0
    for (let m = startM; m <= endM; m += STEP_M) {
      const pose = poseAt(centre, m)
      const at: Point = [pose.x, pose.z]
      const normal: Point = [-Math.cos(pose.angleRad), Math.sin(pose.angleRad)]
      cuts.push(crossings(segments, near, at, normal))
      if (m >= section.fromM && m <= section.toM) {
        for (const o of crossings(others, nearOthers, at, normal)) otherSide += Math.sign(o)
      }
    }
    const inSection = (i: number) => {
      const m = startM + i * STEP_M
      return m >= section.fromM && m <= section.toM
    }
    // How many Tracks OSM actually has here: the Section's count, unless too
    // few cuts find that many, in which case the most common smaller count.
    const counts = cuts.filter((_, i) => inSection(i)).map((c) => c.length)
    const share = (k: number) => counts.filter((c) => c === k).length / Math.max(1, counts.length)
    let n = section.tracks
    if (share(n) < ENOUGH_EXACT) {
      n = 1
      for (let k = 2; k < section.tracks; k++) if (share(k) >= share(n)) n = k
    }
    const added = section.tracks - n
    // Added Tracks go on the side away from the other Routes (+ is left).
    const addSide = otherSide > 0 ? -1 : 1

    // Each cut offers every run of n adjacent, sensibly spaced crossings as a
    // candidate. Of all the ways to pick one candidate per cut, take the one
    // whose Tracks move least from cut to cut, over the whole Section at once
    // (Viterbi over the cuts): the real rails are the smooth path, and
    // switching to another set of rails costs a jump. Choosing cut by cut
    // could not see that, and slid the Tracks from one rail to the next
    // wherever a station adds a platform line, as at Borivali.
    const candidates = cuts.map((c) => {
      const out: number[][] = []
      for (let s0 = 0; s0 + n <= c.length; s0++) {
        const run = c.slice(s0, s0 + n)
        if (evenlySpaced(run)) out.push(run)
      }
      return out
    })
    const usable = candidates.map((c, i) => (c.length ? i : -1)).filter((i) => i >= 0)
    const exact = usable.filter((i) => inSection(i) && cuts[i].length === n).length
    const step = (a: number[], b: number[]) => a.reduce((e, v, t) => e + (v - b[t]) ** 2, 0) / n
    const cost: number[][] = []
    const from: number[][] = []
    usable.forEach((i, u) => {
      cost[u] = candidates[i].map(() => 0)
      from[u] = candidates[i].map(() => -1)
      if (u === 0) return
      const prev = candidates[usable[u - 1]]
      candidates[i].forEach((run, k) => {
        let best = Infinity
        prev.forEach((p, a) => {
          const c = cost[u - 1][a] + step(p, run)
          if (c < best) {
            best = c
            from[u][k] = a
          }
        })
        cost[u][k] = best
      })
    })
    const fittedRows: (number[] | null)[] = cuts.map(() => null)
    if (usable.length) {
      const last = usable.length - 1
      let k = cost[last].indexOf(Math.min(...cost[last]))
      for (let u = last; u >= 0; u--) {
        fittedRows[usable[u]] = candidates[usable[u]][k]
        k = from[u][k]
      }
    }
    const fitted = usable.filter((i) => inSection(i)).length - exact
    let filled = 0
    // Anything still unknown: interpolate between known cuts, hold at the ends.
    const known = fittedRows.map((r, i) => (r ? i : -1)).filter((i) => i >= 0)
    const offsets: number[][] = []
    for (let i = 0; i < cuts.length; i++) {
      let row = fittedRows[i]
      if (!row) {
        if (inSection(i)) filled++
        const lo = known.filter((k) => k < i).at(-1)
        const hi = known.find((k) => k > i)
        if (lo === undefined && hi === undefined) row = fanned(n, 5)
        else if (lo === undefined) row = fittedRows[hi!]!
        else if (hi === undefined) row = fittedRows[lo]!
        else row = lerpRow(fittedRows[lo]!, fittedRows[hi]!, (i - lo) / (hi - lo))
      }
      offsets.push(row)
    }
    // Light smoothing: OSM vertices are not surveyed track, and a 0.5 m
    // wobble every 25 m reads as a train shimmying down a straight.
    const smooth = offsets.map((_, i) => {
      const win = offsets.slice(Math.max(0, i - 2), i + 3)
      return Array.from({ length: n }, (_, t) => win.reduce((s, r) => s + r[t], 0) / win.length)
    })
    const full = smooth.map((r) => {
      const row = r.slice()
      for (let k = 1; k <= added; k++) {
        row.push(addSide > 0 ? r[n - 1] + k * ADDED_SPACING_M : r[0] - k * ADDED_SPACING_M)
      }
      return spreadApart(row.sort((a, b) => a - b))
    })
    sections.push({
      fromM: section.fromM,
      toM: section.toM,
      tracks: section.tracks,
      added,
      startM,
      // Transposed: one array per Track, rounded to the centimetre.
      offsets: Array.from({ length: section.tracks }, (_, t) => full.map((r) => Math.round(r[t] * 100) / 100)),
    })
    report.push({
      fromM: section.fromM,
      toM: section.toM,
      tracks: section.tracks,
      added,
      cuts: cuts.filter((_, i) => inSection(i)).length,
      exact,
      fitted,
      filled,
    })
  }
  const layout: TrackLayout = {
    source: 'OpenStreetMap contributors, ODbL, via public/context (pnpm bake:context)',
    stepM: STEP_M,
    sections,
    lines: [],
    yards: yardRoads(network, projection.toScene),
  }
  const baked = bakedCentrelines()
  const paths = linePaths(network, centre, { segments: baked, near: indexSegments(baked, 50) }, layout)
  layout.lines = paths.lines
  layout.lineDetail = paths.detail
  layout.turnbacks = turnbackPaths(network, centre, { segments: baked, near: indexSegments(baked, 50) }, layout, projection)
  return { layout, report }
}

/** A turnback's path holds its arrival Line this far behind the standing Rake and in front of it. */
const TURNBACK_REAR_M = 20
const TURNBACK_FRONT_M = 5
/** It is on its own Line by this far beyond where its nose stood, and for the last TURNBACK_LAND_M of it. */
const TURNBACK_REACH_M = 2500
const TURNBACK_LAND_M = 50
/**
 * The most a turnback's path moves sideways between samples (before
 * smoothing) and still counts as on the rails: a turnout's lead and the
 * centreline's curves stay under it; a hop from one track to the next, where
 * no crossover joins them, is a Track spacing.
 */
const TURNBACK_MAX_STEP_M = 1.6

/**
 * Each turnback's path (TrackLayout.turnbacks): where a Rake that arrived at
 * a terminus on one Line is drawn leaving on another. It stands where it
 * stopped (the arrival's stop mark, from the real platforms, as the scene
 * places it: src/scene/stop-marks.ts), so the path holds the arrival Line's
 * rails along the whole Rake and a little past its new front; then the same
 * Viterbi as linePaths along the baked rails, moving only as a train through
 * a turnout can, wanting the departure Line's rails, which it holds again
 * for the last of it: it crosses at the first crossovers that take it there.
 */
function turnbackPaths(
  network: NetworkData,
  centre: TrainTrack,
  baked: { segments: Segment[]; near: ReturnType<typeof indexSegments> },
  layout: TrackLayout,
  projection: ReturnType<typeof createProjection>,
): TurnbackPath[] {
  const services = (JSON.parse(readFileSync(TIMETABLE, 'utf8')) as { services: RealService[] }).services
  const day = buildRealDay(network, services)
  const railway = decodeContext(readFileSync(RAILWAY))
  const platforms = platformOutlines(railway, projection, corridorLocator(centre), network).map((p) => p.ring)
  const noses = new Map(stopMarks(network, day, layout, centre, platforms).map((m) => [stopKey(m.stationId, m.lineId, m.direction), m.nose]))
  const chainage = new Map(network.stations.map((s) => [s.id, s.chainageM]))
  // Every turn the timetable could ask for (down Lines are even: src/sim/types.ts).
  const wanted = possibleTurns(services).map((t) => ({ station: t.stationId, from: t.from, to: t.to, cars: t.cars, d: t.to % 2 === 0 ? (1 as const) : (-1 as const) }))
  const lastK = Math.floor(network.lengthM / LINE_DETAIL_STEP_M)
  const endK = Math.round(LINE_END_M / LINE_DETAIL_STEP_M)
  const out: TurnbackPath[] = []
  const barred: string[] = []
  for (const w of wanted) {
    const st = chainage.get(w.station)!
    // The arrival ran the other way and stood with its nose there; the Rake
    // reaches back from it, so its new front is a Rake length the other side.
    const arrNose = st - w.d * (noses.get(stopKey(w.station, w.from, w.d > 0 ? 'up' : 'down')) ?? PLATFORM_NOSE_OFFSET_M)
    const depNose = arrNose + w.d * rakeLengthM(w.cars === 15 ? 15 : 12)
    const kOf = (m: number) => Math.max(-endK, Math.min(lastK + endK, Math.round(m / LINE_DETAIL_STEP_M)))
    const k0 = kOf(arrNose - w.d * TURNBACK_REAR_M)
    const kHeld = kOf(depNose + w.d * TURNBACK_FRONT_M)
    const kEnd = kOf(depNose + w.d * TURNBACK_REACH_M)
    const ks: number[] = []
    for (let k = k0; w.d > 0 ? k <= kEnd : k >= kEnd; k += w.d) ks.push(k)
    const held = (k: number) => (w.d > 0 ? k <= kHeld : k >= kHeld)
    const landed = (i: number) => (ks.length - 1 - i) * LINE_DETAIL_STEP_M <= TURNBACK_LAND_M
    const states = ks.map((k, i) => {
      const m = k * LINE_DETAIL_STEP_M
      if (held(k)) return [{ o: trackLateralAtChainage(layout, w.from, m), cost: 0 }]
      const target = trackLateralAtChainage(layout, w.to, m)
      if (landed(i)) return [{ o: target, cost: 0 }]
      const pose = poseAt(centre, m)
      const row = crossings(baked.segments, baked.near, [pose.x, pose.z], [-Math.cos(pose.angleRad), Math.sin(pose.angleRad)], LINE_CUT_HALF_M, 0.02)
      return [...row.map((o) => ({ o, cost: TARGET_WEIGHT * Math.min((o - target) ** 2, TARGET_CAP_M ** 2) })), { o: target, cost: OFF_RAIL_COST }]
    })
    let cost = states[0].map((s) => s.cost)
    const from: Int32Array[] = [new Int32Array(states[0].length).fill(-1)]
    for (let i = 1; i < states.length; i++) {
      const prev = states[i - 1]
      const back = new Int32Array(states[i].length)
      cost = states[i].map((s, b) => {
        let best = Infinity
        let at = -1
        for (let a = 0; a < prev.length; a++) {
          const d = Math.abs(prev[a].o - s.o)
          const c = cost[a] + STEP_WEIGHT * d * d + (d > FINE_MAX_STEP_M ? LEAP_COST : 0)
          if (c < best) [best, at] = [c, a]
        }
        back[b] = at
        return best + s.cost
      })
      from.push(back)
    }
    const path = new Array<number>(states.length)
    let b = cost.indexOf(Math.min(...cost))
    for (let i = states.length - 1; i >= 0; i--) {
      path[i] = states[i][b].o
      b = from[i][b]
    }
    // No crossover takes it across within reach: no turn here (src/sim/turnback.ts CanTurn).
    if (path.some((o, i) => i > 0 && Math.abs(o - path[i - 1]) > TURNBACK_MAX_STEP_M)) {
      barred.push(`${w.station} ${w.from}->${w.to} (${w.cars})`)
      continue
    }
    // Up the chainage, lightly smoothed as the Lines are.
    const up = smoothed(w.d > 0 ? path : [...path].reverse(), FINE_SMOOTH_PASSES)
    let prevCm = 0
    out.push({
      station: w.station,
      from: w.from,
      to: w.to,
      cars: w.cars,
      fromK: Math.min(k0, kEnd),
      cm: up.map((o) => {
        const cm = Math.round(o * 100)
        const step = cm - prevCm
        prevCm = cm
        return step
      }),
    })
  }
  console.log(`turnbacks: ${out.length} paths; no crossover within ${TURNBACK_REACH_M} m for ${barred.length}: ${barred.join(', ')}`)
  return out
}

/**
 * A path along `rows` (rail crossings, one cut each, in order) from offset
 * `start` just before the first: on whichever rails it can follow there
 * without stepping sideways more than a turnout does, off them only where no
 * rail will do. How a Line's path runs on past an end of the Route.
 */
function followRails(rows: number[][], start: number): number[] {
  if (!rows.length) return []
  const states = rows.map((row) => [...row.map((o) => ({ o, cost: 0 })), { o: NaN, cost: OFF_RAIL_COST }])
  let cost = states[0].map((st) => (Number.isNaN(st.o) ? st.cost : STEP_WEIGHT * (st.o - start) ** 2 + (Math.abs(st.o - start) > FINE_MAX_STEP_M ? LEAP_COST : 0)))
  let held = states[0].map((st) => (Number.isNaN(st.o) ? start : st.o))
  const from: Int32Array[] = [new Int32Array(states[0].length).fill(-1)]
  for (let k = 1; k < rows.length; k++) {
    const back = new Int32Array(states[k].length)
    const nextHeld: number[] = []
    cost = states[k].map((st, b) => {
      let best = Infinity
      let at = -1
      for (let a = 0; a < cost.length; a++) {
        const o = Number.isNaN(st.o) ? held[a] : st.o
        const d = Math.abs(o - held[a])
        const c = cost[a] + STEP_WEIGHT * d * d + (d > FINE_MAX_STEP_M ? LEAP_COST : 0)
        if (c < best) [best, at] = [c, a]
      }
      back[b] = at
      nextHeld[b] = Number.isNaN(st.o) ? held[at] : st.o
      return best + st.cost
    })
    held = nextHeld
    from.push(back)
  }
  // Walk back, then fill each off-rail sample with the rail it held.
  const pick: number[] = new Array(rows.length)
  let b = cost.indexOf(Math.min(...cost))
  for (let k = rows.length - 1; k >= 0; k--) {
    pick[k] = b
    b = from[k][b]
  }
  const out: number[] = []
  let last = start
  pick.forEach((b, k) => {
    const o = states[k][b].o
    last = Number.isNaN(o) ? last : o
    out.push(last)
  })
  return out
}

/**
 * Each Line's path: its offset from the centreline every LINE_DETAIL_STEP_M,
 * as a train is drawn on it, along the baked rails (`pnpm bake:rails`) and
 * toward its Section's Track (`trackLateralAtChainage` without `lines`).
 * Viterbi over every sample of the Route, per Line. From one sample to the
 * next a Line moves only as far sideways as a train through a turnout
 * (FINE_MAX_STEP_M), so it changes rails along a real crossover, never across
 * the ground between two rails no crossover joins. Returned as `lines`, every
 * STEP_M, and `detail`, where the path runs off the straight line between them.
 */
function linePaths(
  network: NetworkData,
  centre: TrainTrack,
  baked: { segments: Segment[]; near: ReturnType<typeof indexSegments> },
  layout: TrackLayout,
): { lines: number[][]; detail: NonNullable<TrackLayout['lineDetail']> } {
  const per = STEP_M / LINE_DETAIL_STEP_M
  const coarseN = Math.floor(network.lengthM / STEP_M) + 1
  const n = (coarseN - 1) * per + 1
  // And on past both ends, where a terminus's rails run on to its buffers:
  // row r is chainage (r - END_K) * LINE_DETAIL_STEP_M.
  const END_K = Math.round(LINE_END_M / LINE_DETAIL_STEP_M)
  const N = n + 2 * END_K
  const mOf = (r: number) => (r - END_K) * LINE_DETAIL_STEP_M
  // Every baked rail, however close: a turnout's two roads part from 0 m.
  const rows: number[][] = []
  for (let r = 0; r < N; r++) {
    const pose = poseAt(centre, mOf(r))
    rows.push(
      crossings(baked.segments, baked.near, [pose.x, pose.z], [-Math.cos(pose.angleRad), Math.sin(pose.angleRad)], LINE_CUT_HALF_M, 0.02),
    )
  }
  const bySections: TrackLayout = { ...layout, lines: [] }
  const fewestTracks = Array.from({ length: n }, (_, k) => {
    const m = k * LINE_DETAIL_STEP_M
    return Math.min(...layout.sections.filter((sec) => sec.toM > m - SHARE_NEAR_M && sec.fromM < m + SHARE_NEAR_M).map((sec) => sec.tracks))
  })
  const done: { line: number; path: Float64Array }[] = []
  // One Line at a time, each keeping off the rails taken by Lines running the
  // other way (down Lines are even, up Lines odd: src/sim/types.ts); then
  // again, every Line against where all the others ended up, as the first
  // chose before any rail was taken.
  for (const line of [...LINE_IDS, ...LINE_IDS]) {
    const opp = done.filter((d) => d.line % 2 !== line % 2).map((d) => d.path)
    const same = done.filter((d) => d.line % 2 === line % 2 && d.line !== line)
    const taken = (k: number, o: number) => {
      if (opp.some((p) => Math.abs(p[k] - o) < SAME_RAIL_M)) return TAKEN_RAIL_COST
      const tracks = fewestTracks[k]
      return same.some((d) => Math.abs(d.path[k] - o) < SAME_RAIL_M && trackForLine(d.line, tracks) !== trackForLine(line, tracks)) ? SHARED_RAIL_COST : 0
    }
    const states = rows.slice(END_K, END_K + n).map((row, k) => {
      const target = trackLateralAtChainage(bySections, line, k * LINE_DETAIL_STEP_M)
      return [
        ...row.map((o) => ({ o, cost: TARGET_WEIGHT * Math.min((o - target) ** 2, TARGET_CAP_M ** 2) + taken(k, o) })),
        // Where no rail will do: the Track itself.
        { o: target, cost: OFF_RAIL_COST + taken(k, target) },
      ]
    })
    let cost = states[0].map((st) => st.cost)
    const from: Int32Array[] = [new Int32Array(states[0].length).fill(-1)]
    for (let k = 1; k < n; k++) {
      const prev = states[k - 1]
      const back = new Int32Array(states[k].length)
      const oppWas = opp.map((p) => p[k - 1])
      const oppNow = opp.map((p) => p[k])
      cost = states[k].map((st, b) => {
        let best = Infinity
        let at = -1
        for (let a = 0; a < prev.length; a++) {
          const d = Math.abs(prev[a].o - st.o)
          let c = cost[a] + STEP_WEIGHT * d * d + (d > FINE_MAX_STEP_M ? LEAP_COST : 0)
          for (let q = 0; q < oppNow.length; q++) {
            const was = sideOf(prev[a].o - oppWas[q])
            const now = sideOf(st.o - oppNow[q])
            if (was !== now) c += was * now < 0 ? CROSSING_COST : CROSSING_COST / 2
          }
          if (c < best) [best, at] = [c, a]
        }
        back[b] = at
        return best + st.cost
      })
      from.push(back)
    }
    const path = new Float64Array(n)
    let b = cost.indexOf(Math.min(...cost))
    for (let k = n - 1; k >= 0; k--) {
      path[k] = states[k][b].o
      b = from[k][b]
    }
    const was = done.findIndex((d) => d.line === line)
    if (was >= 0) done[was] = { line, path }
    else done.push({ line, path })
  }
  done.sort((a, b) => a.line - b.line)
  // Then on past each end from where the path stops there, along the rails.
  const paths = done.map((d) => {
    const head = followRails(rows.slice(0, END_K).reverse(), d.path[0]).reverse()
    const tail = followRails(rows.slice(END_K + n), d.path[n - 1])
    return [...head, ...Array.from(d.path), ...tail]
  })
  // Rails closer than two coaches can pass are eased apart, as the Tracks
  // are; Lines sharing a rail (within SAME_RAIL_M) move with it. Between Lines
  // running the same way, only where it lasts (EASE_MIN_RUN_M: rails OSM
  // traces too close): a turnout's two roads are close where they part, and
  // no two trains are there at once. Between Lines running opposite ways, always.
  const close = (k: number, opposite: boolean) => {
    for (let a = 0; a < paths.length; a++)
      for (let b = a + 1; b < paths.length; b++) {
        if ((a % 2 !== b % 2) !== opposite) continue
        const gap = Math.abs(paths[a][k] - paths[b][k])
        if (gap >= SAME_RAIL_M / 2 && gap < MIN_TRACK_CENTRES_M - 1e-6) return true
      }
    return false
  }
  const runMin = EASE_MIN_RUN_M / LINE_DETAIL_STEP_M
  const ease = new Uint8Array(N)
  for (let k = 0; k < N; k++) if (close(k, true)) ease[k] = 1
  for (let k = 0; k < N; ) {
    if (!close(k, false)) {
      k++
      continue
    }
    let end = k
    while (end < N && close(end, false)) end++
    if (end - k >= runMin) ease.fill(1, k, end)
    k = end
  }
  for (let q = 0; q < N; q++) {
    if (!ease[q]) continue
    const rails: { at: number; lines: number[] }[] = []
    for (const [line, path] of paths.entries()) {
      const rail = rails.find((r) => Math.abs(r.at - path[q]) < SAME_RAIL_M / 2)
      if (rail) rail.lines.push(line)
      else rails.push({ at: path[q], lines: [line] })
    }
    rails.sort((x, y) => x.at - y.at)
    const apart = spreadApart(rails.map((r) => r.at))
    rails.forEach((r, i) => {
      for (const line of r.lines) paths[line][q] += apart[i] - r.at
    })
  }
  // Light smoothing: round where a path leaves the rails or is eased apart.
  const fine = paths.map((p) => smoothed(p, FINE_SMOOTH_PASSES))
  const lines = fine.map((p) => Array.from({ length: coarseN }, (_, i) => Math.round(p[i * per + END_K] * 100) / 100))
  const coarseAt = (path: number[], k: number) => {
    const i = Math.min(path.length - 2, Math.floor(k / per))
    return path[i] + (path[i + 1] - path[i]) * (k / per - i)
  }
  const refined = fine.map((out, line) =>
    // Past the ends there is no coarse path: all of it is detail.
    out.map((o, r) => {
      const k = r - END_K
      return k < 0 || k >= n || Math.abs(o - coarseAt(lines[line], k)) > DETAIL_MIN_M ? Math.round(o * 100) / 100 : null
    }),
  )
  const patches: NonNullable<TrackLayout['lineDetail']>['patches'] = []
  refined.forEach((row, line) => {
    for (let k = 0; k < N; k++) {
      if (row[k] === null) continue
      const from = k - END_K
      const offsets: number[] = []
      let prev = 0
      while (k < N && row[k] !== null) {
        const cm = Math.round(row[k++]! * 100)
        offsets.push(cm - prev)
        prev = cm
      }
      patches.push({ line, from, cm: offsets })
    }
  })
  return { lines, detail: { stepM: LINE_DETAIL_STEP_M, patches } }
}

function main() {
  const { layout, report } = bake()
  const json = JSON.stringify(layout) + '\n'
  for (const r of report) {
    const pct = (k: number) => `${Math.round((k / r.cuts) * 100)}%`
    console.log(`${r.fromM}-${r.toM} m, ${r.tracks} tracks${r.added ? ` (${r.added} added)` : ''}: exact ${pct(r.exact)}, fitted ${pct(r.fitted)}, filled ${pct(r.filled)}`)
  }
  if (process.argv.includes('--check')) {
    const committed = readFileSync(OUT, 'utf8')
    if (committed !== json) {
      console.error('src/data/western-tracks.json differs from a fresh bake: run pnpm bake:tracks')
      process.exit(1)
    }
    console.log('src/data/western-tracks.json matches a fresh bake')
    return
  }
  writeFileSync(OUT, json)
  console.log(`wrote src/data/western-tracks.json: ${Math.round(json.length / 1024)} KB`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
