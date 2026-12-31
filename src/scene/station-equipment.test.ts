import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { decodeContext } from '../data/context'
import { stationBridges, type FobKitInfo } from './fob-layout'
import { at, dressPlatform, RailIndex, right, spine, type FaceIndex, type Placement, type PlatformKitInfo, type Pt, type StationKitInfo } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, footbridgeWays, osmRails, platformOutlines, streetCover } from './railway-context'
import { buildTrainTrack } from './track-geometry'

// The station equipment (#129), on the real Stations: stalls on the platforms,
// clear of their edges and their stairs; a booking office, ticket machines and
// an entrance indicator at the entrances, clear of every rail.
const root = join(__dirname, '../..')
const read = <T>(p: string) => JSON.parse(readFileSync(join(root, p), 'utf8')) as T
const EQUIP = read<StationKitInfo>('public/models/station/kit.json')
const FOB = read<FobKitInfo>('public/models/fob/kit.json')
const PLATFORM_KIT = read<PlatformKitInfo>('public/models/platform/kit.json')
const FACES: FaceIndex = { stations: [], labels: [], singles: [] }

const projection = createProjection(network)
const railway = decodeContext(readFileSync(join(root, 'public/context/railway.pbf')))
const footbridges = decodeContext(readFileSync(join(root, 'public/context/footbridges.pbf')))
const platforms = platformOutlines(railway, projection, corridorLocator(buildTrainTrack(network, projection, 0)), network)
const rails = osmRails(railway, projection) as Pt[][]
const index = new RailIndex(rails)
const onRoad = streetCover(decodeContext(readFileSync(join(root, 'public/context/roads.pbf'))), projection, decodeContext(readFileSync(join(root, 'public/context/buildings.pbf'))))
const bridges = stationBridges(platforms, rails, footbridgeWays(footbridges, projection), FOB, EQUIP, onRoad)

const inside = (ring: Pt[], p: Pt) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

/** How far p is from the ring's nearest edge. */
const edgeDistance = (ring: Pt[], p: Pt) => {
  let best = Infinity
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1]))
  }
  return best
}

function dressed(stationId: string) {
  return platforms
    .filter((p) => p.stationId === stationId)
    .map((p) => {
      const clear = bridges.flatMap((b) => b.dressing.clear.get(p.ring) ?? [])
      return { p, clear, d: dressPlatform(p.ring, p.stationId, p.ref, PLATFORM_KIT, FACES, index, clear, EQUIP) }
    })
}

describe('station equipment at the big Stations', () => {
  for (const id of ['dadar', 'bandra', 'andheri'])
    it(`${id} has a booking office, ticket machines and an entrance indicator at an entrance, and stalls on its platforms`, () => {
      const at = bridges.filter((b) => b.line.stationId === id).flatMap((b) => b.dressing.placements)
      for (const piece of ['booking-office', 'atvm', 'entrance-indicator']) expect(at.some((q) => q.piece === piece), piece).toBe(true)
      const stalls = dressed(id).flatMap(({ d }) => d?.placements ?? []).filter((q) => q.piece.startsWith('stall-'))
      expect(stalls.length).toBeGreaterThanOrEqual(4)
    })
})

