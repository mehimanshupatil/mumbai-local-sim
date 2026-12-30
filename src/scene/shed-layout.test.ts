import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { decodeContext } from '../data/context'
import { at, inside, right, spine, type PlatformKitInfo, type Pt } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, footbridgeWays, osmRails, platformOutlines } from './railway-context'
import { SHED_STYLE, shedReach, trainSheds, type ShedKitInfo } from './shed-layout'
import { buildTrainTrack } from './track-geometry'
import { stationBridges, type FobKitInfo } from './fob-layout'
import type { StationKitInfo } from './platform-layout'

// The train sheds (#267): Bandra's iron arches over the tracks between its
// platforms, from columns along their edges; Churchgate's steel truss shed
// over platforms and tracks alike.
const root = join(__dirname, '../..')
const KIT = JSON.parse(readFileSync(join(root, 'public/models/platform/kit.json'), 'utf8')) as PlatformKitInfo
const SHED = KIT.shed as ShedKitInfo

/** The least distance from p to a polyline. */
const toLine = (p: Pt, line: Pt[]) => {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const ex = bx - ax
    const ez = bz - az
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * ex + (p[1] - az) * ez) / (ex * ex + ez * ez || 1)))
    best = Math.min(best, Math.hypot(p[0] - ax - ex * t, p[1] - az - ez * t))
  }
  return best
}

describe('a train shed between two platforms', () => {
  // Two platforms 10 m wide running north (-z), 9 m apart: two tracks between them.
  const west: Pt[] = [
    [-24, 0],
    [-14, 0],
    [-14, -270],
    [-24, -270],
  ]
  const east: Pt[] = [
    [-5, 0],
    [5, 0],
    [5, -270],
    [-5, -270],
  ]
  const far: Pt[] = [
    [40, 0],
    [50, 0],
    [50, -270],
    [40, -270],
  ]
  const shed = trainSheds([west, east, far], 'arch', SHED, 0.7)
  const of = (piece: string) => shed.filter((p) => p.piece === piece)

  it('spans the tracks between the pair over the roofed middle, a bay at a time, ending at each end', () => {
    const bays = of('shed-arch-bay')
    expect(bays.length).toBe(Math.floor((270 * 0.7) / SHED.bay))
    for (const b of bays) {
      expect(b.x).toBeCloseTo(-9.5, 5)
      // Edge to edge 9 m, the columns inset either side.
      expect(b.scaleX * SHED.span).toBeCloseTo(9 + 2 * SHED.inset, 5)
    }
    expect(of('shed-arch-end')).toHaveLength(2)
  })

  it('stands its columns on the platforms, along each edge, and none toward a platform too far off', () => {
    const cols = of('shed-arch-column')
    expect(cols).toHaveLength(2 * of('shed-arch-bay').length)
    for (const c of cols) expect(inside(west, [c.x, c.z]) || inside(east, [c.x, c.z])).toBe(true)
    expect(shed.every((p) => p.x < 20)).toBe(true)
  })

  it('leaves a gap for a foot-over-bridge, an end each side of its deck', () => {
    const deck: [Pt, Pt] = [
      [-30, -130],
      [10, -130],
    ]
    const split = trainSheds([west, east, far], 'arch', SHED, 0.7, [deck]).filter((p) => p.piece !== 'shed-arch-column')
    expect(split.filter((p) => p.piece === 'shed-arch-end')).toHaveLength(4)
    // Each bay runs from its origin a bay north (-z): none reaches within 3 m of the deck.
    for (const b of split.filter((p) => p.piece === 'shed-arch-bay')) {
      const [n, s] = [b.z - SHED.bay, b.z]
      expect(n > -130 || s < -130, `bay ${n}–${s}`).toBe(true)
      expect(Math.min(Math.abs(n + 130), Math.abs(s + 130))).toBeGreaterThan(2.9)
    }
  })
})

