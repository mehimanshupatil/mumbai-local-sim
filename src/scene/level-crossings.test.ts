import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { decodeContext } from '../data/context'
import type { TrainState } from '../sim/types'
import { crossingClosed, crossingInputs, crossingSites, type CrossingKitInfo } from './level-crossings'
import { RailIndex, type Pt } from './platform-layout'
import { createProjection } from './projection'
import { rakeLengthM } from './rake-coaches'
import { corridorLocator, osmRails } from './railway-context'
import { buildTrainTrack } from './track-geometry'

const root = join(__dirname, '../..')
const KIT = JSON.parse(readFileSync(join(root, 'public/models/crossing/kit.json'), 'utf8')) as CrossingKitInfo
const P = KIT.place

const train = (over: Partial<TrainState>): TrainState =>
  ({ id: 't', cars: 12, direction: 'down', chainageM: 0, dwelling: false, speedMps: 22, parkedYardId: null, ...over }) as TrainState
const closed = (c: number, t: TrainState) => crossingClosed(c, [t], rakeLengthM, P)

describe('a level crossing closes for a train and opens after it', () => {
  it('stays open while a down train is still far off, closes as it comes near', () => {
    expect(closed(10_000, train({ chainageM: 10_000 - 2000 }))).toBe(false)
    expect(closed(10_000, train({ chainageM: 10_000 - 500 }))).toBe(true)
  })

  it('closes early enough for the barriers to be down before a fast train arrives', () => {
    for (const speed of [15, 22, 28]) {
      // Find where it closes, walking the train in.
      let at = 3000
      while (at > 0 && !closed(10_000, train({ chainageM: 10_000 - at, speedMps: speed }))) at -= 5
      expect(at / speed).toBeGreaterThan(P.SWING_S + 10)
    }
  })

  it('stays closed while the train is on the crossing and opens once its last coach is TAIL_M past', () => {
    const len = rakeLengthM(12)
    expect(closed(10_000, train({ chainageM: 10_000 + len / 2 }))).toBe(true)
    expect(closed(10_000, train({ chainageM: 10_000 + len + P.TAIL_M - 1 }))).toBe(true)
    expect(closed(10_000, train({ chainageM: 10_000 + len + P.TAIL_M + 1 }))).toBe(false)
  })

  it('reads an up train the other way round', () => {
    expect(closed(10_000, train({ direction: 'up', chainageM: 10_500 }))).toBe(true)
    expect(closed(10_000, train({ direction: 'up', chainageM: 9_500 - rakeLengthM(12) }))).toBe(false)
  })

  it('a train standing at a platform closes it only when the crossing is just ahead of its cab', () => {
    expect(closed(10_000, train({ chainageM: 10_000 - 400, dwelling: true, speedMps: 0 }))).toBe(false)
    expect(closed(10_000, train({ chainageM: 10_000 - 60, dwelling: true, speedMps: 0 }))).toBe(true)
  })

  it('a parked rake closes nothing', () => {
    expect(closed(10_000, train({ chainageM: 10_000, parkedYardId: 'virar-shed' }))).toBe(false)
  })
})

describe('the level crossings OSM maps on the line', () => {
  const projection = createProjection(network)
  const read = (l: string) => decodeContext(readFileSync(join(root, `public/context/${l}.pbf`)))
  const { points, roads } = crossingInputs(read('crossings'), read('roads'), projection)
  const rails = osmRails(read('railway'), projection) as Pt[][]
  const index = new RailIndex(rails)
  const virar = network.stations.find((s) => s.id === 'virar')!.chainageM
  const locate = corridorLocator(buildTrainTrack(network, projection, 0))
  const sites = crossingSites(points, rails, roads, KIT, locate, virar)
  const north = sites.filter((s) => s.chainageM > virar)

  it('are none between Churchgate and Virar, though OSM still maps some there', () => {
    expect(sites.filter((s) => s.chainageM < virar)).toEqual([])
    const mapped = points.filter(({ p }) => index.nearest(p) < 2 && (locate(p[0], p[1])?.chainageM ?? Infinity) < virar)
    expect(mapped.length).toBeGreaterThan(10)
  })

  it('are many north of Virar, each with the road laid level across every track it crosses', () => {
    expect(north.length).toBeGreaterThan(35)
    for (const s of north) {
      expect(s.pieces.filter((p) => p.piece === 'lc-road')).toHaveLength(1)
      expect(s.pieces.filter((p) => p.piece === 'lc-panel').length).toBeGreaterThanOrEqual(2)
    }
  })

  it('nearly all have a barrier on each side of the line, across the road', () => {
    const both = north.filter((s) => {
      if (s.barriers.length !== 2) return false
      const [a, b] = s.barriers
      // On opposite sides of the line: the road's direction separates them.
      return ((a.x - s.x) * s.road[0] + (a.z - s.z) * s.road[1]) * ((b.x - s.x) * s.road[0] + (b.z - s.z) * s.road[1]) < 0
    })
    expect(both.length / north.length).toBeGreaterThan(0.9)
  })

  it('stands every barrier, light, sign and lodge clear of the rails', () => {
    for (const s of sites)
      for (const p of s.pieces) if (!['lc-road', 'lc-ramp', 'lc-panel'].includes(p.piece)) expect(index.nearest([p.x, p.z]), `${s.id} ${p.piece}`).toBeGreaterThan(P.RAIL_CLEAR)
  })
})
