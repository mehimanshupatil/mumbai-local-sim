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
 * The blocks are the same for every train: each Track cut at every Station
 * and between them every `BLOCK_M` or less. A train holds a block from
 * entering it until its tail clears the far end: `CLEAR_S` after it leaves
 * that boundary, so a train standing at a platform still holds the block
 * behind it. Pure and deterministic: the same day always runs the same way.
 */
import type { NetworkData } from '../data/network-types'
import { lineAt } from './line-switch'
import { trackForLineAt } from './lines'
import type { Timetable } from './simulate'
import type { LegProfile } from './kinematics'

/** The longest block between two Stations, in metres. */
export const BLOCK_M = 750
/** From a train's leaving a block's far end to the block's being clear behind it, in seconds. */
export const CLEAR_S = 20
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

function runOf(network: NetworkData, tt: Timetable, bounds: number[]): Run {
  const { stops, legs } = tt
  const down = tt.def.direction === 'down'
  const at: number[] = [], stop: number[] = [], arrive: number[] = [], depart: number[] = []
  const push = (c: number, s: number, a: number, d: number) => {
    at.push(c); stop.push(s); arrive.push(a); depart.push(d)
  }
  for (let i = 0; i < stops.length; i++) {
    push(stops[i].chainageM, i, stops[i].arriveT, stops[i].departT)
    if (i + 1 === stops.length) break
    const c0 = stops[i].chainageM, c1 = stops[i + 1].chainageM
    const dist = Math.abs(c1 - c0)
    const between = bounds.filter((b) => (down ? b > c0 + 1 && b < c1 - 1 : b < c0 - 1 && b > c1 + 1))
    if (!down) between.reverse()
    for (const b of between) {
      const t = stops[i].departT + legs[i].durationS * easedTime(Math.abs(b - c0) / dist)
      push(b, -1, t, t)
    }
  }
  const index = new Map(bounds.map((b, k) => [b, k]))
  const near = (c: number) => {
    const hit = index.get(c)
    if (hit !== undefined) return hit
    let best = 0
    for (let k = 1; k < bounds.length; k++) if (Math.abs(bounds[k] - c) < Math.abs(bounds[best] - c)) best = k
    return best
  }
  // A block it crosses over between Lines in is held on every Track it is on there.
  const block: string[][] = []
  for (let k = 0; k + 1 < at.length; k++) {
    const idx = Math.min(near(at[k]), near(at[k + 1]))
    const tracks = new Set<number>()
    for (const f of [0.02, 0.5, 0.98]) {
      const c = at[k] + (at[k + 1] - at[k]) * f
      tracks.add(trackForLineAt(network.sections, lineAt(tt.def.lineId, tt.switches, c), c))
    }
    for (const sw of tt.switches ?? [])
      for (const edge of [sw.fromM, sw.toM])
        if ((edge - at[k]) * (edge - at[k + 1]) < 0) {
          tracks.add(trackForLineAt(network.sections, sw.lineId, edge))
          tracks.add(trackForLineAt(network.sections, tt.def.lineId, edge))
        }
    block.push([...tracks].sort((x, y) => x - y).map((tr) => `${tr}:${idx}`))
  }
  return { tt, at, stop, arrive, depart, block }
}

/** A min-heap of events by time, then by order pushed (deterministic). */
class Heap<T> {
  private items: { t: number; n: number; v: T }[] = []
  private n = 0
  get size() { return this.items.length }
  push(t: number, v: T) {
    const a = this.items
    a.push({ t, n: this.n++, v })
    for (let i = a.length - 1; i > 0; ) {
      const p = (i - 1) >> 1
      if (this.less(a[i], a[p])) { [a[i], a[p]] = [a[p], a[i]]; i = p } else break
    }
  }
  pop(): { t: number; v: T } | undefined {
    const a = this.items
    if (a.length === 0) return undefined
    const top = a[0], last = a.pop()!
    if (a.length) {
      a[0] = last
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1
        let m = i
        if (l < a.length && this.less(a[l], a[m])) m = l
        if (r < a.length && this.less(a[r], a[m])) m = r
        if (m === i) break
        ;[a[i], a[m]] = [a[m], a[i]]; i = m
      }
    }
    return top
  }
  private less(x: { t: number; n: number }, y: { t: number; n: number }) {
    return x.t < y.t || (x.t === y.t && x.n < y.n)
  }
}

