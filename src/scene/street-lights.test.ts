import { describe, expect, it } from 'vitest'
import type { CityRoad } from './city-geometry'
import { junctionMasts, RAIL_CLEAR_M, roadLights, type StreetLightPlace } from './street-lights'
import kit from '../../public/models/streetlights/kit.json'

const place = kit.place as StreetLightPlace
const flat = () => 2
const noRail = () => Infinity

function road(points: [number, number][], width: number, rank: number, bridge = false): CityRoad {
  const pts: [number, number][] = []
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 10))
    for (let k = i === 1 ? 0 : 1; k <= n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  return { points: pts, ys: pts.map(() => (bridge ? 9 : 2.3)), width, colour: [0, 0, 0], bridge, rank }
}

describe('street lights along a road', () => {
  it('lights a lane on one side, a pole every LANE_STEP or so, its arm over the road', () => {
    const lights = roadLights(road([[0, 0], [500, 0]], 5, 1), place, flat, noRail)
    expect(lights.length).toBeGreaterThanOrEqual(Math.floor(500 / place.LANE_STEP))
    expect(lights.length).toBeLessThanOrEqual(Math.ceil(500 / place.LANE_STEP))
    for (const l of lights) {
      expect(l.kind).toBe('single')
      // Left of a road running +x is -z; the arm reaches back toward +z.
      expect(l.z).toBeCloseTo(-(5 / 2 + place.KERB))
      expect(Math.sin(l.heading)).toBeCloseTo(-1)
      expect(l.y).toBe(2)
    }
  })

  it('lights a main road on both sides, staggered, and a wide one down its middle', () => {
    const main = roadLights(road([[0, 0], [600, 0]], 13, 5), place, flat, noRail)
    expect(main.some((l) => l.z < 0) && main.some((l) => l.z > 0)).toBe(true)
    const wide = roadLights(road([[0, 0], [600, 0]], 22, 7), place, flat, noRail)
    expect(wide.every((l) => l.kind === 'double' && Math.abs(l.z) < 1e-9)).toBe(true)
    expect(wide.length).toBeGreaterThan(600 / place.MAIN_STEP - 2)
  })

  it('leaves footways and the narrowest lanes dark', () => {
    expect(roadLights(road([[0, 0], [300, 0]], 5, 0), place, flat, noRail)).toHaveLength(0)
    expect(roadLights(road([[0, 0], [300, 0]], 3.5, 1), place, flat, noRail)).toHaveLength(0)
  })

  it('stands a bridge\'s poles on its deck, and none near a rail', () => {
    const deck = roadLights(road([[0, 0], [300, 0]], 8, 3, true), place, flat, noRail)
    expect(deck.every((l) => l.y === 9)).toBe(true)
    // Rails along x = 150: no pole within RAIL_CLEAR_M of it.
    const railDistance = ([x]: [number, number]) => Math.abs(x - 150)
    const lights = roadLights(road([[0, 0], [300, 0]], 8, 3), place, flat, railDistance)
    expect(lights.every((l) => Math.abs(l.x - 150) >= RAIL_CLEAR_M)).toBe(true)
    // A deck clear over the wires keeps its lamps across the rails; a low one does not.
    // (Tracks from x = 100 to 200, as a yard's.)
    const yard = ([x]: [number, number]) => Math.max(0, Math.abs(x - 150) - 50)
    const over = roadLights(road([[0, 0], [300, 0]], 8, 3, true), place, flat, yard)
    expect(over.some((l) => yard([l.x, l.z]) < RAIL_CLEAR_M)).toBe(true)
    const low = roadLights(road([[0, 0], [300, 0]], 8, 3, true), place, () => 6, yard)
    expect(low.every((l) => yard([l.x, l.z]) >= RAIL_CLEAR_M)).toBe(true)
  })
})

describe('high masts', () => {
  it('stands one beside a junction of main roads, in the gap between them, and none at a lane\'s', () => {
    // A T: a main road through, split at the junction, and a lane off it.
    const roads = [road([[-200, 0], [0, 0]], 13, 5), road([[0, 0], [200, 0]], 13, 5), road([[0, 0], [0, 200]], 6, 3)]
    const masts = junctionMasts(roads, place, flat, noRail)
    expect(masts).toHaveLength(1)
    expect(masts[0].kind).toBe('mast')
    expect(Math.hypot(masts[0].x, masts[0].z)).toBeCloseTo(place.MAST_OUT)
    // The gap is the side with no road: -z.
    expect(masts[0].z).toBeLessThan(0)
    const lanes = [road([[-200, 0], [0, 0]], 6, 1), road([[0, 0], [200, 0]], 6, 1), road([[0, 0], [0, 200]], 6, 1)]
    expect(junctionMasts(lanes, place, flat, noRail)).toHaveLength(0)
    // A road cut in two at a tile's edge is no junction.
    expect(junctionMasts(roads.slice(0, 2), place, flat, noRail)).toHaveLength(0)
  })
})
