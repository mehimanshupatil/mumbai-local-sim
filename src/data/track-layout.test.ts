/**
 * The baked track layout (src/data/western-tracks.json, `pnpm bake:tracks`):
 * where each Track really is, measured from OSM (#51).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WESTERN_LINES } from '../sim/types'
import {
  bake,
  LINE_CUT_HALF_M,
  MAX_LINE_STEP_M,
  MIN_TRACK_CENTRES_M,
  MIN_SHED_ROAD_M,
  railCrossingsAt,
  SECTION_MARGIN_M,
} from '../../scripts/bake-tracks'
import { trackLateralAtChainage } from '../scene/rake-geometry'
import { YARD_CAPACITY } from '../sim/simulate'
import type { NetworkData } from './network-types'
import { offsetInSection, sectionIndexAt, type TrackLayout } from './track-layout'
import western from './western.json'

const network = western as NetworkData
const layout = JSON.parse(readFileSync(new URL('./western-tracks.json', import.meta.url), 'utf8')) as TrackLayout

/**
 * Where Lines running opposite ways really share one road: Virar's platform
 * road on the slow side, which Fast Down crosses onto into Virar (fast trains
 * from Churchgate end there; Through Down rides Fast Down's rail here) and
 * Slow Up's own rail runs into (slow trains to Churchgate start there), no
 * crossover taking either round it.
 */
const virar = network.stations.find((s) => s.id === 'virar')!.chainageM
const terminalRoad = (a: number, b: number, m: number) => a === 1 && (b === 2 || b === 4) && m > virar - 1000 && m < virar
const stationAt = (id: string) => network.stations.find((s) => s.id === id)!.chainageM
const offsetsAt = (c: number) => {
  const section = layout.sections[sectionIndexAt(layout, c)]
  return Array.from({ length: section.tracks }, (_, t) => offsetInSection(layout, section, t, c))
}

