/**
 * What each signal shows (#120): automatic block signalling, from where the
 * trains are drawn. A signal is red while a train stands in the section
 * just beyond it (up to the next signal on its Line), or is passing it;
 * yellow with one clear section beyond, double yellow with two, green with
 * three or more. A train counts on a signal's Track when its Line is on the
 * same Track there as one of the signal's Lines.
 */
import { clamp } from 'es-toolkit'
import type { RailShare, TrackSection } from '../data/network-types'
import { trackForLineAt } from '../sim/lines'
import type { SignalPlace } from './signal-layout'

export const RED = 0
export const YELLOW = 1
export const DOUBLE_YELLOW = 2
export const GREEN = 3
export type Aspect = typeof RED | typeof YELLOW | typeof DOUBLE_YELLOW | typeof GREEN

/** A train as drawn: its Line, way, and where its nose and tail are, chainage. */
export interface DrawnRake {
  lineId: number
  dir: 1 | -1
  nose: number
  tail: number
}

/** Each signal's next ones in travel along its first Line, for counting clear sections. */
export function signalChains(signals: SignalPlace[]): number[][] {
  const byLine = new Map<string, SignalPlace[]>()
  for (const s of signals) {
    for (const l of s.lines) {
      const key = `${l}`
      const list = byLine.get(key) ?? []
      list.push(s)
      byLine.set(key, list)
    }
  }
  for (const list of byLine.values()) list.sort((a, b) => a.dir * (a.chainageM - b.chainageM))
  return signals.map((s) => {
    const list = byLine.get(`${s.lines[0]}`) ?? []
    const i = list.indexOf(s)
    return list.slice(i + 1, i + 4).map((n) => n.chainageM)
  })
}

export function signalAspects(
  signals: SignalPlace[],
  chains: number[][],
  rakes: DrawnRake[],
  sections: TrackSection[],
  shares: readonly RailShare[] | undefined,
  out: Uint8Array,
): Uint8Array {
  for (let i = 0; i < signals.length; i++) {
    const s = signals[i]
    const tracks = s.lines.map((l) => trackForLineAt(sections, l, s.chainageM, shares))
    // The nearest tail ahead of the signal on its Track, or 0 when a train is passing it.
    let nearest = Infinity
    for (const r of rakes) {
      if (r.dir !== s.dir) continue
      if (!tracks.includes(trackForLineAt(sections, r.lineId, s.chainageM, shares))) continue
      const tail = s.dir * (r.tail - s.chainageM)
      const nose = s.dir * (r.nose - s.chainageM)
      if (nose <= 0) continue // behind the signal
      nearest = clamp(tail, 0, nearest)
    }
    // How many signals stand between it and that tail: each a clear section.
    let clear = 0
    for (const c of chains[i]) {
      if (s.dir * (c - s.chainageM) < nearest) clear++
      else break
    }
    out[i] = nearest === Infinity ? GREEN : (Math.min(clear, GREEN) as Aspect)
  }
  return out
}
