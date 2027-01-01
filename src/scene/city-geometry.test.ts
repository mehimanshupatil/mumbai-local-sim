import { describe, expect, it } from 'vitest'
import type { Geometry } from 'geojson'
import type { ContextCollection, ContextProperties } from '../data/context'
import { ROAD_CODE, ROAD_KIT } from './road-kit'
import { buildCityTile, buildingHeight, RailGrid, FACADE_BAY_M, FACADE_FAMILIES, facadeFamily, LEVEL_M, pairCarriageways, prepareCity, roadWidth, type CityRoad, type CityTile } from './city-geometry'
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
const ROAD_RANK_PRIMARY = 5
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

describe('a building’s façade (#116)', () => {
  const family = (t: Record<string, string>, height: number) => FACADE_FAMILIES[facadeFamily(tags(t), height)] ?? null
  it('is a glass tower when tall, a housing society from five storeys, a shed for an industrial kind, none for a temple', () => {
    expect(family({ building: 'apartments' }, 60)).toBe('tower')
    expect(family({ building: 'office' }, 30)).toBe('tower')
    expect(family({ building: 'apartments' }, 21)).toBe('society')
    expect(family({ building: 'warehouse' }, 9)).toBe('industrial')
    expect(family({ building: 'temple' }, 9)).toBeNull()
    expect(family({ building: 'roof' }, 4)).toBeNull()
    expect(['chawl', 'lowrise']).toContain(family({ building: 'yes' }, 9))
  })

  it('has shops along the wall facing a road, whole bays to each wall and storeys from the street, and none on the roof', () => {
    // A 3-storey block 20 m by 10 m beside a road along z = -4, its other walls far from any road.
    const buildings = collection([
      { geometry: { type: 'Polygon', coordinates: [[[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]] }, properties: tags({ building: 'apartments', 'building:levels': '5' }) },
    ])
    const roads = collection([{ geometry: line([-50, -4], [70, -4]), properties: tags({ id: 'way/9', highway: 'secondary' }) }])
    const [tile] = tilesOf({ buildings, roads })
    const [b] = tile.buildings
    expect(b.facade?.family).toBe(FACADE_FAMILIES.indexOf('society'))
    // The ring's first edge runs along z = 0, facing the road; the far one, z = 10, does not.
    expect(b.facade?.shop?.[0]).toBe(true)
    expect(b.facade?.shop?.[2]).toBe(false)
    const g = buildCityTile(tile, flat).buildings
    const F = g.facade!
    expect(F.length / 4).toBe(g.positions.length / 3)
    // Each wall vertex knows where its own wall starts and ends, a whole number of bays apart.
    const FW = g.facadeWall!
    expect(FW.length / 2).toBe(g.positions.length / 3)
    const walls: number[] = []
    const roofs: number[] = []
    for (let i = 0; i < F.length / 4; i++) (g.normals[i * 3 + 1] > 0.5 ? roofs : walls).push(i)
    expect(roofs.every((i) => F[i * 4 + 2] === -1)).toBe(true)
    // Walls: bays a whole number at each corner, ending at the perimeter's bays; the street at storey 0, the top at five and a bit.
    for (const i of walls) {
      expect(FW[i * 2]).toBeLessThanOrEqual(F[i * 4])
      expect(FW[i * 2 + 1]).toBeGreaterThanOrEqual(F[i * 4])
      expect(FW[i * 2 + 1] - FW[i * 2]).toBe(FW[i * 2 + 1] - FW[i * 2] === Math.round(20 / FACADE_BAY_M) ? Math.round(20 / FACADE_BAY_M) : Math.round(10 / FACADE_BAY_M))
    }
    const us = walls.map((i) => F[i * 4])
    expect(us.every((u) => Number.isInteger(u))).toBe(true)
    expect(Math.max(...us)).toBe(2 * Math.round(20 / FACADE_BAY_M) + 2 * Math.round(10 / FACADE_BAY_M))
    const vs = walls.map((i) => F[i * 4 + 1])
    expect(Math.min(...vs)).toBeCloseTo(-1 / LEVEL_M)
    expect(Math.max(...vs)).toBeGreaterThan(5)
    expect(Math.floor(F[walls[0] * 4 + 3])).toBe(5)
    // The shop wall's family is marked +8, the others not.
    const fams = new Set(walls.map((i) => F[i * 4 + 2]))
    expect(fams).toEqual(new Set([2, 10]))
  })
})

describe('a road’s kit (#116)', () => {
  // A primary road along z = 0 crossing a secondary along x = 0, meeting at a shared node; a lane off to one side.
  const roads = collection([
    { geometry: line([-200, 0], [0, 0], [200, 0]), properties: tags({ id: 'way/1', highway: 'primary' }) },
    { geometry: line([0, -200], [0, 0], [0, 200]), properties: tags({ id: 'way/2', highway: 'secondary' }) },
    { geometry: line([100, 100], [100, 180]), properties: tags({ id: 'way/3', highway: 'residential' }) },
  ])
  // Each road is filed in the tile of its first point: build them all.
  const tiles = tilesOf({ roads })
  const built = tiles.map((t) => buildCityTile(t, flat))
  type Strip = (typeof built)[number]['roads']
  const verts = (s: Strip) => Array.from({ length: s.positions.length / 3 }, (_, i) => ({ x: s.positions[i * 3], y: s.positions[i * 3 + 1], z: s.positions[i * 3 + 2], code: s.road![i * 4 + 3] }))
  const kerbs = built.flatMap((g) => verts(g.kerbs))
  const road = built.flatMap((g) => verts(g.roads))
  const primary = all(tiles, 'roads').find((r) => r.rank === ROAD_RANK_PRIMARY)!
  const halfP = roadWidth(tags({ highway: 'primary' })) / 2
  const halfS = roadWidth(tags({ highway: 'secondary' })) / 2

  it('knows where other roads meet it, and how far along their edges reach', () => {
    expect(primary.junctions?.map((j) => j.at)).toEqual([200])
    expect(primary.junctions![0].reach).toBeGreaterThan(halfS)
  })

  it('has raised footpaths along both sides of a main road, and a painted median down a wide one', () => {
    for (const g of built) for (const s of [g.roads, g.kerbs]) expect(s.road!.length / 4).toBe(s.positions.length / 3)
    const walks = kerbs.filter((v) => v.code === ROAD_CODE.paving && Math.abs(v.x) > 50 && Math.abs(v.x) < 150)
    expect(walks.some((v) => v.z > halfP && v.z < halfP + 3)).toBe(true)
    expect(walks.some((v) => v.z < -halfP && v.z > -halfP - 3)).toBe(true)
    const top = Math.max(...walks.map((v) => v.y))
    const carriage = Math.max(...road.filter((v) => Math.abs(v.x) > 50 && Math.abs(v.z) <= halfP + 1e-6).map((v) => v.y))
    expect(top - carriage).toBeCloseTo(ROAD_KIT.kerb)
    expect(kerbs.some((v) => v.code === ROAD_CODE.painted && Math.abs(v.z) <= ROAD_KIT.median / 2 + 1e-6 && Math.abs(v.x) > 50)).toBe(true)
  })

  it('stops its footpaths and median short of a junction, and paints zebras just outside it on both roads', () => {
    expect(kerbs.some((v) => Math.abs(v.x) < halfS && Math.abs(v.z) < halfP)).toBe(false)
    const zebra = (v: { code: number }) => v.code >= 32
    expect(road.some((v) => zebra(v) && v.x < -halfS && v.x > -halfS - 15 && Math.abs(v.z) <= halfP + 1e-6)).toBe(true)
    expect(road.some((v) => zebra(v) && v.z > halfP && v.z < halfP + 15 && Math.abs(v.x) <= halfS + 1e-6)).toBe(true)
    // In the junction itself the carriageway is plain.
    expect(road.some((v) => v.code === ROAD_CODE.plain && Math.abs(v.x) < 1)).toBe(true)
  })

  it('leaves a lane bare: no footpaths, no markings', () => {
    expect(kerbs.some((v) => v.x > 95 && v.x < 105 && v.z > 110 && v.z < 170)).toBe(false)
    expect(road.filter((v) => v.x > 95 && v.x < 105 && v.z > 110 && v.z < 170).every((v) => v.code === ROAD_CODE.plain)).toBe(true)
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

  it("joins a dual carriageway's two halves with one median, halfway each, and leaves a lone one-way road its own", () => {
    // Two halves 6 m apart edge to edge (Mumbai drives on the left: each half's median side on its right).
    const half = (z: number, dir: 1 | -1, width = 7): CityRoad => ({
      points: Array.from({ length: 21 }, (_, i) => [dir * (i * 10 - 100), z] as [number, number]),
      ys: Array(21).fill(0),
      width,
      colour: [0.5, 0.5, 0.5],
      bridge: false,
      rank: 4,
      oneway: true,
    })
    // Going +x, right is +z; going -x, right is -z.
    const east = half(0, 1)
    const west = half(13, -1)
    const lone = half(400, 1)
    const lane = { ...half(-13, -1), rank: 2 }
    pairCarriageways([east, west, lone, lane])
    expect(east.medianGap).toBeCloseTo(3, 1)
    expect(west.medianGap).toBeCloseTo(3, 1)
    expect(lone.medianGap).toBeUndefined()
    expect(lane.medianGap).toBeUndefined()
    // Two halves running the same way are not a pair.
    const a = half(0, 1)
    const b = half(13, 1)
    pairCarriageways([a, b])
    expect(a.medianGap).toBeUndefined()
  })
})

describe('the rails near a point', () => {
  it('says a rail passes within r exactly where the distance to the nearest is under r', () => {
    // A curve, a crossing pair and a long straight run spanning many cells.
    const curve: [number, number][] = Array.from({ length: 40 }, (_, i) => [300 * Math.cos(i / 20), 300 * Math.sin(i / 20)])
    const grid = new RailGrid([curve, [[-50, -50], [50, 50]], [[-50, 50], [50, -50]], [[-400, 120], [400, 130]]], () => 0)
    let near = 0
    for (let i = 0; i < 20_000; i++) {
      const p: [number, number] = [((i * 7919) % 900) - 450, ((i * 104729) % 700) - 350 + (i % 13) / 13]
      for (const r of [1, 8, 30]) {
        expect(grid.within(p, r)).toBe(grid.distance(p) < r)
        if (r === 8 && grid.within(p, r)) near++
      }
    }
    // Both answers came up.
    expect(near).toBeGreaterThan(100)
  })
})
