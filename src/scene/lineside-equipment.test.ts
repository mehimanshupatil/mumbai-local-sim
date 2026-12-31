import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network, trackLayout } from '../app-data'
import { decodeContext } from '../data/context'
import { areaRings, roadWidth } from './city-geometry'
import { linesideEquipment, type EquipmentPlace } from './lineside-equipment'
import { AreaIndex, StripIndex, type Pt } from './lineside-place'
import { RailIndex } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, crossings, osmRails, platformOutlines } from './railway-context'
import { buildTrainTrack, poseAt, projectOnTrack } from './track-geometry'
import { BOUNDARY_SURVEY, surveyedBoundary } from '../data/boundary-survey'

const ctx = (name: string) => decodeContext(readFileSync(join(__dirname, `../../public/context/${name}.pbf`)))
const projection = createProjection(network)
const track = buildTrainTrack(network, projection, 0)
const railway = ctx('railway')
const rails = osmRails(railway, projection)
const locate = corridorLocator(track)
const platforms = platformOutlines(railway, projection, locate, network).map((p) => p.ring)
const roads = ctx('roads')
  .features.filter((f) => f.geometry.type === 'LineString' && f.properties.bridge !== 'yes' && f.properties.tunnel !== 'yes' && !(Number(f.properties.layer) < 0))
  .map((f) => ({
    points: (f.geometry as { coordinates: number[][] }).coordinates.map((q) => projection.toScene([q[0], q[1]]) as Pt),
    pad: roadWidth(f.properties) / 2 + 1.5,
  }))
const buildings = ctx('buildings').features.flatMap((f) => areaRings(f.geometry, projection).map((r) => r[0] as Pt[]))
const kit = JSON.parse(readFileSync(join(__dirname, '../../public/models/lineside/kit.json'), 'utf8'))
const index = JSON.parse(readFileSync(join(__dirname, '../../public/context/rails/index.json'), 'utf8'))
const P = kit.place as EquipmentPlace
const eq = linesideEquipment(network, trackLayout, track, {
  place: P,
  rails,
  platforms,
  roads,
  buildings,
  turnouts: index.turnouts,
  crossings: crossings(railway, ctx('water'), projection, locate),
  fenceFrom: 'virar',
  railingBay: kit.pieces.railing.length,
  clutterLength: { 'sleeper-stack': kit.pieces['sleeper-stack'].length, 'spare-rails': kit.pieces['spare-rails'].length, rubble: kit.pieces.rubble.length },
})
const end = Math.max(...network.stations.map((s) => s.chainageM))
const railIndex = new RailIndex(rails)
const road = new StripIndex(roads)
const built = new AreaIndex(buildings)
function len(run: Pt[]) {
  return run.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - run[i][0], p[1] - run[i][1]), 0)
}

