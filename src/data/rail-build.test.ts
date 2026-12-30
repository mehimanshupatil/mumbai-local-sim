import { describe, expect, it } from 'vitest'
import { buildRails, CUT_GAP_M, withAddedRails, withCuts, type Built, type P, type Way } from './rail-build'

const profile = { gauge: 1.676, headHalf: 0.036, flangeway: 0.044 }
const line = (a: P, b: P, n = 10): P[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])

/**
 * Every end of every rail piece has a reason: the end of its track, a crossing
 * it stops at or runs to (with its wing), or it is a check rail. A rail that
 * stops anywhere else is a gap.
 */
function unexplainedEnds(b: Built, ends: P[]): P[] {
  const bad: P[] = []
  for (const r of b.rails) {
    const len = r.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - r[i][0], p[1] - r[i][1]), 0)
    if (len < 6) continue // a check rail
    for (const e of [r[0], r[r.length - 1]]) {
      const nearCrossing = b.crossings.some((c) => Math.hypot(c.x - e[0], c.z - e[1]) < 8)
      const nearEnd = ends.some((p) => Math.hypot(p[0] - e[0], p[1] - e[1]) < 1.2)
      // A switch blade's tip, at the toe.
      const atToe = b.turnouts.some((t) => Math.hypot(t.x - e[0], t.z - e[1]) < 1.2)
      if (!nearCrossing && !nearEnd && !atToe) bad.push(e)
    }
  }
  return bad
}

