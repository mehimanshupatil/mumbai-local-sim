import { describe, expect, it } from 'vitest'
import type { Geometry } from 'geojson'
import type { ContextCollection, ContextProperties } from '../data/context'
import { buildCityTile, buildingHeight, LEVEL_M, prepareCity, roadWidth, type CityTile } from './city-geometry'
import type { Projection } from './projection'

/** Scene metres straight through: made-up layouts are drawn in metres. */
const projection = { toScene: ([x, z]: [number, number]) => [x, z], toGeo: (x: number, z: number) => [x, z] } as unknown as Projection
const flat = () => 10
const railY = () => 13.5
const tags = (t: Record<string, string>): ContextProperties => ({ id: 'way/1', ...t })
const collection = (features: { geometry: Geometry; properties: ContextProperties }[]): ContextCollection => ({
  type: 'FeatureCollection',
  features: features.map((f) => ({ type: 'Feature', ...f })),
})
const square = (x: number, z: number, side: number): Geometry => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, z],
      [x + side, z],
      [x + side, z + side],
      [x, z + side],
      [x, z],
    ],
  ],
})
const line = (...pts: [number, number][]): Geometry => ({ type: 'LineString', coordinates: pts })
const none = collection([])
const tilesOf = (input: Partial<Parameters<typeof prepareCity>[0]>) =>
  [...prepareCity({ buildings: none, roads: none, green: none, rails: [], ...input }, projection, flat, railY).values()]
const all = <K extends keyof CityTile>(tiles: CityTile[], k: K): CityTile[K] => tiles.flatMap((t) => t[k] as CityTile[K][number][]) as CityTile[K]

describe('a building’s height', () => {
  it('is its mapped height; else its storeys; else a height for its kind', () => {
    expect(buildingHeight(tags({ building: 'yes', height: '42 m', 'building:levels': '3' })).height).toBe(42)
    expect(buildingHeight(tags({ building: 'yes', 'building:levels': '7' })).height).toBeCloseTo(7 * LEVEL_M + 1)
    expect(buildingHeight(tags({ building: 'apartments' })).height).toBeGreaterThan(buildingHeight(tags({ building: 'house' })).height)
    expect(buildingHeight(tags({ building: 'something-new' })).height).toBe(buildingHeight(tags({ building: 'yes' })).height)
  })

  it('starts up off the ground for a canopy, or where OSM says so, never above its own top', () => {
    const roof = buildingHeight(tags({ building: 'roof' }))
    expect(roof.minHeight).toBeGreaterThan(0)
    expect(roof.minHeight).toBeLessThan(roof.height)
    expect(buildingHeight(tags({ building: 'yes', height: '10', min_height: '12' })).minHeight).toBe(0)
  })
})

describe('a road’s width', () => {
  it('is its lanes where mapped, else its class’s, and a one-way half of a pair is narrower', () => {
    expect(roadWidth(tags({ highway: 'residential', lanes: '4' }))).toBeCloseTo(4 * 3.3 + 1)
    expect(roadWidth(tags({ highway: 'primary' }))).toBeGreaterThan(roadWidth(tags({ highway: 'residential' })))
    expect(roadWidth(tags({ highway: 'trunk', oneway: 'yes' }))).toBeLessThan(roadWidth(tags({ highway: 'trunk' })))
  })
})

