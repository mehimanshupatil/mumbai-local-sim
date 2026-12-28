import { describe, expect, it } from 'vitest'
import {
  AIRBORNE_S,
  FLOCK_EVERY,
  flockBird,
  kite,
  LAND_S,
  LONGEST_S,
  PERCHED,
  stepFlock,
  TAKEOFF_S,
  thermals,
  trainNear,
  wireFlocks,
  type Flock,
  type FlockState,
} from './bird-layout'
import type { WireSample } from './ohe-layout'

// A straight wire along x, sampled every 9 m, at 6 m less its sag.
const run = (n: number, z = 0): WireSample[] =>
  Array.from({ length: n }, (_, i) => ({ cat: [i * 9, z], contact: [i * 9, z + 0.2], sag: i % 8 === 0 ? 0 : 0.5, support: i % 8 === 0 }))
const y = (_x: number, _z: number, sag: number) => 6 - sag
const along = (x: number) => x

function flocks(): Flock[] {
  return Array.from({ length: 40 }, (_, r) => wireFlocks(run(200, r * 30), r, y, along)).flat()
}

/** Steps a flock through `seconds`, a train near over [from, to). */
function fly(f: Flock, seconds: number, from: number, to: number, s: FlockState = PERCHED): FlockState[] {
  const out: FlockState[] = []
  for (let t = 0; t <= seconds; t += 0.05) {
    s = stepFlock(f, s, t, t >= from && t < to)
    out.push(s)
  }
  return out
}

describe('the birds (#197)', () => {
  it('sit in small flocks on the wire, across it', () => {
    const all = flocks()
    // About one in FLOCK_EVERY spans.
    expect(all.length / (40 * 199)).toBeGreaterThan(0.6 / FLOCK_EVERY)
    expect(all.length / (40 * 199)).toBeLessThan(1.4 / FLOCK_EVERY)
    expect(new Set(all.map((f) => f.kind))).toEqual(new Set(['crow', 'pigeon']))
    for (const f of all) {
      expect(f.birds.length).toBeGreaterThanOrEqual(2)
      expect(f.birds.length).toBeLessThanOrEqual(8)
      for (const b of f.birds) {
        // On the wire, at its height there.
        expect(b.z % 30).toBeCloseTo(0, 6)
        expect(b.y).toBeGreaterThanOrEqual(5.5)
        expect(b.y).toBeLessThanOrEqual(6)
        // Facing across it, give or take, one way or (some crows) the other.
        expect(Math.abs(Math.cos(b.heading))).toBeLessThan(0.3)
      }
      for (let i = 1; i < f.birds.length; i++) expect(f.birds[i].x - f.birds[i - 1].x).toBeGreaterThan(0.25)
      // They fly out away from the line.
      expect(Math.abs(f.away[1])).toBeCloseTo(1, 6)
      expect(Math.sign(f.centre[1] - f.birds[0].z)).toBe(Math.sign(f.away[1]))
    }
  })

  it('take off as a train comes by, and settle back once it has gone', () => {
    const f = flocks()[0]
    const s = fly(f, 120, 5, 20)
    const at = (t: number) => s[Math.round(t / 0.05)]
    expect(at(4.9).up).toBeNull()
    expect(at(5.1).up).toBeCloseTo(5, 1)
    // Still up while the train is there, and a while after.
    expect(at(19).up).not.toBeNull()
    expect(at(19).down).toBeNull()
    // Down by the longest flight and its landing, perched for the rest.
    expect(at(5 + LONGEST_S + LAND_S + 1).up).toBeNull()
    expect(at(119).up).toBeNull()
  })

  it('stay put through a train they were sitting by when first seen, and go up for the next', () => {
    const f = flocks()[0]
    const s = fly(f, 60, -1, 10, { ...PERCHED, near: true })
    expect(s.every((x, i) => i * 0.05 > 30 || x.up === null)).toBe(true)
    const next = fly(f, 60, 40, 50, s[s.length - 1])
    expect(next[Math.round(41 / 0.05)].up).not.toBeNull()
  })

  it('fly without jumping, from the perch and back onto it', () => {
    for (const f of flocks().slice(0, 30)) {
      const s = fly(f, 90, 2, 4)
      let last = flockBird(f, s[0], 0, 0)
      const b = f.birds[0]
      expect([last.x, last.y, last.z]).toEqual([b.x, b.y, b.z])
      let up = false
      for (let i = 1; i < s.length; i++) {
        const p = flockBird(f, s[i], 0, i * 0.05)
        // No jumps: under 30 m/s (a pigeon tops 20).
        expect(Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z)).toBeLessThan(1.5)
        if (s[i].up !== null && s[i].down === null && i * 0.05 > s[i].up! + TAKEOFF_S) {
          up = true
          expect(p.y).toBeGreaterThan(b.y + 2)
          expect(p.fold).toBe(0)
        }
        last = p
      }
      expect(up).toBe(true)
      // Back on its own spot on the wire, wings folded, facing as it sat.
      expect(s[s.length - 1].up).toBeNull()
      expect([last.x, last.y, last.z, last.heading, last.fold]).toEqual([b.x, b.y, b.z, b.heading, 1])
      expect(AIRBORNE_S).toBeLessThan(LONGEST_S)
    }
  })

  it('tell a train is near by its nose and tail along the line', () => {
    const rakes = [{ nose: 1000, tail: 730 }]
    expect(trainNear(800, rakes, 20)).toBe(true)
    expect(trainNear(1015, rakes, 20)).toBe(true)
    expect(trainNear(1030, rakes, 20)).toBe(false)
    expect(trainNear(700, rakes, 20)).toBe(false)
  })

  it('circle kites high over the city', () => {
    let kites = 0
    for (let tx = 0; tx < 20; tx++)
      for (let tz = 0; tz < 20; tz++)
        for (const th of thermals(tx, tz)) {
          for (let k = 0; k < th.kites; k++) {
            kites++
            for (const t of [0, 100, 1000]) {
              const p = kite(th, k, t, 12)
              expect(p.y - 12).toBeGreaterThan(40)
              expect(p.y - 12).toBeLessThan(170)
              expect(Math.hypot(p.x - th.x, p.z - th.z)).toBeLessThan(170)
              // Heading along its circle (the thermal's drift turns it a little): a moment on is where it points.
              const q = kite(th, k, t + 0.2, 12)
              const dir = Math.atan2(-(q.z - p.z), q.x - p.x)
              expect(Math.abs(Math.atan2(Math.sin(dir - p.heading), Math.cos(dir - p.heading)))).toBeLessThan(0.2)
            }
          }
        }
    expect(kites).toBeGreaterThan(200)
  })
})