describe('the train sheds on the real Stations', () => {
  const projection = createProjection(network)
  const railway = decodeContext(readFileSync(join(root, 'public/context/railway.pbf')))
  const platforms = platformOutlines(railway, projection, corridorLocator(buildTrainTrack(network, projection, 0)), network)
  const rails = osmRails(railway, projection) as Pt[][]
  const read = <T>(p: string) => JSON.parse(readFileSync(join(root, p), 'utf8')) as T
  const footbridges = decodeContext(readFileSync(join(root, 'public/context/footbridges.pbf')))
  const bridges = stationBridges(platforms, rails, footbridgeWays(footbridges, projection), read<FobKitInfo>('public/models/fob/kit.json'), read<StationKitInfo>('public/models/station/kit.json'))

  for (const [id, style] of Object.entries(SHED_STYLE).filter(([, st]) => st === 'ridge')) {
    it(`roofs ${id}'s platforms and tracks alike, each platform's roof meeting its neighbours' over the track between, its columns clear of a coach`, () => {
      const rings = platforms.filter((p) => p.stationId === id).map((p) => p.ring)
      const decks = bridges.filter((b) => b.line.stationId === id).map((b) => b.dressing.ends)
      expect(rings.length).toBeGreaterThanOrEqual(4)
      let meeting = 0
      rings.forEach((ring, i) => {
        const sp = spine(ring)
        const reach = shedReach(rings, i, SHED, decks)
        // Along the middle, away from any deck.
        const s = [0.35, 0.5, 0.65].map((f) => f * sp[sp.length - 1].s).find((x) => reach(x))
        expect(s, `${style} over platform ${i}`).toBeDefined()
        const q = at(sp, s!)
        const [l, r] = reach(s!)!
        for (const [side, out] of [[-1, l], [1, r]] as const) {
          expect(out).toBeGreaterThanOrEqual(q.w / 2 - 1e-6)
          if (out > q.w / 2 + 0.5) {
            meeting++
            // Its eaves over the middle of the track: a rail about as far beyond as the platform's edge is short of it.
            const n = right(q.d).map((v) => v * side) as Pt
            const eaves: Pt = [q.c[0] + n[0] * out, q.c[1] + n[1] * out]
            expect(Math.min(...rails.map((rl) => toLine(eaves, rl)))).toBeLessThan(2.5)
          }
        }
        const plinth = 0.4
        expect(Math.min(...rails.map((rl) => toLine(q.c, rl))) - plinth).toBeGreaterThan(1.85)
      })
      // A track between each two neighbours, roofed from both sides.
      expect(meeting).toBeGreaterThanOrEqual(2 * (rings.length - 2))
    })
  }

  for (const [id, style] of Object.entries(SHED_STYLE).filter(([, st]) => st === 'arch')) {
    it(`roofs ${id}'s tracks between its platforms, its columns on them and clear of a coach`, () => {
      const rings = platforms.filter((p) => p.stationId === id).map((p) => p.ring)
      const decks = bridges.filter((b) => b.line.stationId === id).map((b) => b.dressing.ends)
      expect(decks.length).toBeGreaterThan(0)
      const shed = trainSheds(rings, style, SHED, KIT.platform.CANOPY_SHARE, decks)
      // At least two spans between platforms, each much of a platform long.
      expect(shed.filter((p) => p.piece.endsWith('-end')).length).toBeGreaterThanOrEqual(4)
      expect(shed.filter((p) => p.piece.endsWith('-bay')).length * SHED.bay).toBeGreaterThan(300)
      // OSM's platforms mapped twice get one roof.
      const bays = shed.filter((p) => p.piece.endsWith('-bay')).map((p) => `${p.x.toFixed(0)},${p.z.toFixed(0)}`)
      expect(new Set(bays).size).toBe(bays.length)
      const plinth = 0.22
      for (const c of shed.filter((p) => p.piece.endsWith('-column'))) {
        const at: Pt = [c.x, c.z]
        expect(rings.some((r) => inside(r, at))).toBe(true)
        // A coach's body reaches 1.83 m out from its track's middle.
        const near = Math.min(...rails.map((r) => toLine(at, r)))
        expect(near - plinth).toBeGreaterThan(1.85)
      }
    })
  }
})
