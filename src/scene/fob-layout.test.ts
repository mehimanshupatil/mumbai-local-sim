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

  it('brings an escalator down beside the stair at most bridges, on the platform, clear of its edges, the other way along it', () => {
    const off: string[] = []
    let withOne = 0
    for (const { line, dressing } of bridges) {
      if (dressing.escalators.length) withOne++
      for (const e of dressing.escalators) {
        const ring = platforms[e.platform].ring
        if (!corners(e.top, e.foot, KIT.escalator!.width).every((c) => inside(ring, c) && index.nearest(c) > KIT.place.STAIR_CLEAR)) off.push(`${line.stationId} off its platform`)
        // Its bridge's stair onto the same platform runs the other way, from beside it.
        const st = dressing.stairs.find((q) => q.platform === e.platform)
        if (!st) {
          off.push(`${line.stationId} with no stair`)
          continue
        }
        const se: Pt = [e.foot[0] - e.top[0], e.foot[1] - e.top[1]]
        const ss: Pt = [st.foot[0] - st.top[0], st.foot[1] - st.top[1]]
        if (se[0] * ss[0] + se[1] * ss[1] >= 0) off.push(`${line.stationId} the stair's way`)
        if (Math.hypot(e.top[0] - st.top[0], e.top[1] - st.top[1]) > KIT.width + 1) off.push(`${line.stationId} away from the deck`)
      }
    }
    expect(off).toEqual([])
    expect(withOne / bridges.length).toBeGreaterThan(0.4)
    expect(withOne).toBeLessThan(bridges.length)
  })

  it('stands a lift against the deck at some bridges, on the platform, clear of its edges, where no escalator comes down', () => {
    const off: string[] = []
    let lifts = 0
    for (const { line, dressing } of bridges)
      for (const l of dressing.lifts) {
        lifts++
        const ring = platforms[l.platform].ring
        if (!corners(l.top, l.foot, KIT.lift!.width).every((c) => inside(ring, c) && index.nearest(c) > KIT.place.STAIR_CLEAR)) off.push(`${line.stationId} off its platform`)
        if (dressing.escalators.some((e) => e.platform === l.platform)) off.push(`${line.stationId} beside an escalator`)
        if (!dressing.stairs.some((s) => s.platform === l.platform)) off.push(`${line.stationId} with no stair`)
      }
    expect(off).toEqual([])
    expect(lifts).toBeGreaterThan(10)
  })

  it('runs a long ramp down a platform at the ramp Stations only, one to a platform, clear of its edges and of every other bridge', () => {
    const off: string[] = []
    const ramps = bridges.flatMap((x) => x.dressing.ramps.map((r) => ({ ...r, x })))
    const segDist = (p: Pt, a: Pt, b: Pt) => {
      const e: Pt = [b[0] - a[0], b[1] - a[1]]
      const f = Math.max(0, Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / (e[0] * e[0] + e[1] * e[1] || 1)))
      return Math.hypot(p[0] - a[0] - e[0] * f, p[1] - a[1] - e[1] * f)
    }
    for (const { foot, top, platform, x } of ramps) {
      const id = x.line.stationId
      if (!KIT.place.RAMP_STATIONS!.includes(id)) off.push(`${id} not a ramp Station`)
      const ring = platforms[platform].ring
      if (!corners(top, foot, KIT.ramp!.width).every((c) => inside(ring, c) && index.nearest(c) > KIT.place.STAIR_CLEAR)) off.push(`${id} off its platform`)
      if (Math.abs(Math.hypot(foot[0] - top[0], foot[1] - top[1]) - KIT.ramp!.run) > 1) off.push(`${id} not its run`)
      // The other way from its stair, in the escalator's place.
      const st = x.dressing.stairs.find((q) => q.platform === platform)
      if (!st || (foot[0] - top[0]) * (st.foot[0] - st.top[0]) + (foot[1] - top[1]) * (st.foot[1] - st.top[1]) >= 0) off.push(`${id} not the other way from a stair`)
      if (x.dressing.escalators.some((e) => e.platform === platform) || x.dressing.lifts.some((e) => e.platform === platform)) off.push(`${id} beside an escalator or lift`)
      if (ramps.filter((r) => r.platform === platform).length > 1) off.push(`${id} two on a platform`)
      // Clear of every other bridge at the Station: its deck, and what comes down from it.
      for (const y of bridges) {
        if (y === x || y.line.stationId !== id) continue
        for (let k = 0; k <= 20; k++) {
          const p: Pt = [top[0] + ((foot[0] - top[0]) * k) / 20, top[1] + ((foot[1] - top[1]) * k) / 20]
          if (segDist(p, y.dressing.ends[0], y.dressing.ends[1]) < KIT.width / 2 + 1) off.push(`${id} under another deck`)
        }
        for (const q of [...y.dressing.stairs, ...y.dressing.escalators, ...y.dressing.lifts, ...y.dressing.ramps])
          if (q.platform === platform && (segDist(q.top, top, foot) < 2 || segDist(q.foot, top, foot) < 2)) off.push(`${id} across another bridge's stair`)
      }
    }
    expect([...new Set(off)]).toEqual([])
    expect(ramps.filter((r) => r.x.line.stationId === 'borivali').length).toBeGreaterThanOrEqual(2)
  })
})