describe('rails built from the OSM centrelines', () => {
  // A through road south to north, and a road leaving it at the toe (0, 0) toward the east.
  const turnout: Way[] = [{ points: line([0, 150], [0, 0]) }, { points: line([0, 0], [0, -150]) }, { points: line([0, 0], [17, -150]) }]

  it('a switch is a turnout at its toe, diverging to its side at its size', () => {
    const b = buildRails(turnout, profile)
    expect(b.turnouts).toHaveLength(1)
    const [t] = b.turnouts
    // The real toe is a tangent length before OSM's lines meet: about 13 m at 1 in 8.5.
    expect(Math.round(t.x)).toBe(0)
    expect(t.z).toBeGreaterThan(8)
    expect(t.z).toBeLessThan(18)
    expect(t.side).toBe(1) // east, the right going north (-z)
    expect(t.n).toBe(8.5)
  })

  it('its two roads cross once, at the frog: one acute crossing, a check rail opposite on each road', () => {
    const b = buildRails(turnout, profile)
    expect(b.crossings).toHaveLength(1)
    expect(b.crossings[0].acute).toBe(true)
    // The frog lies where a 1 in 8.5's does, some 25–32 m past the toe.
    const toe = b.turnouts[0].z
    expect(toe - b.crossings[0].z).toBeGreaterThan(25)
    expect(toe - b.crossings[0].z).toBeLessThan(32)
    const short = b.rails.filter((r) => r.length < 30 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 6)
    expect(short.length).toBeGreaterThanOrEqual(2)
  })

  it('leaves no rail stopping short anywhere but at a crossing or the end of its track', () => {
    const b = buildRails(turnout, profile)
    expect(unexplainedEnds(b, [[0, 150], [0, -150], [17, -150]])).toEqual([])
  })

  it('the diverging road leaves tangent to the through road', () => {
    const b = buildRails(turnout, profile)
    const div = b.routes.find((r) => r.points.some(([x]) => x > 10))!
    const p = div.points[0][1] > 0 ? div.points : [...div.points].reverse()
    const [a, c] = [p[0], p[2]]
    expect(Math.abs(c[0] - a[0]) / Math.abs(c[1] - a[1])).toBeLessThan(0.02)
  })

  it('the through road carries the diverging road on long sleepers until they part, and the diverging road lays none of its own there', () => {
    const b = buildRails(turnout, profile)
    const zones = b.routes.flatMap((r) => r.zones)
    expect(zones).toHaveLength(1)
    expect(Math.max(...zones[0].lateral)).toBeGreaterThan(2)
    expect(b.routes.flatMap((r) => r.skip)).toHaveLength(1)
  })

  it('two roads crossing at 1 in 6 make a diamond: two acute crossings and two obtuse', () => {
    const th = Math.atan(1 / 6)
    const b = buildRails(
      [
        { points: line([0, 60], [0, 0]) },
        { points: line([0, 0], [0, -60]) },
        { points: line([-Math.sin(th) * 60, Math.cos(th) * 60], [0, 0]) },
        { points: line([0, 0], [Math.sin(th) * 60, -Math.cos(th) * 60]) },
      ],
      profile,
    )
    expect(b.crossings.filter((c) => c.acute)).toHaveLength(2)
    expect(b.crossings.filter((c) => !c.acute)).toHaveLength(2)
  })

  // Khar: the Harbour line's bridge (OSM layer 1) passes over the Western line
  // at about 1 in 3; in plan their rails cross, but nothing is laid there.
  it('a road on a bridge (another layer) passes over a road below it: no crossing, its rails run on unbroken', () => {
    const below: Way = { points: line([0, 100], [0, -100]) }
    const over = (layer?: number): Way[] => [
      { points: line([-60, 180], [-20, 60]) },
      { points: line([-20, 60], [20, -60]), ...(layer ? { layer } : {}) },
      { points: line([20, -60], [60, -180]) },
    ]
    expect(buildRails([below, ...over()], profile).crossings).toHaveLength(4)
    const b = buildRails([below, ...over(1)], profile)
    expect(b.crossings).toHaveLength(0)
    expect(b.rails).toHaveLength(4)
  })

  it('a siding that stops gets a buffer stop; a running line cut by the map does not', () => {
    const b = buildRails([{ points: line([0, 0], [0, -80]), service: 'siding' }, { points: line([20, 0], [20, -80]) }], profile)
    expect(b.buffers.map((s) => Math.round(s.x))).toEqual([0, 0])
  })

  it("a running line ending beside a platform is a terminus's, and gets one there only", () => {
    // Running north into a platform 10 m long beside its end (-80); its south end (0) is the map's edge.
    const platform: P[] = [
      [2, -60],
      [8, -60],
      [8, -82],
      [2, -82],
    ]
    const b = buildRails([{ points: line([0, 0], [0, -80]) }], profile, { platforms: [platform] })
    expect(b.buffers.map((s) => [Math.round(s.x), Math.round(s.z)])).toEqual([[0, -80]])
  })

  it('a running line ending where OSM maps a buffer stop gets one', () => {
    const b = buildRails([{ points: line([0, 0], [0, -80]) }], profile, { stops: [[0.5, -81]] })
    expect(b.buffers.map((s) => Math.round(s.z))).toEqual([-80])
  })

  it('a gap in the map beside a platform is not a buffer stop: another track carries on just beyond', () => {
    const platform: P[] = [
      [2, -60],
      [8, -60],
      [8, -100],
      [2, -100],
    ]
    const b = buildRails([{ points: line([0, 0], [0, -80]) }, { points: line([0, -88], [0, -200]) }], profile, { platforms: [platform] })
    expect(b.buffers).toEqual([])
  })

  it('a terminus of tracks ending side by side gets a buffer stop on each: a track beside is not one carrying on', () => {
    // Churchgate: four roads into one concourse, ends 12 m apart across.
    const platforms: P[][] = [6, 18, 30].map((x) => [
      [x - 3, -40],
      [x + 3, -40],
      [x + 3, -82],
      [x - 3, -82],
    ])
    const b = buildRails(
      [0, 12, 24, 36].map((x) => ({ points: line([x, 0], [x, -80]) })),
      profile,
      { platforms },
    )
    expect(b.buffers.map((s) => [Math.round(s.x), Math.round(s.z)])).toEqual([
      [0, -80],
      [12, -80],
      [24, -80],
      [36, -80],
    ])
  })

  // A crossover of our own (src/data/added-rails.ts), laid between two
  // parallel running lines OSM maps no crossover between: its ends land on
  // them as vertices, so the build joins it with two turnouts, as OSM's own.
  it('a crossover of our own is joined to the lines it lands on, a turnout at each end', () => {
    const lines: Way[] = [{ points: line([0, 200], [0, -200], 4) }, { points: line([5, 200], [5, -200], 4) }]
    const ways = withAddedRails(lines, [{ service: 'crossover', points: [[0.2, 30], [4.9, -30]] }])
    expect(ways).toHaveLength(3)
    expect(ways[2].points[0]).toEqual([0, 30]) // snapped onto the line, as one of its vertices
    expect(ways[0].points).toContainEqual([0, 30])
    expect(ways[1].points).toContainEqual([5, -30])
    expect(lines[0].points).not.toContainEqual([0, 30]) // the ways it was given are left as they were
    const b = buildRails(ways, profile)
    expect(b.turnouts).toHaveLength(2)
    expect(unexplainedEnds(b, [[0, 200], [0, -200], [5, 200], [5, -200]])).toEqual([])
    expect(() => withAddedRails(lines, [{ service: 'crossover', points: [[2, 30], [5, -30]] }])).toThrow(/on no running line/)
  })

  // Where OSM runs a track on that really ends (src/data/added-rails.ts'
  // CUT_RAILS: Virar's platforms 2 and 3), it is cut there, a buffer stop each side.
  it('a cut ends a track at a buffer stop, keeping what lies beyond as a track of its own', () => {
    const lines: Way[] = [{ points: line([0, -200], [0, 200], 4), service: 'siding' }]
    const { ways, stops } = withCuts(lines, [[0.2, 50]])
    expect(ways).toHaveLength(2)
    expect(ways[0].points.at(-1)).toEqual([0, 50])
    expect(ways[1].points[0]).toEqual([0, 50 + CUT_GAP_M])
    expect(stops).toEqual([[0, 50], [0, 50 + CUT_GAP_M]])
    const b = buildRails(ways, profile, { stops })
    expect(b.buffers.map((s) => s.z).sort((x, y) => x - y)).toEqual([-200, 50, 50 + CUT_GAP_M, 200])
    expect(() => withCuts(lines, [[3, 50]])).toThrow(/on no rail/)
  })
})
