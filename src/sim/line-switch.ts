/**
 * Crossing a train over to the other Line of its direction for a stretch
 * (#205). The timetable books every Service on one Line, but out on the open
 * line some catch the train ahead on it: an all-stops train from Virar on the
 * Up fast is caught by a later fast. WR crosses one over; so does the sim:
 * the train being caught on a fast Line runs on the slow Line from its stop
 * before the meeting to its stop after it, and a train catching another on a
 * slow Line runs one non-stop leg on the fast Line. Only where the rails take
 * it across and back (TrackLayout.transfers): over at its nearest stop before
 * the meeting with a crossover out, back at its nearest stop after it with one
 * back, otherwise not at all; and only where the two Lines are on different
 * Tracks all the way and the other Line stays clear of every train on it. Every train keeps its timetabled times.
 * Pure and deterministic.
 */
import type { NetworkData } from '../data/network-types'
import { trackForLineAt } from './lines'
import type { Timetable } from './simulate'
import { LINE_FAST_DOWN, LINE_FAST_UP, LINE_SLOW_DOWN, LINE_SLOW_UP } from './types'

/**
 * A stretch a train runs on another Line: chainage from `fromM` to `toM`
 * (fromM < toM), crossing over along transfer `out` and back along `back`
 * (indices into the transfers the planner was given).
 */
export interface LineSwitch {
  fromM: number
  toM: number
  lineId: number
  out: number
  back: number
}

/**
 * Where the rails let a train cross over between the two Lines of one
 * direction at a Station (TrackLayout.transfers, `pnpm bake:tracks`): leaving
 * it beyond the platform or arriving before it, off both Lines' rails from
 * `startM` to `endM`.
 */
export interface Transfer {
  station: string
  side: 'leave' | 'arrive'
  from: number
  to: number
  startM: number
  endM: number
}

/** Closer than this on one Line, out on the open line, is too close. */
export const CLOSE_M = 300
/** Within this of a Station is not the open line: trains there queue at its platforms. */
export const STATION_M = 400
const STEP_S = 10

const OTHER: Record<number, number> = {
  [LINE_FAST_DOWN]: LINE_SLOW_DOWN,
  [LINE_FAST_UP]: LINE_SLOW_UP,
  [LINE_SLOW_DOWN]: LINE_FAST_DOWN,
  [LINE_SLOW_UP]: LINE_FAST_UP,
}

/** The Line a train is on at a chainage: its own, but within a switch's stretch. */
export function lineAt(booked: number, switches: readonly LineSwitch[] | undefined, chainageM: number): number {
  if (switches) for (const s of switches) if (chainageM > s.fromM && chainageM < s.toM) return s.lineId
  return booked
}

/** Where a running train is at simTime (its stops' chainage while dwelling); null outside its run. */
function chainageAt(tt: Timetable, t: number): number | null {
  const { stops, legs } = tt
  if (t < stops[0].departT || t >= stops[stops.length - 1].arriveT) return null
  const sign = tt.def.direction === 'down' ? 1 : -1
  for (let i = 0; i < stops.length - 1; i++) {
    if (t < stops[i].departT) return stops[i].chainageM
    if (t < stops[i + 1].arriveT) return stops[i].chainageM + sign * legs[i].at(t - stops[i].departT).distanceM
  }
  return null
}

interface Track {
  tt: Timetable
  sign: number
  /** Chainage every STEP_S from `t0`, NaN outside the run. */
  t0: number
  at: Float64Array
}

