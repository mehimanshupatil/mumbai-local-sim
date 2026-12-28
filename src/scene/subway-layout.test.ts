import { describe, expect, it } from 'vitest'
import type { Geometry } from 'geojson'
import type { ContextCollection, ContextProperties } from '../data/context'
import { prepareCity, RailGrid, roadWidth } from './city-geometry'
import type { Projection } from './projection'
import { cutHalfLength, findSubways, SUBWAY, subwayFloor } from './subway-layout'

/** Scene metres straight through: made-up layouts are drawn in metres. */
const projection = { toScene: ([x, z]: [number, number]) => [x, z], toGeo: (x: number, z: number) => [x, z] } as unknown as Projection
const ground = () => 10
const railY = () => 13.5
const collection = (features: { geometry: Geometry; properties: ContextProperties }[]): ContextCollection => ({
  type: 'FeatureCollection',
  features: features.map((f) => ({ type: 'Feature', ...f })),
})
const line = (...pts: [number, number][]): Geometry => ({ type: 'LineString', coordinates: pts })
/** Four tracks along z, 5 m apart. */
const rails: [number, number][][] = [-7.5, -2.5, 2.5, 7.5].map((x) => [
  [x, -500],
  [x, 500],
])
const grid = new RailGrid(rails, railY)

describe('a subway under the line', () => {
  // Mapped in two pieces meeting end to end, as OSM often does.
  const roads = collection([
    { geometry: line([-30, 0], [0, 0]), properties: { id: 'way/1', highway: 'secondary', tunnel: 'yes', layer: '-1', name: 'Made-up Subway' } },
    { geometry: line([0, 0], [30, 0]), properties: { id: 'way/2', highway: 'secondary', tunnel: 'yes', layer: '-1' } },
    { geometry: line([200, -30], [200, 30]), properties: { id: 'way/3', highway: 'secondary', tunnel: 'yes' } },
  ])
  const subways = findSubways(roads, grid, projection, roadWidth)

  it('is every road tunnel crossing the rails, its pieces joined, and no tunnel elsewhere', () => {
    expect(subways).toHaveLength(1)
    expect(subways[0].ids.sort()).toEqual(['way/1', 'way/2'])
    expect(subways[0].name).toBe('Made-up Subway')
  })

  it('is one cut where OSM maps it twice side by side, and two where two bores stand apart', () => {
    const twice = collection([
      { geometry: line([-30, 0], [30, 0]), properties: { id: 'way/1', highway: 'secondary', tunnel: 'yes' } },
      { geometry: line([-30, 4], [30, 4]), properties: { id: 'way/2', highway: 'secondary', tunnel: 'yes' } },
      { geometry: line([-30, 40], [30, 40]), properties: { id: 'way/3', highway: 'secondary', tunnel: 'yes' } },
    ])
    const found = findSubways(twice, grid, projection, roadWidth)
    expect(found.map((s) => s.ids.length).sort()).toEqual([1, 2])
    const both = found.find((s) => s.ids.length === 2)!
    expect(both.centre[1]).toBeCloseTo(2)
    expect(both.halfWidth).toBeCloseTo(subways[0].halfWidth + 2)
  })

  it('is also a road on the ground passing under rails mapped on a bridge, cut where it passes under them only', () => {
    // A long road under the four tracks (on a bridge), crossing a lone siding far off at x 300.
    const siding: [number, number][] = [
      [300, -500],
      [300, 500],
    ]
    const ground = collection([{ geometry: line([-400, 10], [400, 10]), properties: { id: 'way/9', highway: 'secondary', name: 'Made-up Road' } }])
    const found = findSubways(ground, new RailGrid([...rails, siding], railY), projection, roadWidth, grid)
    expect(found).toHaveLength(1)
    expect(found[0].centre[0]).toBeCloseTo(0)
    expect(found[0].centre[1]).toBeCloseTo(10)
    expect(found[0].covered).toBeCloseTo(7.5 + SUBWAY.PAST_M)
    // Without the bridge it is a road crossing at grade: no subway.
    expect(findSubways(ground, grid, projection, roadWidth, new RailGrid([], railY))).toHaveLength(0)
  })

  it('is covered from past the first rail to past the last, under a deck below the ballast', () => {
    const s = subways[0]
    expect(s.centre[0]).toBeCloseTo(0)
    expect(s.covered).toBeCloseTo(7.5 + SUBWAY.PAST_M)
    expect(s.deckTop).toBeCloseTo(railY() - SUBWAY.BALLAST_M)
  })

  it('takes the road down under the box with headroom, and back up to the ground at the ends of the cut', () => {
    const s = subways[0]
    const floor = subwayFloor(subways, 0, 0, ground())!
    expect(s.deckBottom - floor).toBeGreaterThan(4)
    expect(subwayFloor(subways, cutHalfLength(s) - 0.01, 0, ground())).toBeCloseTo(ground(), 2)
    expect(subwayFloor(subways, cutHalfLength(s) + 1, 0, ground())).toBeNull()
    expect(subwayFloor(subways, 0, s.halfWidth + SUBWAY.WALL_M + 1, ground())).toBeNull()
  })

  it('has the city draw its road, and lay the road joining it down the ramp on its floor', () => {
    const city = collection([
      ...roads.features.map((f) => ({ geometry: f.geometry, properties: f.properties })),
      { geometry: line([30, 0], [200, 0]), properties: { id: 'way/4', highway: 'secondary' } },
    ])
    const built = [...prepareCity({ buildings: collection([]), roads: city, green: collection([]), rails, subways }, projection, ground, railY).values()].flatMap((t) => t.roads)
    const under = built.filter((r) => r.points.some(([x]) => Math.abs(x) < 1))
    expect(under.length).toBeGreaterThan(0)
    for (const r of under) r.points.forEach(([x], i) => Math.abs(x) < 10 && expect(r.ys[i]).toBeLessThan(ground() - 2))
    const joining = built.filter((r) => r.points[0][0] >= 30)
    const ys = joining.flatMap((r) => r.ys)
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.3) // down in the cut where it starts, on the ground beyond
    expect(ys[0]).toBeCloseTo(Math.min(...ys))
  })
})
