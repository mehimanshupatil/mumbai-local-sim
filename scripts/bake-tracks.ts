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
import type { TrackLayout, TrackLayoutSection } from '../src/data/track-layout'
import { createProjection } from '../src/scene/projection'
import { trackLateralAtChainage } from '../src/scene/rake-geometry'
import { buildTrainTrack, poseAt, type TrainTrack } from '../src/scene/track-geometry'
import { YARD_CAPACITY } from '../src/sim/simulate'

const ROOT = resolve(fileURLToPath(import.meta.url), '../..')
const NETWORK = resolve(ROOT, 'src/data/western.json')
const RAILWAY = resolve(ROOT, 'public/context/railway.pbf')
const RAILS = resolve(ROOT, 'public/context/rails')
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
/** An OSM rail moves onto the baked rail (pnpm bake:rails) within this of it: the baked one is smoothed, and leaves at its turnout's real toe. */
const SNAP_TO_BAKED_M = 1.5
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
 * A Line's path along the rails (`linePaths`): what a cut costs it. Every
 * metre it moves sideways from one cut to the next costs its square; every
 * cut off the rails costs OFF_RAIL_COST; and it is pulled toward its
 * Section's Track by TARGET_WEIGHT times the squared distance, capped at
 * TARGET_CAP_M: far enough off that the Track is plainly not these rails
 * (a station's splay, a crossover the Sections put elsewhere), the rails
 * win, and only staying off its Track for some hundreds of metres moves it.
 */
const OFF_RAIL_COST = 9
const TARGET_WEIGHT = 0.1
const TARGET_CAP_M = 4
/**
 * The most a Line moves sideways from one cut to the next, as a rule: a
 * crossover's angle, about 1 in 8. Unbounded, one leap across to another
 * pair of rails could cost less than following its own a while as they
 * splay away. A step beyond it costs LEAP_COST more, rather than being
 * barred: barred, a rail that ends further than that from where its Line
 * should be is a dead end, and the only paths left keep off it altogether.
 */
export const MAX_LINE_STEP_M = 4
const LEAP_COST = 400
/**
 * A rail a Line running the other way already takes: dearer than leaving the
 * rails, so two trains are never drawn on one rail coming at each other.
 * Lines running the same way may share one, as fast and through trains
 * really do where the through Tracks have not begun yet.
 */
const TAKEN_RAIL_COST = 40
/** Passing through a Line running the other way, between two cuts: never, if there is any other way. */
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

/** The offset in `row` nearest `o`, if within `maxM`; else `o`. */
function snapTo(o: number, row: number[], maxM: number): number {
  let best = o
  let d = maxM
  for (const r of row) if (Math.abs(r - o) <= d) [best, d] = [r, Math.abs(r - o)]
  return best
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
  return out.filter((v, i) => i === 0 || v - out[i - 1] > SAME_TRACK_M)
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
    return crossings(segments, near, [pose.x, pose.z], [-Math.cos(pose.angleRad), Math.sin(pose.angleRad)], halfM)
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
  const paths = linePaths(network, centre, segments, near, { segments: baked, near: indexSegments(baked, 50) }, layout)
  layout.lines = paths.lines
  layout.lineDetail = paths.detail
  return { layout, report }
}

/**
 * Each Line's offset from the centreline, every STEP_M from chainage 0, as a
 * train is drawn on it: along the real rails, from one to the next where
 * they cross over, and toward its Section's Track (`trackLateralAtChainage`
 * without `lines`). The Tracks are fitted Section by Section, and a train
 * easing between two Sections' Tracks over a fixed distance before the
 * boundary leaves them metres off the rails wherever the real change is
 * elsewhere: a station's splay, the crossovers past it, extra Tracks that
 * start beyond it. Viterbi over every cut of the Route, per Line.
 */
function linePaths(
  network: NetworkData,
  centre: TrainTrack,
  segments: Segment[],
  near: ReturnType<typeof indexSegments>,
  baked: { segments: Segment[]; near: ReturnType<typeof indexSegments> },
  layout: TrackLayout,
): { lines: number[][]; detail: NonNullable<TrackLayout['lineDetail']> } {
  const bakedAt = (m: number) => {
    const pose = poseAt(centre, m)
    return crossings(baked.segments, baked.near, [pose.x, pose.z], [-Math.cos(pose.angleRad), Math.sin(pose.angleRad)], LINE_CUT_HALF_M)
  }
  // Which rail each Line takes is chosen on OSM's running rails (the other
  // Routes' and the yards' left out); where on it, from the baked rails, below.
  const cuts: number[][] = []
  for (let m = 0; m <= network.lengthM; m += STEP_M) {
    const pose = poseAt(centre, m)
    cuts.push(crossings(segments, near, [pose.x, pose.z], [-Math.cos(pose.angleRad), Math.sin(pose.angleRad)], LINE_CUT_HALF_M))
  }
  const bySections: TrackLayout = { ...layout, lines: [] }
  const done: { line: number; path: number[] }[] = []
  // One Line at a time, each keeping off the rails taken by Lines running the
  // other way (down Lines are even, up Lines odd: src/sim/types.ts); then
  // again, every Line against where all the others ended up, as the first
  // chose before any rail was taken.
  for (const line of [...LINE_IDS, ...LINE_IDS]) {
    const taken = (i: number, o: number) =>
      done.some((d) => d.line % 2 !== line % 2 && Math.abs(d.path[i] - o) < SAME_RAIL_M)
    const states = cuts.map((rails, i) => {
      const target = trackLateralAtChainage(bySections, line, i * STEP_M)
      // The rails here, and the Track itself for where none will do.
      return [
        ...rails.map((o) => ({
          o,
          cost: TARGET_WEIGHT * Math.min((o - target) ** 2, TARGET_CAP_M ** 2) + (taken(i, o) ? TAKEN_RAIL_COST : 0),
        })),
        { o: target, cost: OFF_RAIL_COST + (taken(i, target) ? TAKEN_RAIL_COST : 0) },
      ]
    })
    let cost = states[0].map((s) => s.cost)
    const from: number[][] = [states[0].map(() => -1)]
    for (let i = 1; i < states.length; i++) {
      const prev = states[i - 1]
      const back: number[] = []
      cost = states[i].map((s) => {
        let best = Infinity
        let at = -1
        prev.forEach((p, a) => {
          const leap = Math.abs(p.o - s.o) > MAX_LINE_STEP_M ? LEAP_COST : 0
          const crosses = done.some(
            (d) => d.line % 2 !== line % 2 && d.line !== line && (p.o - d.path[i - 1]) * (s.o - d.path[i]) < 0,
          )
          const c = cost[a] + (p.o - s.o) ** 2 + leap + (crosses ? CROSSING_COST : 0)
          if (c < best) [best, at] = [c, a]
        })
        back.push(at)
        return best + s.cost
      })
      from.push(back)
    }
    const path: number[] = []
    let k = cost.indexOf(Math.min(...cost))
    for (let i = states.length - 1; i >= 0; i--) {
      path[i] = states[i][k].o
      k = from[i][k]
    }
    const was = done.findIndex((d) => d.line === line)
    if (was >= 0) done[was] = { line, path }
    else done.push({ line, path })
  }
  // Light smoothing, as for the Tracks: OSM vertices are not surveyed track.
  const smooth = done.map(({ path }) =>
    path.map((_, i) => {
      const win = path.slice(Math.max(0, i - 1), i + 2)
      return win.reduce((a, b) => a + b, 0) / win.length
    }),
  )
  // Rails OSM traces closer than two coaches can pass are eased apart, as the
  // Tracks are; Lines sharing a rail (within SAME_RAIL_M) move with it.
  const eased = smooth.map((p) => p.map(() => false))
  for (let i = 0; i < smooth[0].length; i++) {
    const rails: { at: number; lines: number[] }[] = []
    for (const [line, path] of smooth.entries()) {
      const rail = rails.find((r) => Math.abs(r.at - path[i]) < SAME_RAIL_M / 2)
      if (rail) rail.lines.push(line)
      else rails.push({ at: path[i], lines: [line] })
    }
    rails.sort((a, b) => a.at - b.at)
    const apart = spreadApart(rails.map((r) => r.at))
    rails.forEach((r, k) => {
      for (const line of r.lines) {
        smooth[line][i] += apart[k] - r.at
        if (Math.abs(apart[k] - r.at) > 0.01) eased[line][i] = true
      }
    })
  }
  const lines = smooth.map((path) => path.map((o) => Math.round(o * 100) / 100))
  // Between the STEP_M samples, a turnout's lead or a curve runs off the
  // straight line between them: every LINE_DETAIL_STEP_M, the baked rail
  // nearest the path, kept where it differs (and the path not eased apart there).
  const per = STEP_M / LINE_DETAIL_STEP_M
  const n = (lines[0].length - 1) * per + 1
  const refined = lines.map(() => new Array<number | null>(n).fill(null))
  for (let k = 0; k < n; k++) {
    const m = k * LINE_DETAIL_STEP_M
    const row = bakedAt(m)
    const i = Math.floor(k / per)
    const f = k / per - i
    lines.forEach((path, line) => {
      if (eased[line][i] || eased[line][Math.min(i + 1, path.length - 1)]) return
      const coarse = f ? path[i] + (path[i + 1] - path[i]) * f : path[i]
      const fine = snapTo(coarse, row, SNAP_TO_BAKED_M)
      if (Math.abs(fine - coarse) > DETAIL_MIN_M) refined[line][k] = Math.round(fine * 100) / 100
    })
  }
  const patches: NonNullable<TrackLayout['lineDetail']>['patches'] = []
  refined.forEach((row, line) => {
    for (let k = 0; k < n; k++) {
      if (row[k] === null) continue
      const from = k
      const offsets: number[] = []
      let prev = 0
      while (k < n && row[k] !== null) {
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
