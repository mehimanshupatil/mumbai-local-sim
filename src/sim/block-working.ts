/**
 * Block working (#223): a train never runs into the block a train ahead of it
 * is still in, on the same Track; it waits at the signal (the platform's
 * starter, or an automatic out on the line) until the block clears, and runs
 * late from there. A late train makes up what it can only by cutting its
 * dwells to `MIN_DWELL_S`, never by running faster than booked; so a peak's
 * delays roll on behind it, and the quieter hours' wider gaps soak them up.
 * Each run is held on its own: which Rake works which run, and on which
 * terminal road, is planned afterwards on the times as run (relinkTermini in
 * src/sim/turnback.ts), so a late Rake simply goes to the shed and another
 * takes its next run.
 *
 * The blocks are between the signals the scene stands (src/sim/signal-chainages.ts,
 * #205): each Track's, each way, by its Lines' stop marks. A train's boundaries
 * are where its cab (where the sim runs it, between its stop marks or terminal
 * roads' noses: src/sim/stop-cabs.ts, #256; src/sim/nose-offset.ts for a run
 * not placed so) reaches
 * `STAND_SHORT_M` short of each signal of the Track it is on, so a train held
 * back stands with its cab before the red signal, in sight of it: out on the line at an automatic, outside a Station at its
 * home while the platform is taken. A train holds a block from entering it
 * until its tail clears the far end: `CLEAR_S` after it leaves that boundary,
 * so a train standing at a platform still holds the block behind it. A train
 * running up to a red signal brakes to a stand short of it, and pulls away
 * again once it clears, at `SIGNAL_ACCEL_MPS2` (`phases`): each costs it time,
 * as it would a motorman; between, it runs its booked motion. The
 * Harbour, which has no Western signals, is cut at every Station and every
 * `BLOCK_M` or less. Pure and deterministic: the same day always runs the
 * same way.
 */
import { sortedIndex } from 'es-toolkit/compat'
import TinyQueue from 'tinyqueue'
import type { NetworkData } from '../data/network-types'
import { lineAt } from './line-switch'
import { trackForLineAt } from './lines'
import { cabOf, type Timetable } from './simulate'
import type { LegProfile } from './kinematics'
import { PLATFORM_NOSE_OFFSET_M, platformNoseOffsetM } from './nose-offset'
import type { SignalAt, StopNose } from './signal-chainages'
import { isHarbourLine } from './types'
import type { LineCrossing } from './line-crossings'

/** The Harbour's longest block between two Stations, in metres. */
export const BLOCK_M = 750
/** From a train's leaving a block's far end to the block's being clear behind it, in seconds. */
export const CLEAR_S = 20
/** How far short of a red signal a held train stands its cab, in metres: in the motorman's sight. */
export const STAND_SHORT_M = 25
/** A train leaving a terminal road closer than this short of a signal waits on its road for the block beyond. */
const PULL_UP_MIN_M = 150
/** A train running in to a terminal road is not held at a signal closer than this to the road's nose. */
const RUN_IN_M = 450
/** How hard a held train brakes to a stand at a signal, and pulls away again, in m/s² (a suburban EMU's service rate). */
export const SIGNAL_ACCEL_MPS2 = 0.7
/** A crossing's release point no closer than this short of a signal, in metres. */
const CLEARED_GAP_M = 250
/** The shortest dwell a late train cuts its stops to, in seconds. */
export const MIN_DWELL_S = 20

