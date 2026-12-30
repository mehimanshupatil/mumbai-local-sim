import { describe, expect, it } from 'vitest'
import type { CityRoad, CityTile } from './city-geometry'
import { busesOn, CRUISE_MS, flowOn, poseAt, SMALL_KINDS, trafficPaths, tripDistance, type Pose } from './traffic'

type XZ = [number, number]
const C: [number, number, number] = [0.5, 0.5, 0.5]

/** A straight road from a to b, a point every 10 m, cut into pieces of `piece` points sharing their ends. */
function road(a: XZ, b: XZ, rank: number, width: number, extra: Partial<CityRoad> = {}, piece = 1000): CityRoad[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  const n = Math.round(len / 10)
  const pts: XZ[] = []
  for (let i = 0; i <= n; i++) pts.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])
  const out: CityRoad[] = []
  for (let i = 0; i < pts.length - 1; i += piece) {
    const p = pts.slice(i, Math.min(pts.length, i + piece + 1))
    out.push({ points: p, ys: p.map(() => 0), width, colour: C, bridge: false, rank, ...extra })
  }
  return out
}
const tile = (roads: CityRoad[]): CityTile => ({ buildings: [], green: [], roads })
const pose = (): Pose => ({ x: 0, y: 0, z: 0, heading: 0, pitch: 0 })

