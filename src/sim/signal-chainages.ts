/**
 * Where the colour-light signals stand along the Route, by chainage (#120,
 * #205). Every Western Line gets, in its own direction of travel, a starter
 * `starter` beyond each of its real stop marks (where the cab stops, short of
 * the platform's far end) and a home a Rake's length and `home` before it;
 * between them automatics, evenly spaced no more than `block` apart. Lines
 * sharing a Track at a spot share its signals, the higher kind kept.
 *
 * Pure. The scene stands a signal at each (src/scene/signal-layout.ts) and
 * block working holds trains at them (src/sim/block-working.ts), so a train
 * held back waits with its cab at a red signal.
 */
import type { NetworkData } from '../data/network-types'
import { trackForLineAt } from './lines'
import { WESTERN_LINES, type Direction } from './types'

export type SignalKind = 'starter' | 'home' | 'automatic'

/** Where a train on a Line stops its cab at a Station: `nose` metres from the Station's chainage. */
export interface StopNose {
  stationId: string
  lineId: number
  direction: Direction
  nose: number
  /** Beside a real platform (OSM's), not the old pull-up. */
  real: boolean
}

export interface SignalSpacing {
  starter: number
  home: number
  block: number
  gap: number
  junctions?: string[]
}

export interface SignalAt {
  kind: SignalKind
  /** Down 1, up -1. */
  dir: 1 | -1
  chainageM: number
  /** Its Track there. */
  track: number
  junction: boolean
  /** The Lines it signals, on that Track. */
  lines: number[]
}

export const JUNCTIONS = ['dadar', 'bandra', 'andheri', 'borivali']
/** A 12-car Rake's length, near enough: the home stands this much and `home` before the stop mark. */
const RAKE_M = 245

const RANK: Record<SignalKind, number> = { starter: 0, home: 1, automatic: 2 }

interface Candidate {
  kind: SignalKind
  line: number
  dir: 1 | -1
  c: number
  junction: boolean
}

export function signalChainages(network: NetworkData, noses: StopNose[], lineCount: number, o: SignalSpacing): SignalAt[] {
  const sections = network.sections
  const first = Math.min(...network.stations.map((s) => s.chainageM))
  const last = Math.max(...network.stations.map((s) => s.chainageM))
  const junctions = new Set(o.junctions ?? JUNCTIONS)
  const stationAt = new Map(network.stations.map((s) => [s.id, s.chainageM]))

  // 1. Each Line's signals along its own run.
  const candidates: Candidate[] = []
  // The Western Lines only: the Harbour's signals are its own Route's (#205).
  for (let line = 0; line < Math.min(WESTERN_LINES, lineCount); line++) {
    const dir: 1 | -1 = line % 2 === 0 ? 1 : -1
    const fixed: Candidate[] = []
    for (const m of noses) {
      if (m.lineId !== line || !m.real) continue
      if ((m.direction === 'down' ? 1 : -1) !== dir) continue
      // A stop mark's nose is where the cab stops, from its Station's chainage.
      const nose = (stationAt.get(m.stationId) ?? 0) + m.nose
      const starter = nose + dir * o.starter
      const home = nose - dir * (RAKE_M + o.home)
      if (starter > first && starter < last) fixed.push({ kind: 'starter', line, dir, c: starter, junction: false })
      if (home > first && home < last) fixed.push({ kind: 'home', line, dir, c: home, junction: junctions.has(m.stationId) })
    }
    fixed.sort((a, b) => a.c - b.c)
    // A starter and a home closer than the gap: keep the starter.
    const kept: Candidate[] = []
    for (const f of fixed) {
      const prev = kept[kept.length - 1]
      if (prev && f.c - prev.c < o.gap) {
        if (RANK[f.kind] < RANK[prev.kind]) kept[kept.length - 1] = f
        continue
      }
      kept.push(f)
    }
    // Automatics between, evenly, no more than a block apart, and from the Route's ends.
    const stops = [first, ...kept.map((k) => k.c), last]
    for (let i = 0; i < stops.length - 1; i++) {
      const gap = stops[i + 1] - stops[i]
      const n = Math.ceil(gap / o.block) - 1
      for (let k = 1; k <= n; k++) kept.push({ kind: 'automatic', line, dir, c: stops[i] + (gap * k) / (n + 1), junction: false })
    }
    candidates.push(...kept)
  }

  // 2. Lines sharing a Track: one signal for both, the higher kind kept.
  candidates.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.c - b.c)
  const merged: SignalAt[] = []
  const byKey = new Map<string, SignalAt[]>()
  for (const cand of candidates) {
    const trackNo = trackForLineAt(sections, cand.line, cand.c, network.railShares)
    const key = `${trackNo}:${cand.dir}`
    const list = byKey.get(key) ?? []
    const near = list.find((m) => Math.abs(m.chainageM - cand.c) < o.gap && trackForLineAt(sections, m.lines[0], cand.c, network.railShares) === trackNo)
    if (near) {
      if (!near.lines.includes(cand.line)) near.lines.push(cand.line)
      continue
    }
    const entry: SignalAt = { kind: cand.kind, dir: cand.dir, chainageM: cand.c, track: trackNo, junction: cand.junction, lines: [cand.line] }
    list.push(entry)
    byKey.set(key, list)
    merged.push(entry)
  }
  return merged
}
