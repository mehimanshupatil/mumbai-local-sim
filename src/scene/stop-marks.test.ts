import { lineAt } from '../sim/line-switch'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { allTimetables as timetables, network, trackLayout } from '../app-data'
import { decodeContext } from '../data/context'
import stopNoses from '../data/stop-noses.json'
import { RailIndex } from './platform-layout'
import { createProjection } from './projection'
import { platformNoseOffsetM } from './rake-geometry'
import { corridorLocator, platformOutlines } from './railway-context'
import { MAX_NOSE_M, STOP_MARGIN_M, stopKey, stopMarks } from './stop-marks'
import { buildTrainTrack, TERMINUS_STUB_M } from './track-geometry'

const projection = createProjection(network)
const track = buildTrainTrack(network, projection, 0)
const railway = decodeContext(readFileSync(join(__dirname, '../../public/context/railway.pbf')))
const rings = platformOutlines(railway, projection, corridorLocator(track), network).map((p) => p.ring)
const marks = stopMarks(network, timetables, trackLayout, track, rings)
const edges = new RailIndex(rings.map((r) => [...r, r[0]]))

describe('where a motorman stops', () => {
  it('is baked for the sim as the scene works it out (pnpm bake:noses)', () => {
    // Block working holds trains at the signals, which stand by these (src/sim/signal-chainages.ts).
    expect(marks.map((m) => ({ stationId: m.stationId, lineId: m.lineId, direction: m.direction, nose: m.nose, real: m.real }))).toEqual(stopNoses)
  })

  it('has one stop mark for every Station, Line and direction the timetable halts at', () => {
    // The Line it is on at the halt: on a stretch, the slow one (src/sim/stretch-lines.ts).
    const halts = new Set(timetables.flatMap((tt) => tt.stops.map((s) => stopKey(s.id, lineAt(tt.def.lineId, tt.switches, s.chainageM), tt.def.direction))))
    expect(new Set(marks.map((m) => stopKey(m.stationId, m.lineId, m.direction)))).toEqual(halts)
    expect(marks).toHaveLength(halts.size)
  })

  it('stops at the real platform at most halts', () => {
    expect(marks.filter((m) => m.real).length / marks.length).toBeGreaterThan(0.85)
  })

  it('puts the cab beside its platform, a little short of the far end', () => {
    for (const m of marks.filter((m) => m.real)) {
      expect(edges.nearest([m.x, m.z]), stopKey(m.stationId, m.lineId, m.direction)).toBeLessThan(4.5)
      // A platform running on 400 m past the Station is several run together: its end is not known.
      if (Math.abs(m.nose) >= MAX_NOSE_M) continue
      // Past the mark, in the direction of travel, the platform runs out within the margin and a bit.
      const ahead = STOP_MARGIN_M + 6
      const px = m.x + Math.sin(m.heading) * ahead
      const pz = m.z + Math.cos(m.heading) * ahead
      expect(edges.nearest([px, pz]), `${stopKey(m.stationId, m.lineId, m.direction)} past its end`).toBeGreaterThan(2)
    }
  })

  it('keeps a train at Churchgate short of the buffer stops', () => {
    for (const m of marks.filter((m) => m.stationId === 'churchgate')) expect(-m.nose).toBeLessThan(TERMINUS_STUB_M - 40)
  })

  it('falls back to the old pull-up only where OSM maps no platform beside the Line', () => {
    expect(marks.filter((m) => m.stationId === 'dahanuroad').every((m) => !m.real)).toBe(true)
  })

  it('never backs a train, even where its platform ends short of the Station', () => {
    for (const off of [-140, -60, 30, 140, 260]) {
      let last = -Infinity
      // Approaching a stop at chainage 10000 going down, the nose = chainage + offset.
      for (let c = 9000; c <= 10000; c += 5) {
        const nose = c + platformNoseOffsetM(c, 10000, 9999, off, off)
        expect(nose, `offset ${off} at ${c}`).toBeGreaterThanOrEqual(last - 1e-6)
        last = nose
      }
    }
  })
})