/** For each Timetable that crosses over somewhere, its stretches on the other Line, by id: only where `transfers` take it across. */
export function planLineSwitches(network: NetworkData, timetables: Timetable[], transfers: readonly Transfer[]): Map<string, LineSwitch[]> {
  const transferAt = new Map<string, number>()
  transfers.forEach((x, i) => transferAt.set(`${x.station}:${x.side}:${x.from}:${x.to}`, i))
  const stations = network.stations.map((s) => s.chainageM).sort((a, b) => a - b)
  const open = (c: number) => {
    let lo = 0, hi = stations.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (stations[mid] < c) lo = mid + 1
      else hi = mid
    }
    return !(lo < stations.length && stations[lo] - c < STATION_M) && !(lo > 0 && c - stations[lo - 1] < STATION_M)
  }
  const sections = network.sections

  const tracks: Track[] = timetables.flatMap((tt) => {
    if (tt.def.lineId > LINE_FAST_UP || /^98/.test(tt.def.id)) return []
    const t0 = Math.ceil(tt.stops[0].departT / STEP_S) * STEP_S
    const n = Math.max(0, Math.floor((tt.stops[tt.stops.length - 1].arriveT - t0) / STEP_S) + 1)
    const at = new Float64Array(n)
    for (let k = 0; k < n; k++) at[k] = chainageAt(tt, t0 + k * STEP_S) ?? NaN
    return [{ tt, sign: tt.def.direction === 'down' ? 1 : -1, t0, at }]
  })
  // Seeded with the stretches each train already runs on another Line (src/sim/stretch-lines.ts).
  const switches = new Map<string, LineSwitch[]>(timetables.flatMap((tt) => (tt.switches?.length ? [[tt.def.id, tt.switches] as [string, LineSwitch[]]] : [])))
  const lineOf = (tr: Track, c: number) => lineAt(tr.tt.def.lineId, switches.get(tr.tt.def.id), c)
  const pos = (tr: Track, t: number) => {
    const k = (t - tr.t0) / STEP_S
    return k >= 0 && k < tr.at.length ? tr.at[k] : NaN
  }
  // Same direction only: the Lines of one direction are the ones a train crosses between.
  const byDir = new Map<number, Track[]>()
  for (const tr of tracks) (byDir.get(tr.sign) ?? byDir.set(tr.sign, []).get(tr.sign)!).push(tr)
  for (const group of byDir.values()) group.sort((a, b) => a.t0 - b.t0 || (a.tt.def.id < b.tt.def.id ? -1 : 1))
  const end = (tr: Track) => tr.t0 + (tr.at.length - 1) * STEP_S

  /** Every time two trains meet on one Line on the open line, from tFrom to tTo, with `only` among them if given. */
  const meetings = (group: Track[], only: Track | null, tFrom: number, tTo: number) => {
    const out: { a: Track; b: Track; t: number }[] = []
    const others = only ? group.filter((o) => o !== only) : group
    for (let i = 0; i < others.length; i++) {
      const a = only ?? others[i]
      for (let j = only ? i : i + 1; j < others.length; j++) {
        const b = others[j]
        const s = Math.max(a.t0, b.t0, tFrom), e = Math.min(end(a), end(b), tTo)
        let prev: number | null = null
        for (let t = s; t <= e; t += STEP_S) {
          const ca = pos(a, t), cb = pos(b, t)
          if (Number.isNaN(ca) || Number.isNaN(cb)) {
            prev = null
            continue
          }
          const same = lineOf(a, ca) === lineOf(b, cb)
          const ahead = a.sign * (ca - cb)
          if (same && open(ca) && open(cb) && (Math.abs(ca - cb) < CLOSE_M || (prev !== null && Math.sign(prev) !== Math.sign(ahead)))) out.push({ a, b, t })
          prev = same ? ahead : null
        }
      }
      if (only) break
    }
    return out
  }

  for (const group of byDir.values()) {
    const tried = new Set<string>()
    for (const first of meetings(group, null, 0, Infinity).sort((x, y) => x.t - y.t || (x.a.tt.def.id < y.a.tt.def.id ? -1 : 1))) {
      const key = `${first.a.tt.def.id}/${first.b.tt.def.id}`
      if (tried.has(key)) continue
      tried.add(key)
      // Still meeting, after the moves made so far?
      const now = meetings([first.a, first.b], null, first.t - 30 * 60, first.t + 30 * 60)
      if (!now.length) continue
      const t0 = now[0].t, t1 = now[now.length - 1].t
      const { a, b } = now[0]
      const ca = pos(a, t0), cb = pos(b, t0)
      // The one ahead when they meet is being caught, the other catching it.
      const [caught, catching] = a.sign * (ca - cb) >= 0 ? [a, b] : [b, a]
      const line = lineOf(caught, pos(caught, t0))
      const tryMove = (tr: Track): boolean => {
        const from = pos(tr, t0), to = pos(tr, t1)
        const stops = tr.tt.stops
        const own = lineOf(tr, from)
        const target = OTHER[own]
        if (target === undefined) return false
        // Its stops before and after the meeting, in travel, nearest first.
        const before = stops.filter((s) => tr.sign * (s.chainageM - from) <= 0).reverse()
        const after = stops.filter((s) => tr.sign * (s.chainageM - to) >= 0)
        // Onto a fast Line only for a leg it runs without stopping: most stations have no platform on it.
        const fast = target === LINE_FAST_DOWN || target === LINE_FAST_UP
        let move: { out: number; back: number; lo: number; hi: number } | null = null
        for (const s0 of fast ? before.slice(0, 1) : before) {
          const out = transferAt.get(`${s0.id}:leave:${own}:${target}`)
          if (out === undefined) continue
          for (const s1 of fast ? after.slice(0, 1) : after) {
            const back = transferAt.get(`${s1.id}:arrive:${target}:${own}`)
            if (back === undefined) continue
            const o = transfers[out], k = transfers[back]
            // Back over only once it is across, and across before it meets the other.
            const outEnd = tr.sign > 0 ? o.endM : o.startM
            const backStart = tr.sign > 0 ? k.startM : k.endM
            if (tr.sign * (backStart - outEnd) <= 0 || tr.sign * (from - outEnd) <= 0 || tr.sign * (backStart - to) <= 0) continue
            move = { out, back, lo: Math.min(o.startM, k.startM), hi: Math.max(o.endM, k.endM) }
            break
          }
          if (move) break
        }
        if (!move) return false
        const { lo, hi } = move
        // The two Lines on different Tracks all the way, or crossing over gains nothing.
        for (let c = lo; c <= hi; c += 100)
          if (trackForLineAt(sections, target, c, network.railShares) === trackForLineAt(sections, lineOf(tr, c), c, network.railShares)) return false
        const id = tr.tt.def.id
        const had = switches.get(id)
        // Taken only if it then meets fewer trains over its run, on either Line, than it did.
        const was = meetings(group, tr, tr.t0, end(tr)).length
        switches.set(id, [...(had ?? []), { fromM: lo, toM: hi, lineId: target, out: move.out, back: move.back }])
        const met = meetings(group, tr, tr.t0, end(tr))
        const onTarget = met.some((m) => {
          const c = pos(tr, m.t)
          return c > lo && c < hi
        })
        if (onTarget || met.length >= was) {
          if (had) switches.set(id, had)
          else switches.delete(id)
          return false
        }
        return true
      }
      if (line === LINE_FAST_DOWN || line === LINE_FAST_UP) tryMove(caught) || tryMove(catching)
      else tryMove(catching) || tryMove(caught)
    }
  }
  return switches
}