describe('baked track layout', () => {
  it('is what a fresh bake gives', () => {
    expect(JSON.stringify(bake().layout) + '\n').toBe(readFileSync(new URL('./western-tracks.json', import.meta.url), 'utf8'))
  }, 180_000)

  it('has the network’s Sections, with samples past both ends of each', () => {
    expect(layout.sections.map(({ fromM, toM, tracks }) => ({ fromM, toM, tracks }))).toEqual(network.sections)
    // Added Tracks only where OSM is short: Mumbai Central–Mahalaxmi, Vile Parle–Andheri.
    expect(layout.sections.filter((s) => s.added).map((s) => [s.fromM, s.added])).toEqual([[4331, 2], [19704, 1]])
    for (const s of layout.sections) {
      expect(s.offsets).toHaveLength(s.tracks)
      expect(s.startM).toBeLessThanOrEqual(Math.max(-SECTION_MARGIN_M, s.fromM - SECTION_MARGIN_M + layout.stepM))
      const endM = s.startM + (s.offsets[0].length - 1) * layout.stepM
      expect(endM).toBeGreaterThanOrEqual(Math.min(network.lengthM, s.toM + SECTION_MARGIN_M - layout.stepM))
    }
  })

  it('keeps Tracks in order and a coach’s clearance apart', () => {
    for (const s of layout.sections) {
      for (let i = 0; i < s.offsets[0].length; i++) {
        for (let t = 1; t < s.tracks; t++) {
          expect(s.offsets[t][i] - s.offsets[t - 1][i]).toBeGreaterThan(MIN_TRACK_CENTRES_M - 0.02)
        }
      }
    }
  })

  it('never jumps: a Track moves sideways under 4 m in a 25 m step', () => {
    for (const s of layout.sections) {
      for (const row of s.offsets) {
        for (let i = 1; i < row.length; i++) expect(Math.abs(row[i] - row[i - 1])).toBeLessThan(4)
      }
    }
  })

  // Where the reference map was checked by eye (the plots in #51), every Track
  // OSM has sits on an OSM rail.
  const crossingsAt = railCrossingsAt()
  it.each([
    ['Churchgate', stationAt('churchgate') + 300],
    ['Dadar', stationAt('dadar')],
    ['Andheri', stationAt('andheri')],
    ['Borivali', stationAt('borivali')],
    ['Vasai Creek', 45_600],
    ['Virar', stationAt('virar')],
  ])('puts the Tracks on the real rails at %s', (_, c) => {
    const rails = crossingsAt(c)
    for (const o of offsetsAt(c)) {
      expect(Math.min(...rails.map((r) => Math.abs(r - o)))).toBeLessThan(1.5)
    }
  })

  // The rest of the Route, measured: where the Section's Tracks outnumber
  // OSM's (Mumbai Central–Mahalaxmi, Vile Parle–Andheri) the added Tracks
  // are allowed off the rails; everywhere else every Track should be on one.
  // What misses is a few hundred metres either side of a Section boundary,
  // where the real extra Tracks start before or after the baked boundary,
  // and the Mumbai Central approach. Pinned so it can only get better.
  it('puts every Track within 2 m of a real rail on 97% of the Route', () => {
    let cuts = 0
    let off = 0
    for (const s of layout.sections) {
      for (let c = s.fromM; c < s.toM; c += layout.stepM) {
        const rails = crossingsAt(c)
        const added = Math.max(s.added, s.tracks - rails.length)
        const missing = offsetsAt(c).filter((o) => Math.min(99, ...rails.map((r) => Math.abs(r - o))) > 2).length
        cuts++
        if (missing > added) off++
      }
    }
    expect(off / cuts).toBeLessThan(0.03)
  }, 60_000)

  // Where a train is drawn (layout.lines): along the real rails, from one to
  // the next where they cross over, which the Tracks eased between Sections
  // over a fixed 400 m did not do (a train up to 26 m off its rails at Mumbai
  // Central, 15 m through Khar Road's platforms).
  describe('each Line’s path', () => {
    const lineCrossingsAt = railCrossingsAt(LINE_CUT_HALF_M)
    const cuts = layout.lines[0].length
    // The Western Lines' paths: the Harbour's run on its own rails, from Mahim
    // to Goregaon only (src/sim/harbour.test.ts).
    const western = layout.lines.slice(0, WESTERN_LINES)

    it('runs the whole Route for every Line', () => {
      expect(western).toHaveLength(6)
      for (const path of western) expect((path.length - 1) * layout.stepM).toBeGreaterThan(network.lengthM - layout.stepM)
    })

    it('is on a real rail, within 1 m, on 99% of the Route', () => {
      let off = 0
      for (let i = 0; i < cuts; i++) {
        const rails = lineCrossingsAt(i * layout.stepM)
        for (const path of western) if (Math.min(99, ...rails.map((r) => Math.abs(r - path[i]))) > 1) off++
      }
      expect(off / (cuts * western.length)).toBeLessThan(0.01)
    }, 60_000)

    // Drawn between the samples too: through a turnout's lead and round a
    // curve, on the baked rails (pnpm bake:rails) the scene lays near the camera.
    it('is drawn on the baked rails, within 30 cm every 5 m, on 98.5% of the Route', () => {
      const bakedAt = railCrossingsAt(LINE_CUT_HALF_M, 'baked')
      let off = 0
      let n = 0
      for (let m = 0; m <= network.lengthM; m += 5) {
        const rails = bakedAt(m)
        for (let line = 0; line < WESTERN_LINES; line++, n++) {
          const o = trackLateralAtChainage(layout, line, m)
          if (Math.min(99, ...rails.map((r) => Math.abs(r - o))) > 0.3) off++
        }
      }
      expect(off / n).toBeLessThan(0.015)
    }, 120_000)

    // Changing rails along a real crossover's lead, as a train does: no step
    // sideways, no kink (#74). The path used to snap from one rail to the next,
    // or cut across the open ground between them, a metre at a time.
    it('changes rails smoothly, drawn every 5 m: no sideways step over 1 m, no kink over 30 cm', () => {
      for (let line = 0; line < WESTERN_LINES; line++) {
        let prev = trackLateralAtChainage(layout, line, 0)
        let prevStep = 0
        for (let m = 5; m <= network.lengthM; m += 5) {
          const o = trackLateralAtChainage(layout, line, m)
          const step = o - prev
          expect(Math.abs(step), `Line ${line} at ${m} m`).toBeLessThan(1)
          if (m > 5) expect(Math.abs(step - prevStep), `Line ${line} at ${m} m`).toBeLessThan(0.3)
          prev = o
          prevStep = step
        }
      }
    })

    // Drawn every 5 m, two Lines running opposite ways are never on one rail:
    // they pass, where they change sides, within a sample.
    it('never draws trains running opposite ways on one rail', () => {
      for (let a = 0; a < 6; a++)
        for (let b = a + 1; b < 6; b++) {
          if (a % 2 === b % 2) continue
          let run = 0
          for (let m = 0; m <= network.lengthM; m += 5) {
            const gap = Math.abs(trackLateralAtChainage(layout, a, m) - trackLateralAtChainage(layout, b, m))
            run = gap < 1 && !terminalRoad(a, b, m) ? run + 1 : 0
            expect(run, `${a}&${b} at ${m} m`).toBeLessThan(3)
          }
        }
    })

    // Where the Sections give them Tracks of their own, Slow Up and Fast Up
    // are drawn on rails of their own: Slow Up used to join Fast Up's out of
    // Churchgate and stay to Virar, the two drawn through each other on 91% of
    // it. What is left is Mumbai Central to Dadar, behind the 6-Track Section's
    // added Tracks.
    it('keeps Slow Up off Fast Up’s rail where four Tracks or more run', () => {
      let n = 0
      let shared = 0
      for (let m = 0; m <= network.lengthM; m += 5) {
        const near = layout.sections.filter((s) => s.toM > m - 2000 && s.fromM < m + 2000)
        if (Math.min(...near.map((s) => s.tracks)) < 4) continue
        n++
        if (Math.abs(trackLateralAtChainage(layout, 1, m) - trackLateralAtChainage(layout, 3, m)) < 1) shared++
      }
      expect(shared / n).toBeLessThan(0.2)
    })

    // Slow Down runs into Borivali on its own rail and stands at platform 4,
    // its doors on the right, as a slow train from Churchgate really does
    // (src/data/line-pins.ts): onto platform 4's rail over OSM's crossover at
    // about 33.75 km, never across open ground (once the Section's Tracks,
    // picked one road over, had it cross 5 m of it at 32.9 km).
    it('runs Slow Down into Borivali on its own rail and stands it at platform 4', () => {
      const at = (m: number) => trackLateralAtChainage(layout, 0, m)
      for (let m = 32_500; m <= 33_700; m += 5) expect(Math.abs(at(m) - at(32_500)), `${m} m`).toBeLessThan(2)
      for (let m = 34_030; m <= 34_340; m += 5) expect(at(m), `${m} m`).toBeGreaterThan(4)
      for (let m = 34_030; m <= 34_340; m += 5) expect(at(m), `${m} m`).toBeLessThan(6)
    })

    it('moves sideways no faster than a crossover', () => {
      for (const path of western)
        for (let i = 1; i < path.length; i++) expect(Math.abs(path[i] - path[i - 1])).toBeLessThan(MAX_LINE_STEP_M + 0.01)
    })

    // Two Lines running opposite ways change sides where the Sections order
    // them differently, and pass in one cut; they never run alongside closer
    // than two coaches can pass. The Tracks eased between Sections ran trains
    // through each other for up to 375 m.
    it('keeps trains running opposite ways a coach’s clearance apart, but where they change sides', () => {
      for (let a = 0; a < 6; a++)
        for (let b = a + 1; b < 6; b++) {
          if (a % 2 === b % 2) continue // the same way, they may share a rail
          const gap = (i: number) => layout.lines[a][i] - layout.lines[b][i]
          for (let i = 1; i < cuts - 1; i++) {
            if (Math.abs(gap(i)) > MIN_TRACK_CENTRES_M - 0.02 || terminalRoad(a, b, i * layout.stepM)) continue
            expect(Math.sign(gap(i - 1)), `${a}&${b} at ${i * layout.stepM} m`).toBe(-Math.sign(gap(i + 1)))
          }
        }
    })
  })

  it('stables every car shed’s Rakes on its roads, the shed’s own first, one Rake to a road', () => {
    const m = (a: [number, number], b: [number, number]) =>
      Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 111_320)
    for (const yard of network.yards) {
      const roads = layout.yards[yard.id]
      expect(roads, yard.id).toHaveLength(YARD_CAPACITY)
      for (const road of roads) {
        let length = 0
        for (let i = 1; i < road.length; i++) length += m(road[i - 1], road[i])
        // A road through the shed may be a little shorter than a Rake (MIN_SHED_ROAD_M).
        expect(length).toBeGreaterThan(MIN_SHED_ROAD_M - 1)
        expect(Math.min(...road.map((p) => m(p, [yard.lon, yard.lat])))).toBeLessThan(1500)
      }
    }
  })

  // Each terminal road (src/data/terminal-roads.ts) beside its platform, with
  // a path in from every Line its trains arrive on and out onto every Line
  // they leave on, for a 12-coach Rake: Borivali's bays leave for Churchgate
  // over the two crossovers of our own (src/data/added-rails.ts); OSM has none.
  it('bakes the terminal roads, each with its ways in and out for a 12-coach Rake', () => {
    const roads = layout.roads ?? []
    const ways = (station: string, road: string) =>
      roads
        .find((r) => r.station === station && r.road === road)
        ?.paths.filter((p) => p.cars === 12)
        .map((p) => `${p.way} ${p.line}`)
        .sort()
    for (const road of ['1', '2', '3', '4']) expect(ways('churchgate', road), `Churchgate ${road}`).toEqual(['in 1', 'in 3', 'out 0', 'out 2'])
    for (const road of ['1', '2', '3', '4']) expect(ways('borivali', road), `Borivali ${road}`).toEqual(['in 0', 'out 1'])
    // Where each stands: Churchgate's short of their buffer stops, Borivali's bays short of theirs.
    for (const r of roads) expect(r.lengthM, `${r.station} ${r.road}`).toBeGreaterThan(260)
    for (const r of roads.filter((r) => r.station === 'churchgate')) expect(r.noseM).toBeLessThan(-120)
  })

  it('crosses Vasai Creek on two bridges, a pair of Tracks on each', () => {
    const [a, b, c, d] = offsetsAt(45_600)
    expect(b - a).toBeLessThan(6)
    expect(d - c).toBeLessThan(6)
    expect(c - b).toBeGreaterThan(15)
  })
})