/**
 * The day as it runs under block working: each Timetable's times moved on
 * wherever it waits for a block. Runs whose times are unchanged come back as
 * they were; the turnback chains and roads are left for relinkTermini to plan
 * again.
 */
export function holdAtSignals(network: NetworkData, timetables: Timetable[]): Timetable[] {
  const bounds = blockBoundaries(network)
  // The synthetic long-distance expresses are not the PTT's and have no paths of
  // their own among the locals: they run as booked, outside block working.
  const runs = timetables.map((tt) => runOf(network, tt, tt.def.serviceType === 'express' ? [] : bounds))
  const dep: number[][] = runs.map((r) => r.depart.slice())
  const arr: number[][] = runs.map((r) => r.arrive.slice())

  type Ev = { kind: 'want'; run: number; k: number } | { kind: 'release'; blocks: string[]; run: number }
  const heap = new Heap<Ev>()
  const owner = new Map<string, number>()
  const waiting = new Map<string, { run: number; k: number }[]>()
  let waiters = 0

  // Leave boundary k of run i at time t: hold its next block, free the one behind.
  const enter = (i: number, k: number, t: number) => {
    const r = runs[i]
    dep[i][k] = t
    for (const b of r.block[k]) owner.set(b, i)
    if (k > 0) heap.push(t + CLEAR_S, { kind: 'release', blocks: r.block[k - 1], run: i })
    const a = t + (r.arrive[k + 1] - r.depart[k])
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

  runs.forEach((r, i) => {
    if (r.at.length >= 2 && r.tt.def.serviceType !== 'express') heap.push(r.depart[0], { kind: 'want', run: i, k: 0 })
  })

  const pending: { t: number; run: number; k: number }[] = []
  for (;;) {
    for (let ev = heap.pop(); ev; ev = heap.pop()) {
      const { t, v } = ev
      if (v.kind === 'want') {
        const busy = runs[v.run].block[v.k].find((b) => owner.has(b) && owner.get(b) !== v.run)
        if (busy === undefined) enter(v.run, v.k, t)
        else {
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
            heap.push(t, { kind: 'want', run: w.run, k: w.k })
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
    const legs = stops.slice(0, -1).map((_, j) => heldLeg(r.tt.legs[j], r, at[j], at[j + 1], arr[i], dep[i]))
    return { ...r.tt, stops, legs, endT: stops[stops.length - 1].departT }
  })
}

/**
 * A leg from boundary k0 to k1 as it runs held: between boundaries the booked
 * leg's own motion, shifted; at a boundary it waited at, standing still.
 */
function heldLeg(base: LegProfile, r: Run, k0: number, k1: number, arr: number[], dep: number[]): LegProfile {
  const t0 = dep[k0]
  const booked0 = r.depart[k0]
  const durationS = arr[k1] - t0
  if (k1 - k0 === 1 && durationS === base.durationS) return base
  // Per boundary between: when it reached it and left it (from the leg's start), and the booked leg time there.
  const reach: number[] = [], leave: number[] = [], tau: number[] = []
  for (let k = k0; k <= k1; k++) {
    reach.push(k === k0 ? 0 : arr[k] - t0)
    leave.push(k === k1 ? durationS : dep[k] - t0)
    tau.push(k === k0 ? 0 : k === k1 ? base.durationS : r.arrive[k] - booked0)
  }
  const at = (tS: number) => {
    const t = Math.max(0, Math.min(durationS, tS))
    for (let m = 0; m < reach.length; m++) {
      if (t < reach[m]) {
        const p = base.at(tau[m - 1] + (t - leave[m - 1]))
        return p
      }
      if (t <= leave[m] && m > 0 && m < reach.length - 1) return { distanceM: base.at(tau[m]).distanceM, speedMps: 0 }
    }
    return base.at(base.durationS)
  }
  return { durationS, at }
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