/** Where the smoothstep that eases a leg reaches the fraction `f` of its distance (0..1). */
function easedTime(f: number): number {
  let lo = 0, hi = 1
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2
    if (mid * mid * (3 - 2 * mid) < f) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

interface Run {
  tt: Timetable
  /** Chainage of each boundary the run crosses, in running order. */
  at: number[]
  /** For each boundary: the stop's index there, or -1 where it only passes. */
  stop: number[]
  /** The block its cab stands in at its first stop, on its Track there: held from when it appears there. */
  first: string[]
  /** From leaving each boundary to its cab passing the signal there (the boundary is short of it), booked, in seconds; at the first, the starter ahead. */
  pass: number[]
  /** Its booked speed at each boundary, m/s (0 at a stop). */
  speed: number[]
  /** Booked time it reaches each boundary, and leaves it (the same where it passes). */
  arrive: number[]
  depart: number[]
  /** The block it enters leaving each boundary but the last, on each Track it is on there: `track:index`. */
  block: string[][]
}

/** Every boundary of the blocks along the Route: each Station, and between them every BLOCK_M or less. */
export function blockBoundaries(network: NetworkData): number[] {
  const stations = [...new Set(network.stations.map((s) => s.chainageM))].sort((a, b) => a - b)
  const out: number[] = []
  for (let i = 0; i < stations.length; i++) {
    out.push(stations[i])
    if (i + 1 < stations.length) {
      const gap = stations[i + 1] - stations[i]
      const n = Math.ceil(gap / BLOCK_M)
      for (let k = 1; k < n; k++) out.push(stations[i] + (gap * k) / n)
    }
  }
  return out
}

/** What block working holds trains by: the signals, and where each train stops its cab. */
export interface Signalling {
  signals: SignalAt[]
  noses: StopNose[]
  /**
   * Where each way out of a terminal road joins its Line, and each way in
   * leaves it, keyed `station:road:way:line:cars` (src/scene/road-clearance.ts'
   * roadJoins): on the road side of there a train is on none of the Line's
   * blocks (#247).
   */
  roadJoins?: Map<string, number>
  /**
   * Where two Lines' paths cross on the level (src/sim/line-crossings.ts, #260):
   * each a block of its own, booked from the signal before it until the tail of
   * the train over it has cleared it, `rakeLength` past it.
   */
  crossings?: LineCrossing[]
  rakeLength?: (cars: number) => number
}

interface Context {
  network: NetworkData
  /** The Harbour's blocks, which has no Western signals: every Station and `BLOCK_M`. */
  bounds: number[]
  /** Each Track's signals each way, `track:dir`, by chainage. */
  signals: Map<string, number[]>
  /** Where a train on a Line stops its cab, from the Station: `station:line:direction`. */
  nose: Map<string, number>
  roadJoins: Map<string, number>
  crossings: LineCrossing[]
  rakeLength: (cars: number) => number
}

function runOf(ctx: Context, tt: Timetable, held: boolean): Run {
  const { network } = ctx
  const { stops, legs } = tt
  const sign: 1 | -1 = tt.def.direction === 'down' ? 1 : -1
  const down = sign > 0
  const harbour = isHarbourLine(tt.def.lineId)
  const lineOf = (c: number) => lineAt(tt.def.lineId, tt.switches, c)
  const at: number[] = [], stop: number[] = [], arrive: number[] = [], depart: number[] = [], pass: number[] = [], speed: number[] = []
  /** Where the cab is drawn at each boundary: where it is, for a run placed at its cabs (src/sim/stop-cabs.ts). */
  const drawnAt: number[] = []
  /** The boundaries past a crossing on the level (#260), where no signal stands. */
  const cleared = new Set<number>()
  const push = (c: number, d: number, s: number, a: number, dp: number, p = 0, v = 0) => {
    at.push(c); drawnAt.push(d); stop.push(s); arrive.push(a); depart.push(dp); pass.push(p); speed.push(v)
  }
  // Ahead of the Station in travel, where the cab stops there; nothing more
  // where the run already stops at its cabs (#256: src/sim/stop-cabs.ts).
  const ahead = (j: number) => {
    if (stops[j].cabM !== undefined) return 0
    const n = ctx.nose.get(`${stops[j].id}:${lineOf(stops[j].chainageM)}:${tt.def.direction}`)
    return n === undefined ? undefined : sign * n
  }
  for (let i = 0; i < stops.length; i++) {
    const c0 = cabOf(stops[i])
    const departM = ahead(i)
    push(c0, c0 + sign * (departM ?? PLATFORM_NOSE_OFFSET_M), i, stops[i].arriveT, stops[i].departT)
    if (i + 1 === stops.length || !held) continue
    const c1 = cabOf(stops[i + 1])
    const dist = Math.abs(c1 - c0)
    const approachM = ahead(i + 1)
    const drawn = (c: number) => c + sign * platformNoseOffsetM(c, c1, Math.abs(c - c0), approachM, departM)
    const timeAt = (c: number) => stops[i].departT + legs[i].durationS * easedTime(Math.abs(c - c0) / dist)
    // Where the sim has it when the cab is at `d` drawn, on this leg.
    const simAt = (d: number) => {
      let a = c0, b = c1
      for (let n = 0; n < 40; n++) {
        const m = (a + b) / 2
        if (sign * (drawn(m) - d) < 0) a = m
        else b = m
      }
      return (a + b) / 2
    }
    // Leaving a stop, its cab stood STAND_SHORT_M short of the starter: the block behind clears once it passes.
    if (!harbour) pass[pass.length - 1] = timeAt(simAt(drawnAt[drawnAt.length - 1] + sign * STAND_SHORT_M)) - stops[i].departT
    const between: { c: number; d: number; p: number; x?: boolean }[] = []
    if (harbour) {
      for (const b of ctx.bounds) if (down ? b > c0 + 1 && b < c1 - 1 : b < c0 - 1 && b > c1 + 1) between.push({ c: b, d: b, p: 0 })
    } else {
      // Every signal on its Track the cab passes on the way: where the sim has it when the cab is there.
      const d0 = drawn(c0 + sign), d1 = drawn(c1 - sign)
      const lo = Math.min(d0, d1), hi = Math.max(d0, d1)
      for (const [key, list] of ctx.signals) {
        const [track, dir] = key.split(':').map(Number)
        if (dir !== sign) continue
        for (let j = sortedIndex(list, lo); j < list.length && list[j] < hi; j++) {
          const s = list[j]
          const c = simAt(s - sign * STAND_SHORT_M)
          const p = timeAt(simAt(s)) - timeAt(c)
          // Its Track where the sim has it, as its blocks are found below.
          if (trackForLineAt(network.sections, lineOf(c), c, network.railShares) === track) between.push({ c, d: s, p })
        }
      }
      // Past each crossing on the level, where its tail has cleared it: the
      // crossing's block is let go from there, not at the next signal (#260).
      const len = ctx.rakeLength(tt.def.cars ?? 12)
      for (const x of ctx.crossings) {
        const d = x.atM + sign * len
        if (x.atM > lo && x.atM < hi && d > lo && d < hi && onCrossing(x, lineOf(x.atM))) between.push({ c: simAt(d), d, p: 0, x: true })
      }
    }
    between.sort((x, y) => sign * (x.c - y.c))
    // A crossing's release point just short of a signal is left out: that
    // signal lets the crossing go instead, rather than a train held there
    // braking to a stand over the few metres between them (#260).
    for (let j = between.length - 1; j >= 0; j--) {
      if (!between[j].x) continue
      const c = between[j].c
      if (between.some((o) => !o.x && sign * (o.c - c) > 0 && sign * (o.c - c) < CLEARED_GAP_M)) between.splice(j, 1)
    }
    let last = c0
    for (const { c, d, p, x } of between) {
      // A signal just ahead of where it stands (leaving a terminal road, short
      // of its Line's) is its starter: it waits where it stands, rather than
      // pulling up over the junction (#256).
      if (Math.abs(c - last) < (last === c0 && i === 0 && tt.roads?.from ? PULL_UP_MIN_M : 1) || Math.abs(c1 - c) < 1) continue
      // Nor is it held at its Line's signal just short of the road it runs in to:
      // the Line's home stands past where the road leaves it (Borivali's bays).
      if (i + 2 === stops.length && tt.roads?.to && Math.abs(c1 - c) < RUN_IN_M) continue
      if (x) cleared.add(at.length)
      push(c, d, -1, timeAt(c), timeAt(c), p, legs[i].at(timeAt(c) - stops[i].departT).speedMps)
      last = c
    }
  }
  // The block of each segment between boundaries, on each Track it is on there
  // (both, where it crosses over between Lines): between which two signals of
  // that Track its cab is.
  // On a terminal road, short of where its way out joins its Line (or past
  // where its way in leaves it), it is on none of the Line's blocks (#247: one
  // leaving Borivali's bays held the Up slow's platform, 0.8-1.4 km from where
  // it joins it, against the trains starting there; one running in, the Down
  // slow's, against the trains calling).
  const cars = tt.def.cars ?? 12
  const joinOut = held && !harbour && tt.roads?.from ? ctx.roadJoins.get(`${stops[0].id}:${tt.roads.from}:out:${tt.def.lineId}:${cars}`) : undefined
  const leaveIn = held && !harbour && tt.roads?.to ? ctx.roadJoins.get(`${stops[stops.length - 1].id}:${tt.roads.to}:in:${tt.def.lineId}:${cars}`) : undefined
  const len = ctx.rakeLength(cars)
  const firstLeg = stop.indexOf(1)
  const lastLeg = stop.lastIndexOf(stops.length - 2)
  const block: string[][] = []
  for (let k = 0; k + 1 < at.length; k++) {
    const tracks = new Set<number>()
    // Its ends too: where a Section changes at a Station (Virar, four Tracks to two), it stands on both.
    for (const f of [0, 0.02, 0.5, 0.98, 1]) {
      const c = at[k] + (at[k + 1] - at[k]) * f
      tracks.add(trackForLineAt(network.sections, lineOf(c), c, network.railShares))
    }
    for (const sw of tt.switches ?? [])
      for (const edge of [sw.fromM, sw.toM])
        if ((edge - at[k]) * (edge - at[k + 1]) < 0) {
          tracks.add(trackForLineAt(network.sections, sw.lineId, edge, network.railShares))
          tracks.add(trackForLineAt(network.sections, tt.def.lineId, edge, network.railShares))
        }
    let mid = (drawnAt[k] + drawnAt[k + 1]) / 2
    let onRoad = false
    if (joinOut !== undefined && k < firstLeg) {
      if (sign * (drawnAt[k + 1] - joinOut) <= 0) onRoad = true
      else if (sign * (drawnAt[k] - joinOut) < 0) mid = (joinOut + drawnAt[k + 1]) / 2
    }
    if (leaveIn !== undefined && k >= lastLeg) {
      if (sign * (drawnAt[k] - leaveIn) >= 0) onRoad = true
      else if (sign * (drawnAt[k + 1] - leaveIn) > 0) mid = (drawnAt[k] + leaveIn) / 2
    }
    const own = onRoad ? [] : [...tracks]
      .sort((x, y) => x - y)
      .map((tr) => {
        const list = ctx.signals.get(`${tr}:${sign}`)
        return list ? `${tr}:${sign}:${sortedIndex(list, mid)}` : `${tr}:e${sortedIndex(ctx.bounds, mid)}`
      })
    // A crossing on the level it is over in this stretch: from its cab's
    // reaching it until its tail has cleared it.
    if (!onRoad && !harbour && held)
      ctx.crossings.forEach((x, n) => {
        if (!onCrossing(x, lineOf(x.atM))) return
        const lo = Math.min(x.atM, x.atM + sign * len), hi = Math.max(x.atM, x.atM + sign * len)
        if (Math.min(drawnAt[k], drawnAt[k + 1]) < hi - 1 && Math.max(drawnAt[k], drawnAt[k + 1]) > lo) own.push(`x:${n}`)
      })
    block.push(own)
  }
  // No signal stands past a crossing: a train is never held there, so either
  // side of it holds the same Tracks' blocks, taken at the signal before (#260).
  for (const k of cleared) {
    if (k < 1 || k >= block.length) continue
    const tracksOf = (b: string[]) => b.filter((x) => !x.startsWith('x:'))
    const both = [...new Set([...tracksOf(block[k - 1]), ...tracksOf(block[k])])]
    block[k - 1] = [...new Set([...both, ...block[k - 1]])]
    block[k] = [...new Set([...both, ...block[k]])]
  }
  const tr0 = trackForLineAt(network.sections, lineOf(stops[0].chainageM), stops[0].chainageM, network.railShares)
  const list0 = ctx.signals.get(`${tr0}:${sign}`)
  // Standing on a terminal road, it is on no Line's block until it joins one.
  const first = harbour || !held || joinOut !== undefined ? [] : list0 ? [`${tr0}:${sign}:${sortedIndex(list0, drawnAt[0])}`] : []
  return { tt, at, stop, arrive, depart, pass, speed, first, block }
}

/** Whether a train on `lineId` runs over the crossing `x`. */
const onCrossing = (x: LineCrossing, lineId: number) => x.a === lineId || x.b === lineId

/** Events by time, then by order pushed (deterministic), on tinyqueue's heap. */
class Heap<T> {
  private queue = new TinyQueue<{ t: number; n: number; v: T }>([], (x, y) => x.t - y.t || x.n - y.n)
  private n = 0
  push(t: number, v: T) {
    this.queue.push({ t, n: this.n++, v })
  }
  pop(): { t: number; v: T } | undefined {
    return this.queue.pop()
  }
}

/**
 * The day as it runs under block working: each Timetable's times moved on
 * wherever it waits for a block. Runs whose times are unchanged come back as
 * they were; the turnback chains and roads are left for relinkTermini to plan
 * again.
 */
export function holdAtSignals(network: NetworkData, timetables: Timetable[], signalling: Signalling): Timetable[] {
  const signals = new Map<string, number[]>()
  for (const sg of signalling.signals) {
    const key = `${sg.track}:${sg.dir}`
    ;(signals.get(key) ?? signals.set(key, []).get(key)!).push(sg.chainageM)
  }
  for (const list of signals.values()) list.sort((a, b) => a - b)
  const ctx: Context = {
    network,
    bounds: blockBoundaries(network),
    signals,
    nose: new Map(signalling.noses.map((n) => [`${n.stationId}:${n.lineId}:${n.direction}`, n.nose])),
    roadJoins: signalling.roadJoins ?? new Map(),
    crossings: signalling.crossings ?? [],
    rakeLength: signalling.rakeLength ?? ((cars) => cars * 21),
  }
  // The synthetic long-distance expresses are not the PTT's and have no paths of
  // their own among the locals: they run as booked, outside block working.
  const runs = timetables.map((tt) => runOf(ctx, tt, tt.def.serviceType !== 'express'))
  const dep: number[][] = runs.map((r) => r.depart.slice())
  const arr: number[][] = runs.map((r) => r.arrive.slice())
  // Each stretch between boundaries as run: its speeds at each end and how long it takes.
  const seg: Segment[][] = runs.map(() => [])
  // Where it braked to a stand, finding the block beyond taken.
  const stood: Set<number>[] = runs.map(() => new Set())

  type Ev = { kind: 'want'; run: number; k: number } | { kind: 'claim'; run: number } | { kind: 'release'; blocks: string[]; run: number }
  const heap = new Heap<Ev>()
  const owner = new Map<string, number>()
  const waiting = new Map<string, { run: number; k: number }[]>()
  let waiters = 0

  // Leave boundary k of run i at time t: hold its next block, free the one behind.
  const enter = (i: number, k: number, t: number) => {
    const r = runs[i]
    dep[i][k] = t
    for (const b of r.block[k]) owner.set(b, i)
    // The blocks behind it it has left (a stop can fall inside a block, the platform's between home and starter).
    const behind = k > 0 ? r.block[k - 1] : r.first
    if (behind.length) {
      const left = behind.filter((b) => !r.block[k].includes(b))
      // Clear once its cab has passed the signal it stood short of, and its tail cleared it.
      const pass = stood[i].has(k) ? Math.max(r.pass[k], Math.sqrt((2 * STAND_SHORT_M) / SIGNAL_ACCEL_MPS2)) : r.pass[k]
      if (left.length) heap.push(t + pass + CLEAR_S, { kind: 'release', blocks: left, run: i })
    }
    // Pulling away from a stand where it would have run through, it takes longer.
    const booked = r.arrive[k + 1] - r.depart[k]
    const vs = stood[i].has(k) ? 0 : r.speed[k]
    const ve = r.speed[k + 1]
    const distanceM = Math.abs(r.at[k + 1] - r.at[k])
    seg[i][k] = { vs, ve, durationS: booked, distanceM, booked: vs === r.speed[k], cruise: distanceM / booked }
    if (!seg[i][k].booked) shapeSegment(seg[i][k], distanceM / booked)
    const a = t + seg[i][k].durationS
    arr[i][k + 1] = a
    if (k + 1 === r.at.length - 1) {
      const end = a + (r.depart[k + 1] - r.arrive[k + 1])
      dep[i][k + 1] = end
      heap.push(end + CLEAR_S, { kind: 'release', blocks: r.block[k], run: i })
      return
    }
    const want = r.stop[k + 1] >= 0 ? Math.max(r.depart[k + 1], a + MIN_DWELL_S) : a
    heap.push(want, { kind: 'want', run: i, k: k + 1 })
  }

  // A run appears at its first stop: it holds the platform's block from then,
  // or appears only once that is free (late, keeping its booked dwell).
  const dwell0 = (i: number) => runs[i].tt.stops[0].departT - runs[i].tt.stops[0].arriveT
  const claim = (i: number, t: number) => {
    for (const b of runs[i].first) owner.set(b, i)
    heap.push(Math.max(runs[i].depart[0], t + dwell0(i)), { kind: 'want', run: i, k: 0 })
  }
  runs.forEach((r, i) => {
    if (r.at.length < 2 || r.tt.def.serviceType === 'express') return
    if (r.first.length) heap.push(r.tt.stops[0].arriveT, { kind: 'claim', run: i })
    else heap.push(r.depart[0], { kind: 'want', run: i, k: 0 })
  })

  const pending: { t: number; run: number; k: number }[] = []
  for (;;) {
    for (let ev = heap.pop(); ev; ev = heap.pop()) {
      const { t, v } = ev
      if (v.kind === 'claim') {
        const busy = runs[v.run].first.find((b) => owner.has(b) && owner.get(b) !== v.run)
        if (busy === undefined) claim(v.run, t)
        else {
          ;(waiting.get(busy) ?? waiting.set(busy, []).get(busy)!).push({ run: v.run, k: -1 })
          waiters++
        }
      } else if (v.kind === 'want') {
        // Braked to a stand short of it: it gets there no sooner.
        if (t < arr[v.run][v.k] - 1e-6) {
          heap.push(arr[v.run][v.k], v)
          continue
        }
        const busy = runs[v.run].block[v.k].find((b) => owner.has(b) && owner.get(b) !== v.run)
        if (busy === undefined) enter(v.run, v.k, t)
        else {
          // Running up to a red signal: it brakes to a stand there, which takes longer than running through.
          const k = v.k, r = runs[v.run], before = seg[v.run][k - 1]
          if (r.stop[k] < 0 && k > 0 && before && !stood[v.run].has(k)) {
            stood[v.run].add(k)
            before.ve = 0
            before.booked = false
            shapeSegment(before, before.cruise)
            arr[v.run][k] = dep[v.run][k - 1] + before.durationS
          }
          ;(waiting.get(busy) ?? waiting.set(busy, []).get(busy)!).push({ run: v.run, k: v.k })
          waiters++
        }
      } else {
        for (const b of v.blocks) {
          // Freed only if it still holds it.
          if (owner.get(b) === v.run) owner.delete(b)
          const q = waiting.get(b)
          if (!q?.length) continue
          waiting.delete(b)
          // Each waiter tries again now, in the order it came.
          for (const w of q) {
            waiters--
            heap.push(t, w.k < 0 ? { kind: 'claim', run: w.run } : { kind: 'want', run: w.run, k: w.k })
          }
        }
      }
    }
    if (!waiters) break
    // Nothing left to happen but trains still waiting: two held each other's way
    // (crossing over between Lines). Let the one at the front of a queue go.
    pending.length = 0
    for (const [b, q] of waiting) if (q.length) pending.push({ t: 0, run: q[0].run, k: q[0].k }), void b
    const first = pending[0]
    if (first.k < 0) {
      for (const [b, q] of waiting) {
        const at = q.findIndex((w) => w.run === first.run && w.k < 0)
        if (at >= 0) { q.splice(at, 1); waiters--; if (!q.length) waiting.delete(b) }
      }
      claim(first.run, runs[first.run].tt.stops[0].arriveT)
      continue
    }
    for (const b of runs[first.run].block[first.k]) owner.delete(b)
    for (const [b, q] of waiting) {
      const at = q.findIndex((w) => w.run === first.run && w.k === first.k)
      if (at >= 0) { q.splice(at, 1); waiters--; if (!q.length) waiting.delete(b) }
    }
    enter(first.run, first.k, Math.max(arr[first.run][first.k], dep[first.run][first.k]))
  }

  return runs.map((r, i) => {
    const late = r.at.some((_, k) => arr[i][k] !== r.arrive[k] || dep[i][k] !== r.depart[k])
    if (!late) return r.tt
    const stops = r.tt.stops.map((s) => ({ ...s }))
    r.stop.forEach((si, k) => {
      if (si < 0) return
      stops[si].departT = dep[i][k]
      stops[si].arriveT = si === 0 ? dep[i][k] - (r.tt.stops[0].departT - r.tt.stops[0].arriveT) : arr[i][k]
    })
    // Each leg runs its booked shape between the boundaries, standing at any it waited at.
    const at = r.stop.map((si, k) => (si >= 0 ? k : -1)).filter((k) => k >= 0)
    const legs = stops.slice(0, -1).map((_, j) => heldLeg(r.tt.legs[j], r, at[j], at[j + 1], arr[i], dep[i], seg[i]))
    return { ...r.tt, stops, legs, endT: stops[stops.length - 1].departT }
  })
}

/** A stretch between two boundaries as run. */
interface Segment {
  /** Speed leaving its start and reaching its end, m/s. */
  vs: number
  ve: number
  durationS: number
  distanceM: number
  /** Run as booked: the booked leg's own motion, shifted. */
  booked: boolean
  /** The steady speed it runs at between speeding up and braking, m/s. */
  cruise: number
}

/**
 * A stretch run from one speed to another, as a motorman runs it: speeding up
 * or slowing at `SIGNAL_ACCEL_MPS2` to a steady speed (`cruise`, near what it
 * was booked to average there), holding it, then braking or speeding up to its
 * end speed. Where the stretch is too short to brake at that rate, it brakes
 * the whole way, as hard as it must.
 */
function phases(vs: number, ve: number, distanceM: number, cruise: number): { vc: number; t1: number; t2: number; t3: number; a1: number; a3: number } {
  const A = SIGNAL_ACCEL_MPS2
  const lo = Math.min(vs, ve), hi = Math.max(vs, ve)
  if ((hi * hi - lo * lo) / (2 * A) >= distanceM) {
    // One steady change of speed the whole way.
    const a = (ve * ve - vs * vs) / (2 * distanceM)
    return { vc: ve, t1: (2 * distanceM) / Math.max(vs + ve, 1e-6), t2: 0, t3: 0, a1: a, a3: 0 }
  }
  const top = Math.sqrt((2 * A * distanceM + vs * vs + ve * ve) / 2)
  const vc = Math.max(lo, Math.min(cruise, top), 0.5)
  const d1 = Math.abs(vc * vc - vs * vs) / (2 * A), d3 = Math.abs(vc * vc - ve * ve) / (2 * A)
  return { vc, t1: Math.abs(vc - vs) / A, t2: Math.max(0, distanceM - d1 - d3) / vc, t3: Math.abs(vc - ve) / A, a1: Math.sign(vc - vs) * A, a3: Math.sign(ve - vc) * A }
}

function shapeSegment(sg: Segment, cruise: number): void {
  const p = phases(sg.vs, sg.ve, sg.distanceM, cruise)
  sg.durationS = p.t1 + p.t2 + p.t3
  sg.cruise = cruise
}

function stretch(sg: Segment, tS: number): { distanceM: number; speedMps: number } {
  const { vc, t1, t2, t3, a1, a3 } = phases(sg.vs, sg.ve, sg.distanceM, sg.cruise)
  let t = Math.max(0, tS)
  if (t <= t1) return { distanceM: sg.vs * t + (a1 * t * t) / 2, speedMps: Math.max(0, sg.vs + a1 * t) }
  const d1 = sg.vs * t1 + (a1 * t1 * t1) / 2
  t -= t1
  if (t <= t2) return { distanceM: d1 + vc * t, speedMps: vc }
  t = Math.min(t - t2, t3)
  return { distanceM: Math.min(sg.distanceM, d1 + vc * t2 + vc * t + (a3 * t * t) / 2), speedMps: Math.max(0, vc + a3 * t) }
}

/**
 * A leg from boundary k0 to k1 as it runs held: each stretch between
 * boundaries as booked where it ran through, its own curve where it braked to
 * a stand or pulled away from one, and standing still while it waited.
 */
function heldLeg(base: LegProfile, r: Run, k0: number, k1: number, arr: number[], dep: number[], segs: Segment[]): LegProfile {
  const durationS = arr[k1] - dep[k0]
  if (k1 - k0 === 1 && durationS === base.durationS && segs[k0]?.booked) return base
  return heldLegOf(base, {
    t0: dep[k0],
    booked0: r.depart[k0],
    durationS,
    at: r.at.slice(k0, k1 + 1),
    arr: arr.slice(k0, k1 + 1),
    dep: dep.slice(k0, k1 + 1),
    depart: r.depart.slice(k0, k1 + 1),
    speed: r.speed.slice(k0, k1 + 1),
    segs: segs.slice(k0, k1),
  })
}

/** A held leg's own data, boundary k0 first: plain, so the leg can be made again (leg-spec.ts). */
export interface HeldData {
  t0: number
  booked0: number
  durationS: number
  at: number[]
  arr: number[]
  dep: number[]
  depart: number[]
  speed: number[]
  segs: (Segment | undefined)[]
}

/** The held leg over `h`'s boundaries, `base` its booked motion. */
export function heldLegOf(base: LegProfile, h: HeldData): LegProfile {
  const n = h.at.length - 1
  const from = (j: number) => Math.abs(h.at[j] - h.at[0])
  const at = (tS: number) => {
    const t = Math.max(0, Math.min(h.durationS, tS)) + h.t0
    for (let j = 0; j < n; j++) {
      // Standing at boundary j, waiting for the block beyond.
      if (j > 0 && t < h.dep[j]) return { distanceM: from(j), speedMps: 0 }
      if (t <= h.arr[j + 1] || j + 1 === n) {
        const sg = h.segs[j]
        if (!sg || (sg.booked && sg.ve === h.speed[j + 1])) return base.at(h.depart[j] - h.booked0 + (t - h.dep[j]))
        const p = stretch(sg, t - h.dep[j])
        return { distanceM: from(j) + p.distanceM, speedMps: p.speedMps }
      }
    }
    return base.at(base.durationS)
  }
  return { durationS: h.durationS, at, spec: { k: 'held', base: base.spec, h } }
}

/** How late each run reaches its last stop, in seconds, by id (for the tests and the overlay). */
export function lateness(booked: Timetable[], held: Timetable[]): Map<string, number> {
  const byId = new Map(booked.map((tt) => [tt.def.id, tt]))
  const out = new Map<string, number>()
  for (const tt of held) {
    const b = byId.get(tt.def.id)
    if (b) out.set(tt.def.id, tt.stops[tt.stops.length - 1].arriveT - b.stops[b.stops.length - 1].arriveT)
  }
  return out
}