describe('station equipment keeps out of the way', () => {
  const ids = network.stations.map((s) => s.id)

  it('every entrance piece stands clear of every rail and off every platform', () => {
    const rings = platforms.map((p) => p.ring)
    let n = 0
    for (const b of bridges)
      for (const e of b.dressing.entrances)
        for (const outline of e.outlines) {
          n++
          for (const p of outline) {
            expect(index.nearest(p)).toBeGreaterThan(EQUIP.place.RAIL_CLEAR)
            expect(rings.some((r) => inside(r, p))).toBe(false)
          }
        }
    expect(n).toBeGreaterThan(50)
  })

  it('hawkers line the way in at most entrances, facing it, on the ground off the streets and out of buildings, painted from the kit, none on another', () => {
    const H = EQUIP.hawkers!
    const kinds = new Set(Object.keys(H.pieces))
    let entrances = 0
    let lined = 0
    for (const b of bridges) {
      const mine = b.dressing.placements.filter((q) => kinds.has(q.piece))
      entrances += b.dressing.entrances.length
      if (mine.length) lined++
      for (const q of mine) {
        expect(H.tarps).toContain(q.paint!.hk_tarp)
        expect(H.cloths).toContain(q.paint!.hk_cloth)
        // On the ground under its own spot, not at the platform's height, and off every street (which stands above it) and out of every building.
        expect(q.onGround).toBe(true)
        const [l, w] = H.pieces[q.piece]
        const r = Math.min(l, w) / 2
        for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) expect(onRoad([q.x + dx, q.z + dz]), q.piece).toBe(false)
      }
      // No two closer than their footprints allow.
      for (const [i, a] of mine.entries())
        for (const c of mine.slice(i + 1)) {
          const [la, wa] = H.pieces[a.piece]
          const [lc, wc] = H.pieces[c.piece]
          expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeGreaterThan(Math.min(la, wa, lc, wc) / 2)
        }
    }
    expect(lined).toBeGreaterThan(entrances * 0.6)
  })

  it('every Station with platforms has an entrance', () => {
    const missing = ids.filter((id) => platforms.some((p) => p.stationId === id) && !bridges.some((b) => b.line.stationId === id && b.dressing.entrances.length))
    expect(missing).toEqual([])
  })

  it('every stall, kiosk, cooler and shelter stands on its platform, CLEAR in from each edge with a track, and outside every stair', () => {
    let n = 0
    for (const id of ids)
      for (const { p, clear, d } of dressed(id)) {
        if (!d) continue
        const sp = spine(p.ring)
        for (const q of d.placements as Placement[]) {
          const half = q.piece === 'stall-canteen' ? EQUIP.canteen.l / 2 : q.piece.startsWith('stall-') ? EQUIP.stall.l / 2 : q.piece === 'osop' ? EQUIP.osop.l / 2 : q.piece === 'shelter' ? EQUIP.shelter.l / 2 : q.piece === 'water-cooler' ? EQUIP.cooler.w / 2 : -1
          if (half < 0) continue
          n++
          // Where along the platform it stands: the spine sample nearest it.
          let best = 0
          let bestD = Infinity
          for (let s = 0; s <= d.length; s += 0.5) {
            const c = at(sp, s).c
            const dd = Math.hypot(c[0] - q.x, c[1] - q.z)
            if (dd < bestD) [best, bestD] = [s, dd]
          }
          expect(inside(p.ring, [q.x, q.z]), `${id} ${q.piece}`).toBe(true)
          for (const [a, b] of clear) expect(best + half <= a || best - half >= b, `${id} ${q.piece} in a stair's stretch`).toBe(true)
          // Its footprint's corners against the edges with a track.
          const r = right(at(sp, best).d)
          const w = at(sp, best).w
          const off = (q.x - at(sp, best).c[0]) * r[0] + (q.z - at(sp, best).c[1]) * r[1]
          const reach = q.piece === 'stall-canteen' ? EQUIP.canteen.d / 2 + 0.1 : q.piece.startsWith('stall-') ? EQUIP.stall.d / 2 + 0.4 : q.piece === 'osop' ? EQUIP.osop.d / 2 + 0.1 : q.piece === 'shelter' ? EQUIP.shelter.w / 2 : EQUIP.cooler.d / 2
          for (const f of d.facing) expect(w / 2 - (f * off + reach), `${id} ${q.piece} near the edge`).toBeGreaterThan(EQUIP.place.CLEAR - 0.6)
        }
      }
    expect(n).toBeGreaterThan(400)
  })

  it('railing (or at some Stations sheeting) runs along the back of every platform with a track along one side, on it, out of every stair, and nowhere else', () => {
    let backs = 0
    let sheets = 0
    for (const id of ids)
      for (const { p, clear, d } of dressed(id)) {
        if (!d) continue
        const mine = d.placements.filter((q) => q.piece.startsWith('back-'))
        if (d.facing.length !== 1) {
          expect(mine, `${id}: an island or a platform with no track has no back`).toEqual([])
          continue
        }
        expect(new Set(mine.map((q) => q.piece)).size, `${id}: one kind to a platform`).toBeLessThanOrEqual(1)
        const sp = spine(p.ring)
        for (const q of mine) {
          backs++
          if (q.piece === 'back-sheet') sheets++
          expect(inside(p.ring, [q.x, q.z]), `${id} back bay on its platform`).toBe(true)
          let best = 0
          let bestD = Infinity
          for (let s = 0; s <= d.length; s += 0.25) {
            const c = at(sp, s).c
            const dd = Math.hypot(c[0] - q.x, c[1] - q.z)
            if (dd < bestD) [best, bestD] = [s, dd]
          }
          const half = EQUIP.back!.bay / 2
          for (const [a, b] of clear) expect(best + half <= a + 0.3 || best - half >= b - 0.3, `${id} back bay in a stair's stretch`).toBe(true)
          // On the side away from the track, at its edge.
          const r = right(at(sp, best).d)
          const off = (q.x - at(sp, best).c[0]) * r[0] + (q.z - at(sp, best).c[1]) * r[1]
          expect(Math.sign(off), `${id} back bay away from the track`).toBe(-d.facing[0])
          expect(edgeDistance(p.ring, [q.x, q.z]), `${id} back bay at the edge`).toBeLessThan(0.2)
        }
      }
    expect(backs).toBeGreaterThan(300)
    expect(sheets).toBeGreaterThan(0)
    expect(sheets).toBeLessThan(backs / 2)
  })

  it('a One Station One Product kiosk and a canteen stall stand at most once a platform, the kiosk at Dadar, Bandra and Andheri', () => {
    let canteens = 0
    for (const id of ids) {
      for (const { d } of dressed(id))
        for (const piece of ['osop', 'stall-canteen']) {
          const n = (d?.placements ?? []).filter((q) => q.piece === piece).length
          expect(n, `${id} ${piece}`).toBeLessThanOrEqual(1)
          if (piece === 'stall-canteen') canteens += n
        }
      if (['dadar', 'bandra', 'andheri'].includes(id)) expect(dressed(id).flatMap(({ d }) => d?.placements ?? []).some((q) => q.piece === 'osop'), id).toBe(true)
    }
    expect(canteens).toBeGreaterThan(10)
  })
})
