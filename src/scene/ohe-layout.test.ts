import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network, trackLayout } from '../app-data'
import { decodeContext } from '../data/context'
import { LINE_FAST_DOWN, LINE_FAST_UP, LINE_SLOW_DOWN, LINE_SLOW_UP } from '../sim/types'
import { AreaIndex, type Pt } from './lineside-place'
import { oheLayout } from './ohe-layout'
import { RailIndex } from './platform-layout'
import { createProjection } from './projection'
import { railPoint } from './rake-geometry'
import { corridorLocator, crossings, osmRails, platformOutlines } from './railway-context'
import { buildTrainTrack, poseAt } from './track-geometry'

const ctx = (name: string) => decodeContext(readFileSync(join(__dirname, `../../public/context/${name}.pbf`)))
const projection = createProjection(network)
const track = buildTrainTrack(network, projection, 0)
const railway = ctx('railway')
const locate = corridorLocator(track)
const allRails = osmRails(railway, projection)
const rails = osmRails(railway, projection, (p) => p.tunnel !== 'yes')
const platforms = platformOutlines(railway, projection, locate, network).map((p) => p.ring)
const kit = JSON.parse(readFileSync(join(__dirname, '../../public/models/ohe/kit.json'), 'utf8'))
const ohe = oheLayout(network, trackLayout, track, {
  place: kit.place,
  wire: kit.wire,
  anchor: kit.anchor,
  rails,
  allRails,
  platforms,
  crossings: crossings(railway, ctx('water'), projection, locate),
})
const end = Math.max(...network.stations.map((s) => s.chainageM))

describe('overhead equipment', { timeout: 60_000 }, () => {
  it('supports the wire at a steady rhythm: nearly every span has a mast', () => {
    expect(ohe.supported / ohe.cuts).toBeGreaterThan(0.95)
  })

  it('stands no mast on a track or a platform', () => {
    const near = new RailIndex(allRails)
    const plat = new AreaIndex(platforms)
    for (const m of [...ohe.masts, ...ohe.anchors]) {
      expect(near.nearest([m.x, m.z])).toBeGreaterThanOrEqual(kit.place.MAST_CLEAR)
      expect(plat.contains([m.x, m.z])).toBe(false)
    }
  })

  it('spans the tracks with portals at the big stations', () => {
    for (const id of ['dadar', 'andheri', 'borivali']) {
      const s = network.stations.find((s) => s.id === id)!
      const p = poseAt(track, s.chainageM)
      const near = ohe.portals.filter((q) => Math.hypot(q.a[0] - p.x, q.a[1] - p.z) < 400)
      expect(near.length, id).toBeGreaterThan(0)
      expect(Math.max(...near.map((q) => q.drops.length)), id).toBeGreaterThanOrEqual(4)
    }
  })

  it('hangs the contact wire over every running Line nearly all the way', () => {
    // The contact wire's points, every few metres, indexed.
    const wires = new RailIndex(ohe.wires.map((w) => w.map((s) => s.contact)))
    for (const line of [LINE_SLOW_DOWN, LINE_SLOW_UP, LINE_FAST_DOWN, LINE_FAST_UP]) {
      let over = 0
      let n = 0
      const at = { x: 0, z: 0 }
      for (let c = 200; c < end - 200; c += 100) {
        railPoint(trackLayout, track, c, 0, line, at)
        n++
        // Within the stagger and the Tracks' 2 m from OSM's rails.
        if (wires.nearest([at.x, at.z] as Pt) < 2.5) over++
      }
      expect(over / n, `line ${line}`).toBeGreaterThan(0.97)
    }
  })

  it('staggers the contact wire from side to side, and sags the catenary between masts', () => {
    const w = ohe.wires.find((w) => w.length > 20)!
    const offsets = w.filter((s) => s.support).map((s) => Math.hypot(s.contact[0] - s.cat[0], s.contact[1] - s.cat[1]))
    for (const o of offsets) expect(o).toBeCloseTo(kit.wire.STAGGER, 5)
    expect(Math.max(...w.map((s) => s.sag))).toBeGreaterThan(kit.wire.SAG * 0.8)
    for (const s of w.filter((s) => s.support)) expect(s.sag).toBe(0)
  })

  it('anchors the wires where they end, and not where a way merely splits', () => {
    // Churchgate's buffer stops: each track's wires end there, anchored.
    const s = network.stations.find((s) => s.id === 'churchgate')!
    const p = poseAt(track, s.chainageM)
    const there = ohe.anchors.filter((a) => Math.hypot(a.x - p.x, a.z - p.z) < 400)
    expect(there.length).toBeGreaterThanOrEqual(2)
    // Far fewer anchors than runs: most run ends carry on into the next way.
    expect(ohe.anchors.length).toBeLessThan(ohe.wires.length)
    for (const a of ohe.anchors) {
      const d = Math.hypot(a.x - a.cat[0], a.z - a.cat[1])
      expect(d).toBeGreaterThan(kit.anchor.RUN - 1)
      expect(d).toBeLessThan(kit.anchor.RUN + kit.place.MAST_GAP + kit.place.PUSH + 1)
    }
  })
  it('stands lattice masts mostly, I-beams on some stretches, and lattice at every portal', () => {
    const i = ohe.masts.filter((m) => m.kind === 'i').length
    const share = i / ohe.masts.length
    expect(share).toBeGreaterThan(0.05)
    expect(share).toBeLessThan(0.45)
    const portalEnds = new Set(ohe.portals.flatMap((p) => [p.a, p.b].map((q) => `${q[0]},${q[1]}`)))
    for (const m of ohe.masts) if (portalEnds.has(`${m.x},${m.z}`)) expect(m.kind).toBe('lattice')
  })

  it('spans 72 m on straight track and shorter on curves, so most of the Route runs at the longest span', () => {
    const mean = end / ohe.cuts
    expect(mean).toBeGreaterThan(64)
    expect(mean).toBeLessThan(kit.place.SPAN)
  })
  it("ends every steady arm on its contact wire, staggered off the track's centre", () => {
    const ends = [...ohe.cantilevers.map((c) => [c.ref, c.contact]), ...ohe.portals.flatMap((p) => p.drops.map((d, k) => [d, p.contacts[k]]))]
    const off = ends.map(([r, c]) => Math.hypot(c[0] - r[0], c[1] - r[1]))
    // Nearly every arm found its support, the wire a stagger off the centre.
    expect(off.filter((d) => Math.abs(d - kit.wire.STAGGER) < 0.05).length / ends.length).toBeGreaterThan(0.9)
    for (const d of off) expect(d).toBeLessThan(1.5)
  })
})