describe('the city’s traffic (#118)', () => {
  // A 2 km two-way secondary road along x, cut into pieces as the tiles cut them, a station beside it at 900 m.
  const main = road([0, 0], [2000, 0], 4, 10, {}, 50)
  const stations: XZ[] = [[900, 120]]
  const { buses, flows } = trafficPaths([tile(main)], stations)

  it('runs buses each way along a main road, its pieces joined, in the kerb lane on the left', () => {
    expect(buses).toHaveLength(2)
    for (const b of buses) expect(b.length).toBeCloseTo(2000, -1)
    const east = buses.find((b) => b.points[1][0] > b.points[0][0])!
    const west = buses.find((b) => b.points[1][0] < b.points[0][0])!
    // Mumbai drives on the left: going +x, left is -z.
    expect(east.points[50][1]).toBeCloseTo(-(5 - 1.5), 5)
    expect(west.points[50][1]).toBeCloseTo(5 - 1.5, 5)
  })

  it('keeps the small vehicles’ inner lane clear of the buses’ lane, inside the road', () => {
    expect(flows).toHaveLength(2)
    const busZ = Math.abs(buses[0].points[50][1])
    for (const f of flows) {
      const z = Math.abs(f.points[50][1])
      // A bus is 2.6 m wide, a car 1.62 m.
      expect(busZ - z).toBeGreaterThan((2.6 + 1.62) / 2)
      expect(z - 1.62 / 2).toBeGreaterThan(0)
      expect(busZ + 1.3).toBeLessThanOrEqual(5)
    }
  })

  it('stops near the station and between, never far apart nor at the ends', () => {
    for (const b of buses) {
      const station = b.points[1][0] > b.points[0][0] ? 900 : 1100
      expect(b.stops.some((s) => Math.abs(s - station) < 15)).toBe(true)
      const marks = [0, ...b.stops, b.length]
      for (let i = 1; i < marks.length; i++) expect(marks[i] - marks[i - 1]).toBeLessThanOrEqual(650 + 1e-6)
      expect(b.stops[0]).toBeGreaterThan(50)
      expect(b.stops[b.stops.length - 1]).toBeLessThan(b.length - 50)
    }
  })

  it('drives a bus from rest to rest, standing at every stop, never faster than it cruises', () => {
    const b = buses[0]
    let last = 0
    let stood = 0
    for (let tau = 0; tau <= b.trip; tau += 0.25) {
      const s = tripDistance(b, tau)
      expect(s).toBeGreaterThanOrEqual(last - 1e-6)
      expect(s - last).toBeLessThanOrEqual(CRUISE_MS * 0.25 + 1e-6)
      if (s === last && tau > 0) stood += 0.25
      last = s
    }
    expect(last).toBeCloseTo(b.length, 3)
    expect(stood).toBeGreaterThan(b.stops.length * 12 - 1)
  })

  it('keeps buses on a path apart, and none run in the small hours', () => {
    const b = buses[0]
    for (let t = 10 * 3600; t < 10 * 3600 + 1800; t += 1) {
      const on = busesOn(b, t).map((x) => x.s).sort((p, q) => p - q)
      for (let i = 1; i < on.length; i++) expect(on[i] - on[i - 1]).toBeGreaterThan(15)
    }
    expect(busesOn(b, 10 * 3600).length).toBeGreaterThan(0)
    for (let t = 2 * 3600; t < 4 * 3600; t += 60) expect(busesOn(b, t)).toHaveLength(0)
  })

  it('streams small vehicles at the road’s speed, a slot apart, mostly autos', () => {
    const counts = new Map<number, number>()
    const seen = new Set<string>()
    let n = 0
    for (let t = 9 * 3600; t < 10 * 3600; t += 6) {
      for (const f of flows) {
        const on = flowOn(f, t).sort((p, q) => p.s - q.s)
        for (let i = 0; i < on.length; i++) {
          expect(on[i].s).toBeGreaterThanOrEqual(0)
          expect(on[i].s).toBeLessThanOrEqual(f.length + 1e-6)
          if (i) expect(on[i].s - on[i - 1].s).toBeGreaterThanOrEqual(2.8 * f.speed - 1e-6)
        }
        for (const v of on) {
          if (seen.has(`${f.id}:${v.seed}`)) continue
          seen.add(`${f.id}:${v.seed}`)
          counts.set(v.kind, (counts.get(v.kind) ?? 0) + 1)
          n++
        }
      }
    }
    expect(n).toBeGreaterThan(200)
    expect(counts.size).toBe(SMALL_KINDS.length)
    const autos = counts.get(SMALL_KINDS.indexOf('auto'))!
    for (const [k, c] of counts) if (k !== SMALL_KINDS.indexOf('auto')) expect(autos).toBeGreaterThan(c)
    // Fewer at night, never none.
    const at = (t: number) => flows.reduce((a, f) => a + flowOn(f, t).length, 0)
    expect(at(3 * 3600)).toBeGreaterThan(0)
    expect(at(3 * 3600)).toBeLessThan(at(12 * 3600))
  }, 20_000)

  it('joins only pieces that carry straight on, and a one-way road runs only its own way', () => {
    const corner = [...road([0, 0], [800, 0], 4, 10), ...road([800, 0], [800, 800], 4, 10)]
    expect(trafficPaths([tile(corner)], stations).buses).toHaveLength(4)
    const oneway = road([0, 0], [1000, 0], 4, 5.5, { oneway: true })
    const one = trafficPaths([tile(oneway)], stations)
    expect(one.buses).toHaveLength(1)
    expect(one.flows).toHaveLength(1)
    expect(one.buses[0].points[1][0]).toBeGreaterThan(one.buses[0].points[0][0])
    // Kerb lane on the left (-z going +x), the stream to its right, both on the road.
    expect(one.buses[0].points[5][1]).toBeLessThan(0)
    expect(one.flows[0].points[5][1]).toBeGreaterThan(one.buses[0].points[5][1] + 2)
    expect(Math.abs(one.flows[0].points[5][1]) + 0.81).toBeLessThan(2.75)
    // A middling road carries the stream only; a lane carries nothing.
    expect(trafficPaths([tile(road([0, 0], [1000, 0], 3, 8))], stations)).toMatchObject({ buses: [], flows: [{}, {}] })
    expect(trafficPaths([tile(road([0, 0], [1000, 0], 1, 5))], stations)).toEqual({ buses: [], flows: [] })
  })

  it('runs no autos in the island city, taxis in their place', () => {
    const island = trafficPaths([tile(main)], stations, () => true).flows
    const kinds = (fs: typeof flows) => {
      const n = new Map<number, number>()
      for (let t = 9 * 3600; t < 10 * 3600; t += 6) for (const f of fs) for (const v of flowOn(f, t)) n.set(v.kind, (n.get(v.kind) ?? 0) + 1)
      return n
    }
    const off = kinds(flows), on = kinds(island)
    const AUTO = SMALL_KINDS.indexOf('auto'), TAXI = SMALL_KINDS.indexOf('taxi')
    expect(flows.every((f) => !f.island)).toBe(true)
    expect(on.get(AUTO)).toBeUndefined()
    expect(on.get(TAXI)).toBe(off.get(TAXI)! + off.get(AUTO)!)
  })

  it('poses a vehicle along its path and up a ramp', () => {
    const p = poseAt(buses.find((b) => b.points[1][0] > b.points[0][0])!, 500, 5, pose())
    expect(p.heading).toBeCloseTo(0, 6)
    const north = trafficPaths([tile(road([0, 0], [0, 1000], 3, 8))], []).flows.find((f) => f.points[1][1] > f.points[0][1])!
    expect(poseAt(north, 300, 2, pose()).heading).toBeCloseTo(-Math.PI / 2, 6)
    const ramp = road([0, 0], [1000, 0], 3, 8).map((r) => ({ ...r, ys: r.points.map(([x]) => x * 0.05) }))
    const up = trafficPaths([tile(ramp)], []).flows.find((f) => f.points[1][0] > f.points[0][0])!
    const q = poseAt(up, 400, 2, pose())
    expect(q.pitch).toBeCloseTo(Math.atan(0.05), 4)
    expect(q.y).toBeCloseTo(20, 1)
  })
})
