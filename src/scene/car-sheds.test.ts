import { clamp } from 'es-toolkit'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network, trackLayout } from '../app-data'
import { carShedSite, insideRing, shedFootprint, type CarShedKitInfo, type Footprint } from './car-sheds'
import type { Pt } from './platform-layout'
import { createProjection } from './projection'

const kit = JSON.parse(readFileSync(join(__dirname, '../../public/models/carshed/kit.json'), 'utf8')) as CarShedKitInfo

const box = (x0: number, z0: number, x1: number, z1: number): Pt[] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
]
const road = (x: number, z0 = -300, z1 = 300): Pt[] => [
  [x, z0],
  [x, z1],
]
const dist = (p: Pt, line: Pt[]) => {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]
    const [bx, bz] = line[i]
    const l2 = (bx - ax) ** 2 + (bz - az) ** 2
    const t = clamp(((p[0] - ax) * (bx - ax) + (p[1] - az) * (bz - az)) / l2, 0, 1)
    best = Math.min(best, Math.hypot(ax + (bx - ax) * t - p[0], az + (bz - az) * t - p[1]))
  }
  return best
}

describe('which building is the shed', () => {
  const shed: Footprint = { id: 'way/1', building: 'industrial', ring: box(-20, -200, 20, 200) }
  const hut: Footprint = { id: 'way/2', building: 'yes', ring: box(40, -10, 80, 40) }
  const depot: Footprint = { id: 'way/3', building: 'depot', ring: box(-60, -100, -30, 100) }

  it('is the one the yard tracks run through', () => {
    expect(shedFootprint([0, 0], [hut, shed], [road(-10), road(0), road(10)])?.id).toBe('way/1')
  })

  it('is a depot, whatever runs through it', () => {
    expect(shedFootprint([0, 0], [hut, shed, depot], [road(-10), road(0), road(10)])?.id).toBe('way/3')
  })

  it('is none where no building has two tracks through it', () => {
    expect(shedFootprint([0, 0], [hut, shed], [road(0)])).toBeNull()
  })
})

describe('a shed laid out (made-up)', () => {
  // A 400 by 30 m shed, three roads through it 6 m apart and one beside it, a running line well off.
  const ring = box(-15, -200, 15, 200)
  const roads = [road(-6), road(0), road(6), road(30)]
  const rails = [...roads, road(80, -2000, 2000)]
  const site = carShedSite('test', ring, roads, 3, false, rails, kit)
  const of = (name: string) => site.pieces.filter((p) => p.piece === name)

  it('roofs the whole footprint, bay by bay', () => {
    expect(site.frame.length).toBeCloseTo(400)
    expect(site.frame.width).toBeCloseTo(30)
    const rows = Math.round(400 / kit.bay.bay)
    expect(of('shed-floor')).toHaveLength(rows)
    expect(of('shed-roof').length % rows).toBe(0)
    expect(of('shed-truss').length).toBe((of('shed-roof').length / rows) * (rows + 1))
  })

  it('stands no column on a road', () => {
    expect(of('shed-column').length).toBeGreaterThan(0)
    for (const p of of('shed-column')) for (const r of rails) expect(dist([p.x, p.z], r)).toBeGreaterThanOrEqual(2.3)
  })

  it('puts a pit under every road through it, inside the building only', () => {
    const pits = of('shed-pit')
    for (const r of roads.slice(0, 3)) expect(pits.some((p) => dist([p.x, p.z], r) < 0.01)).toBe(true)
    expect(pits.every((p) => insideRing(ring, [p.x, p.z]))).toBe(true)
    expect(pits.some((p) => dist([p.x, p.z], roads[3]) < 0.01)).toBe(false)
  })

  it('stands its washing plant on a road beyond an end, its office clear of every rail', () => {
    const [wash] = of('wash-plant')
    expect(wash).toBeDefined()
    expect(Math.min(...roads.map((r) => dist([wash.x, wash.z], r)))).toBeLessThan(0.01)
    expect(insideRing(ring, [wash.x, wash.z])).toBe(false)
    const [office] = of('yard-office')
    expect(office).toBeDefined()
    for (const r of rails) expect(dist([office.x, office.z], r)).toBeGreaterThan(kit.office.d / 2 + kit.place.RAIL_CLEAR)
  })

  it('lays rails of its own only on roads of its own', () => {
    expect(of('shed-rails')).toHaveLength(0)
    expect(carShedSite('test', ring, roads, 3, true, rails, kit).pieces.some((p) => p.piece === 'shed-rails')).toBe(true)
  })
})

describe('the Western line’s car sheds (#128)', () => {
  const projection = createProjection(network)
  const sheds = trackLayout.sheds ?? {}

  it('stand at Mumbai Central (by Mahalaxmi), Kandivali and Virar, on their OSM buildings', () => {
    expect(Object.keys(sheds).sort()).toEqual(['kandivali', 'mumbaicentral', 'virar'])
    expect(sheds.kandivali.building).toBe('way/1170399168') // building=depot, "EMU Carshed"
  })

  it('run the yard’s first roads through the shed, where its Rakes park first', () => {
    for (const [id, s] of Object.entries(sheds)) {
      expect(s.inShed, id).toBeGreaterThanOrEqual(2)
      const ring = s.ring.map((p) => projection.toScene(p))
      for (const r of trackLayout.yards[id].slice(0, s.inShed)) {
        const pts = r.map((p) => projection.toScene(p))
        // Every road through the shed runs inside it somewhere along its middle.
        const mid: Pt = [(pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2]
        const along = pts.length > 2 ? pts : [pts[0], mid, pts[1]]
        expect(along.some((p) => insideRing(ring, p)) || insideRing(ring, mid), id).toBe(true)
      }
    }
  })

  it('lay roads of their own only where OSM runs fewer than two tracks through (Kandivali)', () => {
    expect(Object.entries(sheds).filter(([, s]) => s.own).map(([id]) => id)).toEqual(['kandivali'])
  })
})
