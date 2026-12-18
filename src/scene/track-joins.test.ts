import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { findJoins, footprint, type Kit, type RailWay } from './track-joins'

const kit = JSON.parse(readFileSync(path.resolve(__dirname, '../../public/models/track/kit.json'), 'utf8')) as Kit
type P = [number, number]
const line = (a: P, b: P, n = 10): P[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])
const deg = (d: number) => (d * Math.PI) / 180
/** A way leaving (0, 0) heading up -z (north on screen), turned `a` degrees toward +x. */
const ray = (a: number, len = 100): P[] => line([0, 0], [Math.sin(deg(a)) * len, -Math.cos(deg(a)) * len])

describe('joins found in the OSM rails', () => {
  it('a switch is a turnout at its toe, facing the way the routes part, its size from the angle', () => {
    // A through line south to north, and a branch leaving it at 7° to the east (right).
    const ways: RailWay[] = [{ points: line([0, 100], [0, 0]) }, { points: ray(0) }, { points: ray(7) }]
    const [t, ...rest] = findJoins(ways, kit)
    expect(rest).toHaveLength(0)
    expect(t.piece).toBe('turnout-8.5-R')
    expect([t.x, t.z]).toEqual([0, 0])
    expect(t.heading[0]).toBeCloseTo(0)
    expect(t.heading[1]).toBeCloseTo(-1)
  })

  it('a flat switch is a 1 in 12, and to the west it turns left', () => {
    const ways: RailWay[] = [{ points: line([0, 100], [0, 0]) }, { points: ray(0) }, { points: ray(-4.5) }]
    expect(findJoins(ways, kit).map((j) => j.piece)).toEqual(['turnout-12-L'])
  })

  it('two lines crossing at 1 in 6 are a diamond', () => {
    const th = Math.atan(1 / 6)
    const ways: RailWay[] = [
      { points: line([0, 50], [0, -50]) },
      { points: line([-Math.sin(th) * 50, Math.cos(th) * 50], [Math.sin(th) * 50, -Math.cos(th) * 50]) },
    ]
    // The two ways share their middle vertex, as OSM maps a diamond.
    expect(findJoins(ways, kit).map((j) => j.piece)).toEqual(['diamond-6'])
  })

  it('a siding that stops gets a buffer stop; a running line cut by the map edge does not', () => {
    const ways: RailWay[] = [{ points: line([0, 0], [0, -80]), service: 'siding' }, { points: line([20, 0], [20, -80]) }]
    // Both ends of the siding stop; the running line's ends are where the map was cut.
    const joins = findJoins(ways, kit)
    expect(joins.map((j) => [j.piece, j.x])).toEqual([
      ['buffer-stop', 0],
      ['buffer-stop', 0],
    ])
  })

  it('a placed piece covers its own track and not the next one over', () => {
    const ways: RailWay[] = [{ points: line([0, 100], [0, 0]) }, { points: ray(0) }, { points: ray(7) }]
    const [t] = findJoins(ways, kit)
    const on = footprint(t, kit)
    expect(on(0, -20)).toBe(true) // on the through track, past the toe
    expect(on(0, 10)).toBe(false) // well behind the toe
    expect(on(-6, -20)).toBe(false) // the next track over, on the side it does not turn to
  })
})
