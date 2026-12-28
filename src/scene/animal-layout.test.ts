import { describe, expect, it } from 'vitest'
import { ANIMAL_KINDS, animalPose, PAUSE_S, tileAnimals, type Animal } from './animal-layout'
import type { CityBuilding, CityRoad, CityTile } from './city-geometry'
import { ROAD_KIT } from './road-kit'

type XZ = [number, number]
const C: [number, number, number] = [0.5, 0.5, 0.5]

/** A straight road along x at z, from x0 to x1, every 10 m. */
function road(z: number, x0: number, x1: number, rank: number, width: number, extra: Partial<CityRoad> = {}): CityRoad {
  const points: XZ[] = []
  for (let x = x0; x <= x1; x += 100) points.push([x, z])
  return { points, ys: points.map(() => 0), width, colour: C, bridge: false, rank, along0: 0, ...extra }
}
function box(x0: number, z0: number, x1: number, z1: number): CityBuilding {
  return { rings: [[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]], baseY: 0, topY: 12, raised: false, wall: C, roof: C }
}
const flat = () => 2
const noRails = () => 1e9

// Forty lanes and forty local roads, each 3 km long, 60 m apart: enough spots to count.
const lanes = Array.from({ length: 40 }, (_, i) => road(i * 60, 0, 3000, 1, 5))
const locals = Array.from({ length: 40 }, (_, i) => road(5000 + i * 60, 0, 3000, 3, 8))
const mains = Array.from({ length: 10 }, (_, i) => road(9000 + i * 60, 0, 3000, 6, 16))
const tile: CityTile = { buildings: [], roads: [...lanes, ...locals, ...mains], green: [] }

describe('the street animals (#197)', () => {
  const animals = tileAnimals(tile, [tile], flat, 0, noRails)
  const of = (k: string) => animals.filter((a) => ANIMAL_KINDS[a.kind] === k)

  it('are mostly dogs, with cows and cats, lying, standing and walking', () => {
    expect(animals.length).toBeGreaterThan(400)
    expect(of('dog').length).toBeGreaterThan(of('cow').length + of('cat').length)
    expect(of('cow').length).toBeGreaterThan(20)
    expect(of('cat').length).toBeGreaterThan(20)
    for (const k of ANIMAL_KINDS) expect(new Set(of(k).map((a) => a.pose))).toEqual(new Set(['lie', 'stand', 'walk']))
    // Busier on the lanes than the main roads.
    const onMains = animals.filter((a) => a.z > 8900).length
    const onLanes = animals.filter((a) => a.z < 2400).length
    expect(onLanes).toBeGreaterThan(onMains * 3)
  })

  it('keep to the road’s edge: cows in it, dogs and cats on the footpath or a lane’s side', () => {
    for (const a of animals) {
      const r = tile.roads.reduce((best, r) => (Math.abs(r.points[0][1] - a.z) < Math.abs(best.points[0][1] - a.z) ? r : best))
      const off = Math.abs(a.z - r.points[0][1])
      if (ANIMAL_KINDS[a.kind] === 'cow') {
        expect(r.rank).toBeLessThanOrEqual(3)
        expect(off).toBeLessThan(r.width / 2)
        expect(off).toBeGreaterThan(r.width / 2 - 1.5)
      } else if (a.pose !== 'lie' || off > 1) {
        const walk = r.rank >= ROAD_KIT.paintRank ? ROAD_KIT.walkMain : r.rank >= ROAD_KIT.walkRank ? ROAD_KIT.walk : 0
        expect(off).toBeGreaterThanOrEqual(r.width / 2)
        expect(off).toBeLessThanOrEqual(r.width / 2 + Math.max(walk, 0.5))
      }
    }
  })

  it('stay out of buildings, off the water, away from the rails, off bridges', () => {
    const built: CityTile = { ...tile, buildings: lanes.map((r) => box(0, r.points[0][1] - 10, 3000, r.points[0][1] + 10)) }
    expect(tileAnimals(built, [built], flat, 0, noRails).filter((a) => a.z < 2400)).toHaveLength(0)
    expect(tileAnimals(tile, [tile], () => -Infinity, 0, noRails)).toHaveLength(0)
    expect(tileAnimals(tile, [tile], flat, 0, () => 3)).toHaveLength(0)
    const bridged: CityTile = { buildings: [], green: [], roads: lanes.map((r) => ({ ...r, bridge: true })) }
    expect(tileAnimals(bridged, [bridged], flat, 0, noRails)).toHaveLength(0)
  })

  it('walk their stretch and back, stopping to turn at each end, without jumping', () => {
    const walkers = animals.filter((a) => a.pose === 'walk')
    expect(walkers.length).toBeGreaterThan(50)
    for (const a of walkers.slice(0, 12)) {
      let last = animalPose(a, 0)
      let still = 0
      let moving = 0
      let jump = 0
      let lo = Infinity
      let hi = -Infinity
      const seen = new Set<number>()
      for (let t = 0.05; t < 200; t += 0.05) {
        const p = animalPose(a, t)
        jump = Math.max(jump, Math.hypot(p.x - last.x, p.z - last.z))
        // Within its stretch.
        const d = (p.x - a.x) * a.dir[0] + (p.z - a.z) * a.dir[1]
        lo = Math.min(lo, d)
        hi = Math.max(hi, d)
        if (p.stride) moving++
        else still++
        seen.add(Math.round(d / a.span))
        last = p
      }
      expect(jump).toBeLessThan(a.speed * 0.05 + 1e-6)
      expect(lo).toBeGreaterThan(-1e-6)
      expect(hi).toBeLessThan(a.span + 1e-6)
      // Reaches both ends, and spends some of its time stopped at them.
      expect(seen).toEqual(new Set([0, 1]))
      expect(still * 0.05).toBeGreaterThan(PAUSE_S[0])
      expect(moving).toBeGreaterThan(still / 4)
    }
  })

  it('lie and stand still', () => {
    const still = animals.filter((a) => a.pose !== 'walk') as Animal[]
    for (const a of still.slice(0, 50)) {
      const p = animalPose(a, 123.4)
      expect([p.x, p.z, p.heading, p.stride]).toEqual([a.x, a.z, a.heading, 0])
    }
  })
})