describe('the city round the railway', () => {
  // Rails north–south along x = 0.
  const rails: [number, number][][] = [
    [
      [0, -500],
      [0, 500],
    ],
  ]

  it('leaves out what stands on the rails, and the station’s own canopies beside them', () => {
    const buildings = collection([
      { geometry: square(-5, -5, 10), properties: tags({ id: 'way/1', building: 'yes' }) },
      { geometry: square(8, 0, 10), properties: tags({ id: 'way/2', building: 'roof' }) },
      { geometry: square(8, 40, 10), properties: tags({ id: 'way/3', building: 'yes' }) },
      { geometry: square(200, 0, 10), properties: tags({ id: 'way/4', building: 'roof' }) },
    ])
    expect(all(tilesOf({ buildings, rails }), 'buildings')).toHaveLength(2)
  })

  it('lifts a bridge over the rails clear of the wires, and ramps the roads joining it up to its deck', () => {
    const roads = collection([
      { geometry: line([-300, 0], [-40, 0]), properties: tags({ id: 'way/1', highway: 'secondary' }) },
      { geometry: line([-40, 0], [40, 0]), properties: tags({ id: 'way/2', highway: 'secondary', bridge: 'yes', layer: '1' }) },
      { geometry: line([40, 0], [300, 0]), properties: tags({ id: 'way/3', highway: 'secondary' }) },
    ])
    const built = all(tilesOf({ roads, rails }), 'roads')
    const bridge = built.find((r) => r.bridge)!
    expect(Math.min(...bridge.ys)).toBeGreaterThan(railY() + 7)
    const approach = built.filter((r) => !r.bridge && r.points[0][0] < 0).sort((a, b) => a.points[0][0] - b.points[0][0])
    const ys = approach.flatMap((r) => r.ys)
    expect(ys[0]).toBeLessThan(flat() + 1) // on the ground far off
    expect(ys[ys.length - 1]).toBeCloseTo(bridge.ys[0], 1) // and up at the deck where it joins
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1] - 1e-9) // climbing all the way
  })

  it('carries a bridge over the rails on one span, its piers past the rails, and off the span on piers clear of them', () => {
    const roads = collection([{ geometry: line([-80, 0], [80, 0]), properties: tags({ id: 'way/2', highway: 'secondary', bridge: 'yes', layer: '1' }) }])
    const bridge = all(tilesOf({ roads, rails }), 'roads').filter((r) => r.bridge)
    const points = bridge.flatMap((r) => r.points.map(([x], i) => ({ x, span: r.span?.[i] ?? false })))
    const onSpan = points.filter((p) => p.span).map((p) => p.x)
    expect(Math.min(...onSpan)).toBeLessThan(-6 + 1e-9) // reaching a pier's distance past the rail at x 0
    expect(Math.max(...onSpan)).toBeGreaterThan(6 - 1e-9)
    expect(Math.max(...onSpan) - Math.min(...onSpan)).toBeLessThan(40) // and no further than a point or so beyond
    const g = buildCityTile({ buildings: [], roads: bridge, green: [] }, flat)
    // Nothing of the bridge reaches down within the wires' reach over the rail.
    const P = g.roads.positions
    for (let i = 0; i < P.length; i += 3) if (Math.abs(P[i]) < 4) expect(P[i + 1]).toBeGreaterThan(railY() + 5.5)
  })

  it('draws no tunnel, and a bridge over no rails low, unless it is a main road’s flyover', () => {
    const roads = collection([
      { geometry: line([100, 0], [100, 300]), properties: tags({ id: 'way/1', highway: 'primary', tunnel: 'yes' }) },
      { geometry: line([200, 0], [200, 40]), properties: tags({ id: 'way/2', highway: 'residential', bridge: 'yes' }) },
      { geometry: line([300, 0], [300, 40]), properties: tags({ id: 'way/3', highway: 'primary', bridge: 'yes', layer: '1' }) },
    ])
    const built = all(tilesOf({ roads }), 'roads')
    expect(built).toHaveLength(2)
    const deck = (x: number) => built.find((r) => r.points[0][0] === x)!.ys[0] - flat()
    expect(deck(200)).toBeLessThan(3)
    expect(deck(300)).toBeGreaterThan(6)
  })

  it('leaves out a green area as big as a national park, which the terrain greens already', () => {
    const green = collection([
      { geometry: square(100, 100, 200), properties: tags({ id: 'way/1', leisure: 'park' }) },
      { geometry: square(0, 0, 5000), properties: tags({ id: 'way/2', leisure: 'nature_reserve' }) },
    ])
    expect(all(tilesOf({ green }), 'green')).toHaveLength(1)
  })

  it('builds walls facing out of the building and a roof facing up, at its height', () => {
    // An L-shaped footprint wound one way, and a square wound the other.
    const L: Geometry = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [30, 0],
          [30, 10],
          [10, 10],
          [10, 30],
          [0, 30],
          [0, 0],
        ],
      ],
    }
    const back: Geometry = { type: 'Polygon', coordinates: [[[100, 0], [100, 20], [120, 20], [120, 0], [100, 0]]] }
    for (const geometry of [L, back]) {
      const [tile] = tilesOf({ buildings: collection([{ geometry, properties: tags({ building: 'yes', height: '20' }) }]) })
      const g = buildCityTile(tile, flat).buildings
      const P = g.positions
      const N = g.normals
      const ring = (geometry as { coordinates: number[][][] }).coordinates[0]
      const mid = [ring.slice(1).reduce((s, p) => s + p[0], 0) / (ring.length - 1), ring.slice(1).reduce((s, p) => s + p[1], 0) / (ring.length - 1)]
      for (let t = 0; t < g.indices.length; t += 3) {
        const [a, b, c] = [g.indices[t], g.indices[t + 1], g.indices[t + 2]].map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]])
        // The triangle's own facing, from its winding, agrees with its normal.
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
        const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        const i = g.indices[t]
        const n = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]]
        expect(face[0] * n[0] + face[1] * n[1] + face[2] * n[2]).toBeGreaterThan(0)
        if (n[1] === 1) expect(a[1]).toBe(flat() + 20)
      }
      // Every wall of the square faces away from its middle (the L's inner corner walls face into its notch, also out).
      if (geometry === back)
        for (let i = 0; i < P.length / 3; i++)
          if (N[i * 3 + 1] === 0) expect((P[i * 3] - mid[0]) * N[i * 3] + (P[i * 3 + 2] - mid[1]) * N[i * 3 + 2]).toBeGreaterThan(0)
    }
  })
})
