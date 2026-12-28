import { describe, expect, it } from 'vitest'
import type { CityBuilding, CityRoad, CityTile } from './city-geometry'
import { ROAD_KIT } from './road-kit'
import { TREE_KINDS, tileTrees } from './tree-layout'

type XZ = [number, number]
const C: [number, number, number] = [0.5, 0.5, 0.5]

/** A straight road along x at z, from x0 to x1, every 10 m. */
function road(z: number, x0: number, x1: number, rank: number, width: number, extra: Partial<CityRoad> = {}): CityRoad {
  const points: XZ[] = []
  for (let x = x0; x <= x1; x += 10) points.push([x, z])
  return { points, ys: points.map(() => 0), width, colour: C, bridge: false, rank, along0: 0, ...extra }
}
function box(x0: number, z0: number, x1: number, z1: number): CityBuilding {
  return { rings: [[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]], baseY: 0, topY: 12, raised: false, wall: C, roof: C }
}
const flat = () => 2
const noRails = () => 1e9

// A main road along z = 0, a block of flats north of it, a park to the south.
const main = road(0, 0, 400, 5, 14)
const flats = box(100, 14, 160, 40)
const park: XZ[] = [[50, -40], [250, -40], [250, -140], [50, -140]]
const tile: CityTile = { buildings: [flats], roads: [main], green: [{ rings: [park], colour: C, kind: 'park' }] }

describe('where the city’s trees stand (#197)', () => {
  const trees = tileTrees(tile, [tile], flat, 0, noRails)
  const kerbOut = main.width / 2 + ROAD_KIT.walkMain

  it('lines a main road on both sides, just past its footpath', () => {
    const street = trees.filter((t) => Math.abs(t.z) < 14)
    expect(street.some((t) => t.z > 0)).toBe(true)
    expect(street.some((t) => t.z < 0)).toBe(true)
    for (const t of street) expect(Math.abs(t.z)).toBeGreaterThan(kerbOut)
  })

  it('grows a park full of trees, inside its outline', () => {
    const inPark = trees.filter((t) => t.z < -30)
    // 200 × 100 m at a tree every 12 m or so, some lost to the road's clearance.
    expect(inPark.length).toBeGreaterThan(60)
    for (const t of inPark) {
      expect(t.x).toBeGreaterThanOrEqual(50)
      expect(t.x).toBeLessThanOrEqual(250)
      expect(t.z).toBeLessThanOrEqual(-40)
    }
    expect(new Set(inPark.map((t) => TREE_KINDS[t.kind])).size).toBeGreaterThan(3)
  })

  it('keeps every trunk clear of buildings, roads and footpaths', () => {
    for (const t of trees) {
      expect(t.x > 99 && t.x < 161 && t.z > 13 && t.z < 41).toBe(false)
      expect(Math.abs(t.z)).toBeGreaterThan(kerbOut)
    }
  })

  it('plants nothing near the rails, on the water, on a bridge or under a subway’s deck', () => {
    expect(tileTrees(tile, [tile], flat, 0, () => 3)).toHaveLength(0)
    expect(tileTrees(tile, [tile], () => -Infinity, 0, noRails)).toHaveLength(0)
    const bridged: CityTile = { buildings: [], green: [], roads: [road(0, 0, 400, 5, 14, { bridge: true })] }
    expect(tileTrees(bridged, [bridged], flat, 0, noRails)).toHaveLength(0)
  })

  it('leaves a junction’s mouth open', () => {
    const at = 200
    const crossed: CityTile = { ...tile, roads: [{ ...main, junctions: [{ at, reach: 12, rank: 5 }] }], green: [] }
    const near = tileTrees(crossed, [crossed], flat, 0, noRails).filter((t) => Math.abs(t.x - at) < 16)
    expect(near).toHaveLength(0)
  })

  it('stands the same trees every time, whichever tile asks', () => {
    expect(tileTrees(tile, [tile], flat, 0, noRails)).toEqual(trees)
  })
})