// Each checks tens of thousands of pieces against the whole Route's rails, roads and buildings.
describe('lineside equipment', { timeout: 60_000 }, () => {
  it('runs cable troughs along most of both cesses, every bit clear of the rails', () => {
    expect(eq.troughs.reduce((s, r) => s + len(r), 0) / (2 * end)).toBeGreaterThan(0.6)
    for (const run of eq.troughs) for (const p of run) expect(railIndex.nearest(p)).toBeGreaterThanOrEqual(P.TROUGH_CLEAR)
  })

  it('stands a location box beside most turnouts, clear of the rails', () => {
    const near = index.turnouts.filter((t: { x: number; z: number }) => eq.boxes.some((b) => Math.hypot(b.x - t.x, b.z - t.z) < 20))
    expect(near.length / index.turnouts.length).toBeGreaterThan(0.6)
    for (const b of eq.boxes) expect(railIndex.nearest([b.x, b.z])).toBeGreaterThanOrEqual(P.BOX_CLEAR)
  })

  it('fences some boxes in, only where the fence keeps the box\'s clearance from every rail', () => {
    const fenced = eq.boxes.filter((b) => b.fenced)
    expect(fenced.length / eq.boxes.length).toBeGreaterThan(0.15)
    expect(fenced.length).toBeLessThan(eq.boxes.length)
    for (const b of fenced) expect(railIndex.nearest([b.x, b.z]) - kit.pieces['box-fence'].reach + kit.pieces['location-box'].width / 2).toBeGreaterThanOrEqual(P.BOX_CLEAR - 0.01)
  })

  it('leaves spare sleepers, rails and rubble along the cess, each end clear of the rails and off platforms, roads and buildings', () => {
    const plat = new AreaIndex(platforms)
    const kinds = new Set(eq.clutter.map((c) => c.kind))
    expect(kinds.size).toBe(3)
    // Along both cesses: a few hundred over the Route, at most one to a CLUTTER_STEP each side.
    expect(eq.clutter.length).toBeGreaterThan(300)
    expect(eq.clutter.length).toBeLessThan((2 * end) / P.CLUTTER_STEP)
    for (const c of eq.clutter) {
      const t: Pt = [-c.away[1], c.away[0]]
      for (const f of [-0.5, 0, 0.5]) {
        const p: Pt = [c.x + t[0] * c.length * f, c.z + t[1] * c.length * f]
        expect(railIndex.nearest(p), c.kind).toBeGreaterThanOrEqual(P.CLUTTER_CLEAR)
        expect(plat.contains(p) || road.covers(p) || built.contains(p), c.kind).toBe(false)
      }
    }
  })

  it('has a relay hut at nearly every station, near it and off its platforms', () => {
    expect(eq.huts.length / network.stations.length).toBeGreaterThan(0.85)
    const plat = new AreaIndex(platforms)
    for (const h of eq.huts) {
      const s = network.stations.find((s) => s.id === h.stationId)!
      const at = poseAt(track, s.chainageM)
      expect(Math.hypot(h.x - at.x, h.z - at.z), h.stationId).toBeLessThan(P.HUT_FROM_STATION + 60)
      expect(railIndex.nearest([h.x, h.z]), h.stationId).toBeGreaterThanOrEqual(P.HUT_CLEAR)
      expect(plat.contains([h.x, h.z])).toBe(false)
    }
  })

  it('walls the city stretch and fences the rest, clear of rails, roads and buildings', () => {
    const walls = eq.bays.filter((b) => b.style !== 'fence')
    const fence = eq.bays.filter((b) => b.style === 'fence')
    const virar = network.stations.find((s) => s.id === 'virar')!.chainageM
    const total = (bs: typeof eq.bays) => bs.reduce((s, b) => s + Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1]), 0)
    // A real share of both sides of the city stretch is walled; the rest is gaps.
    expect(total(walls) / (2 * virar)).toBeGreaterThan(0.3)
    expect(total(fence)).toBeGreaterThan(0)
    for (const b of eq.bays) {
      expect(Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1])).toBeLessThan(P.WALL_STEP * 1.25)
      for (const p of [b.a, b.b]) {
        expect(railIndex.nearest(p)).toBeGreaterThanOrEqual(P.WALL_CLEAR)
        expect(road.covers(p)).toBe(false)
        expect(built.contains(p)).toBe(false)
      }
    }
  })

  it('stands what the cab ride saw where it saw it, from Churchgate to Virar', () => {
    // Each bay projected onto the track once: the checks below go over every bay several times.
    const placed = new Map(
      eq.bays.map((b) => {
        const p = projectOnTrack(track, (b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2)
        return [b, { c: p.alongM / track.scale, side: p.lateralM > 0 ? 'east' : 'west' }]
      }),
    )
    const at = (b: (typeof eq.bays)[number]) => placed.get(b)!
    const palisade = eq.bays.filter((b) => b.style === 'palisade').map(at)
    for (const p of palisade) expect(surveyedBoundary(p.c, p.side as 'east' | 'west') === 'palisade' || BOUNDARY_SURVEY.some((s) => s.style === 'palisade' && p.c >= s.alongM[0] - 10 && p.c <= s.alongM[1] + 10), `${p.c.toFixed(0)} m ${p.side}`).toBe(true)
    // Most of the way from Churchgate to Marine Lines is fenced so on the east.
    const first = palisade.filter((p) => p.c < 1100)
    expect(first.length * P.WALL_STEP).toBeGreaterThan(500)
    // Every surveyed stretch stands its style along most of its length,
    // gapped only where stations, roads and buildings gap any wall; an open
    // one stands nothing at all.
    for (const s of BOUNDARY_SURVEY) {
      if (s.style === 'open') {
        const inside = eq.bays.map(at).filter((p) => p.side === s.side && p.c >= s.alongM[0] && p.c <= s.alongM[1])
        expect(inside.length, `${s.side} ${s.alongM.join('–')} m open`).toBe(0)
        continue
      }
      const along = eq.bays.filter((b) => b.style === s.style).map(at).filter((p) => p.side === s.side && p.c >= s.alongM[0] && p.c <= s.alongM[1]).length * P.WALL_STEP
      expect(along, `${s.side} ${s.alongM.join('–')} m`).toBeGreaterThan(0.4 * (s.alongM[1] - s.alongM[0]))
    }
    // Every bay of a surveyed stretch is the surveyed style.
    for (const b of eq.bays) {
      const p = at(b)
      const s = BOUNDARY_SURVEY.find((s) => s.side === p.side && p.c >= s.alongM[0] + 10 && p.c <= s.alongM[1] - 10)
      if (s) expect(b.style, `${p.c.toFixed(0)} m ${p.side}`).toBe(s.style)
    }
    // Where the ride saw only one side, the other side stands the same style.
    const mirrored = BOUNDARY_SURVEY.filter((s) => !BOUNDARY_SURVEY.some((o) => o.side !== s.side && o.alongM[0] < s.alongM[1] && o.alongM[1] > s.alongM[0]))
    let across = 0
    for (const b of eq.bays) {
      const p = at(b)
      const s = mirrored.find((s) => s.side !== p.side && p.c >= s.alongM[0] + 10 && p.c <= s.alongM[1] - 10)
      if (!s) continue
      expect(b.style, `${p.c.toFixed(0)} m ${p.side}`).toBe(s.style)
      across++
    }
    expect(across).toBeGreaterThan(100)
  })

  it('runs railings between the tracks at most stations, every bay clear of every rail', () => {
    const bay = kit.pieces.railing.length
    const plat = new AreaIndex(platforms)
    const withRailing = network.stations.filter((s) => {
      const at = poseAt(track, s.chainageM)
      return eq.railings.some((r) => Math.hypot(r.a[0] - at.x, r.a[1] - at.z) < P.RAILING_REACH)
    })
    expect(withRailing.length / network.stations.length).toBeGreaterThan(0.7)
    for (const r of eq.railings) {
      expect(Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1])).toBeLessThan(bay * 1.25)
      const mid: Pt = [(r.a[0] + r.b[0]) / 2, (r.a[1] + r.b[1]) / 2]
      for (const p of [r.a, mid, r.b]) {
        expect(railIndex.nearest(p)).toBeGreaterThanOrEqual(P.RAILING_CLEAR)
        expect(plat.contains(p)).toBe(false)
        expect(road.covers(p)).toBe(false)
      }
    }
  })
  it('grows tufts of grass along the whole line, past the ballast, off platforms, roads and buildings', () => {
    // A clump every few metres of the 60 km, both sides, the patches left bare aside.
    expect(eq.tufts.length).toBeGreaterThan((2 * end) / 3)
    const kinds = [0, 1, 2].map((k) => eq.tufts.filter((t) => t.kind === k).length)
    expect(kinds[0]).toBeGreaterThan(kinds[1] + kinds[2])
    const plats = new AreaIndex(platforms)
    // Every thousandth: a whole-Route sweep is too slow for each.
    for (const t of eq.tufts.filter((_, i) => i % 1000 === 0)) {
      const p: Pt = [t.x, t.z]
      expect(railIndex.nearest(p)).toBeGreaterThanOrEqual(P.TUFT_CLEAR)
      expect(plats.contains(p)).toBe(false)
      expect(road.covers(p)).toBe(false)
      expect(built.contains(p)).toBe(false)
    }
  })
})
