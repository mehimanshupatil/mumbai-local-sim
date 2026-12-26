import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { decodeContext } from '../data/context'
import { bridgeLines, dressBridge, stairCorners, stationBridges, type FobKitInfo } from './fob-layout'
import { dressPlatform, RailIndex, spine, type FaceIndex, type PlatformKitInfo, type Pt } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, footbridgeWays, osmRails, platformOutlines } from './railway-context'
import { PLATFORM_H } from './StationDressing'
import { buildTrainTrack } from './track-geometry'

const root = join(__dirname, '../..')
const KIT = JSON.parse(readFileSync(join(root, 'public/models/fob/kit.json'), 'utf8')) as FobKitInfo
const OHE = JSON.parse(readFileSync(join(root, 'public/models/ohe/kit.json'), 'utf8')) as { wire: { CATENARY: number } }
const PLATFORM_KIT = JSON.parse(readFileSync(join(root, 'public/models/platform/kit.json'), 'utf8')) as PlatformKitInfo
const FACES: FaceIndex = { stations: ['test'], labels: [], singles: [] }

const inside = (ring: Pt[], p: Pt) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}
const corners = stairCorners

// Running north (-z): a side platform 6 m wide, a track, an island 10 m wide, a track.
const SIDE: Pt[] = [
  [-16, 0],
  [-10, 0],
  [-10, -200],
  [-16, -200],
]
const ISLAND: Pt[] = [
  [-5, 0],
  [5, 0],
  [5, -200],
  [-5, -200],
]
const RAILS = new RailIndex([
  [
    [-7.5, 20],
    [-7.5, -220],
  ],
  [
    [7.5, 20],
    [7.5, -220],
  ],
])
const PLATFORMS = [SIDE, ISLAND].map((ring) => ({ ring, stationId: 'test' }))

describe('a foot-over-bridge across a Station', () => {
  const [line] = bridgeLines(PLATFORMS, [], KIT.place)
  const d = dressBridge(line, PLATFORMS, KIT, RAILS)!

  it('crosses every platform, on over the track beyond the last, where OSM maps none', () => {
    expect(line.mapped).toBe(false)
    const xs = d.ends.map((p) => p[0]).sort((a, b) => a - b)
    expect(xs[0]).toBeLessThan(-15)
    expect(xs[1]).toBeGreaterThan(7.5 + KIT.place.END - 0.6)
  })

  it('brings a stair down onto each platform, on it and clear of its track, and one down beyond the last track', () => {
    const onPlatform = d.stairs.filter((s) => s.platform >= 0)
    expect(onPlatform).toHaveLength(2)
    for (const s of onPlatform) {
      const ring = PLATFORMS[s.platform].ring
      for (const c of corners(s.top, s.foot, KIT.stair.width)) {
        expect(inside(ring, c)).toBe(true)
        expect(RAILS.nearest(c)).toBeGreaterThan(KIT.place.STAIR_CLEAR)
      }
    }
    // The side platform's along its back, away from its track.
    const side = onPlatform.find((s) => s.platform === 0)!
    expect(side.foot[0]).toBeLessThan(-13)
    expect(d.stairs.filter((s) => s.platform < 0)).toHaveLength(1)
  })

  it('keeps the stretch under each stair clear of the platform roof', () => {
    const stair = d.stairs.find((s) => s.platform === 1)!
    const dressed = dressPlatform(ISLAND, 'test', undefined, PLATFORM_KIT, FACES, RAILS, d.clear.get(ISLAND))!
    const sp = spine(ISLAND)
    // Distance along the spine: it runs north, from z = 0.
    const along = (p: Pt) => sp[0].c[1] - p[1] + sp[0].s
    const [s0, s1] = [along(stair.top), along(stair.foot)].sort((a, b) => a - b)
    const bays = dressed.placements.filter((p) => p.piece.startsWith('canopy-bay'))
    expect(bays.length).toBeGreaterThan(0)
    for (const b of bays) {
      // A bay stands at its start; a single roof turned round, at its end.
      const s = along([b.x, b.z])
      expect(s + PLATFORM_KIT.bay <= s0 || s >= s1).toBe(true)
    }
  })

  it("stands its deck clear of the overhead wires", () => {
    expect(PLATFORM_H + KIT.soffit).toBeGreaterThanOrEqual(OHE.wire.CATENARY + 0.3)
  })
})

describe('the foot-over-bridges at every Station', () => {
  const projection = createProjection(network)
  const railway = decodeContext(readFileSync(join(root, 'public/context/railway.pbf')))
  const footbridges = decodeContext(readFileSync(join(root, 'public/context/footbridges.pbf')))
  const platforms = platformOutlines(railway, projection, corridorLocator(buildTrainTrack(network, projection, 0)), network)
  const rails = osmRails(railway, projection) as Pt[][]
  const index = new RailIndex(rails)
  const bridges = stationBridges(platforms, rails, footbridgeWays(footbridges, projection), KIT)

  it('gives every Station with platforms its bridges, where OSM maps them at the big ones', () => {
    const at = new Set(bridges.map((b) => b.line.stationId))
    for (const s of network.stations) if (platforms.some((p) => p.stationId === s.id)) expect(at.has(s.id), s.id).toBe(true)
    for (const id of ['dadar', 'bandra', 'andheri', 'borivali']) {
      const mine = bridges.filter((b) => b.line.stationId === id)
      expect(mine.length, id).toBeGreaterThanOrEqual(2)
      expect(mine.every((b) => b.line.mapped)).toBe(true)
    }
  })

  it('lands every stair on a platform, clear of its edges, and none on a track', () => {
    const off: string[] = []
    for (const { line, dressing } of bridges)
      for (const s of dressing.stairs) {
        const cs = corners(s.top, s.foot, KIT.stair.width)
        if (s.platform >= 0) {
          const ring = platforms[s.platform].ring
          if (!cs.every((c) => inside(ring, c) && index.nearest(c) > KIT.place.STAIR_CLEAR)) off.push(`${line.stationId} on its platform`)
        } else if (!cs.every((c) => index.nearest(c) > 1.7)) off.push(`${line.stationId} beyond`)
      }
    expect(off).toEqual([])
  })
})
