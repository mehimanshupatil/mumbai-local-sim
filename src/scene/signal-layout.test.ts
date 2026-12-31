import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WESTERN_LINES, isHarbourLine } from '../sim/types'
import { allTimetables as timetables, network, trackLayout } from '../app-data'
import { decodeContext } from '../data/context'
import { trackForLineAt } from '../sim/lines'
import { RailIndex } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, osmRails, platformOutlines } from './railway-context'
import { DOUBLE_YELLOW, type DrawnRake, GREEN, RED, signalAspects, signalChains, YELLOW } from './signal-aspects'
import { GAP_POST_CLEAR_M, JUNCTIONS, signalLayout } from './signal-layout'
import { stopMarks } from './stop-marks'
import { buildTrainTrack } from './track-geometry'

const projection = createProjection(network)
const track = buildTrainTrack(network, projection, 0)
const railway = decodeContext(readFileSync(join(__dirname, '../../public/context/railway.pbf')))
const rails = osmRails(railway, projection)
const platforms = platformOutlines(railway, projection, corridorLocator(track), network).map((p) => p.ring)
const marks = stopMarks(network, timetables, trackLayout, track, platforms)
const kit = JSON.parse(readFileSync(join(__dirname, '../../public/models/signals/kit.json'), 'utf8'))
const P = kit.place
const { signals, gantries } = signalLayout(network, trackLayout, track, marks, {
  starter: P.STARTER,
  home: P.HOME,
  block: P.BLOCK,
  gap: P.GAP,
  clear: P.CLEAR,
  railClear: P.RAIL_CLEAR,
  rails,
  platforms,
})
const sections = network.sections

describe('signal placement', () => {
  it('signals every Line, no block section longer than a block', () => {
    // The Western Lines: the Harbour's signals are its own Route's (#205).
    for (let line = 0; line < WESTERN_LINES; line++) {
      const mine = signals.filter((s) => s.lines.includes(line)).map((s) => s.chainageM)
      expect(mine.length).toBeGreaterThan(20)
      // Gaps are short except where a gantry or post could not be placed.
      const gaps = mine.slice(1).map((c, i) => c - mine[i])
      const long = gaps.filter((g) => g > P.BLOCK * 1.6)
      expect(long.length / gaps.length).toBeLessThan(0.05)
    }
  })

  it('puts a starter beyond the stop mark of every real platform a Line stops at', () => {
    let found = 0
    let real = 0
    for (const m of marks.filter((m) => m.real && !isHarbourLine(m.lineId))) {
      const dir = m.direction === 'down' ? 1 : -1
      const want = network.stations.find((s) => s.id === m.stationId)!.chainageM + m.nose + dir * P.STARTER
      if (want <= 0 || want >= Math.max(...network.stations.map((s) => s.chainageM))) continue
      real++
      const track = trackForLineAt(sections, m.lineId, want)
      if (
        signals.some(
          (s) =>
            s.dir === dir &&
            Math.abs(s.chainageM - want) < 100 &&
            s.lines.some((l) => trackForLineAt(sections, l, want) === track),
        )
      )
        found++
    }
    expect(found / real).toBeGreaterThan(0.9)
  })

  it('stands every post clear of the rails and off the platforms', () => {
    const index = new RailIndex(rails)
    for (const s of signals.filter((s) => s.gantry === null)) expect(index.nearest([s.x, s.z])).toBeGreaterThanOrEqual(GAP_POST_CLEAR_M - 1e-6)
    // Most signals stand on their own post, as along the real line (cab ride):
    // gantries only where the tracks are packed too close for one.
    expect(signals.filter((s) => s.gantry !== null).length / signals.length).toBeLessThan(0.08)
    for (const g of gantries) {
      expect(index.nearest(g.a)).toBeGreaterThanOrEqual(P.RAIL_CLEAR - 1e-6)
      expect(index.nearest(g.b)).toBeGreaterThanOrEqual(P.RAIL_CLEAR - 1e-6)
    }
  })

  it('marks the homes at the junctions for a route indicator', () => {
    const at = new Set(
      signals
        .filter((s) => s.junction)
        .map((s) => JUNCTIONS.find((j) => Math.abs(network.stations.find((st) => st.id === j)!.chainageM - s.chainageM) < 1500)),
    )
    for (const j of JUNCTIONS) expect(at.has(j)).toBe(true)
  })
})

describe('signal aspects', () => {
  const chains = signalChains(signals)
  const line = 0 // Slow Down
  const mine = signals.filter((s) => s.lines[0] === line && s.dir === 1)
  const s0 = mine[10]
  const at = (k: number) => mine[10 + k].chainageM
  const show = (rakes: DrawnRake[]) => signalAspects(signals, chains, rakes, sections, network.railShares, new Uint8Array(signals.length))[s0.id]

  it('shows green with the line clear', () => {
    expect(show([])).toBe(GREEN)
  })

  it('steps red, yellow, double yellow, green as the train ahead moves on', () => {
    const rake = (tailAfter: number): DrawnRake => ({ lineId: line, dir: 1, tail: tailAfter, nose: tailAfter + 245 })
    expect(show([rake((at(0) + at(1)) / 2)])).toBe(RED)
    expect(show([rake((at(1) + at(2)) / 2)])).toBe(YELLOW)
    expect(show([rake((at(2) + at(3)) / 2)])).toBe(DOUBLE_YELLOW)
    expect(show([rake(at(3) + 50)])).toBe(GREEN)
  })

  it('is red while a train passes it, and ignores trains behind it or the other way', () => {
    expect(show([{ lineId: line, dir: 1, tail: s0.chainageM - 50, nose: s0.chainageM + 150 }])).toBe(RED)
    expect(show([{ lineId: line, dir: 1, tail: s0.chainageM - 400, nose: s0.chainageM - 150 }])).toBe(GREEN)
    expect(show([{ lineId: 1, dir: -1, tail: (at(0) + at(1)) / 2 + 245, nose: (at(0) + at(1)) / 2 }])).toBe(GREEN)
  })
})
