import { describe, expect, it } from 'vitest'
import { network, trackLayout } from '../app-data'
import { flyoverLiftFor } from './flyover-lift'
import { createProjection } from './projection'
import { buildTrainTrack } from './track-geometry'

type P = [number, number]
const fly = flyoverLiftFor(trackLayout, buildTrainTrack(network, createProjection(network), 0), network.stations)
const f = fly.flyover!
// The Down Harbour path over the deck's full-height stretch, and its unit normal there.
const deck = fly.paths[0].points.filter((q) => q.m >= f.fullFromM && q.m <= f.fullToM)
const mid = deck[Math.floor(deck.length / 2)]
const a = deck[0]
const b = deck[deck.length - 1]
const len = Math.hypot(b.x - a.x, b.z - a.z)
const t: P = [(b.x - a.x) / len, (b.z - a.z) / len]
const n: P = [-t[1], t[0]]
const beside = (off: number): P[] => deck.map((q) => [q.x + n[0] * off, q.z + n[1] * off])

describe('the flyover lifts the rails on it, and only those', () => {
  // OSM's way is up to about 0.7 m off our path: one rail of a track lies 1.5 m from it.
  it("lifts both rails of a Harbour track, its far rail a gauge from the path's", () => {
    for (const off of [-1.55, -0.15, 0.15, 1.55]) {
      const lift = fly.run(beside(off))
      expect(lift, `rail ${off} m off`).not.toBeNull()
      expect(Math.max(...lift!)).toBeCloseTo(f.liftM, 1)
    }
  })

  it('leaves a Western rail passing under the deck at an angle on the ground', () => {
    // About 18 degrees across, as the Western line passes under at Khar, through the deck's middle.
    const th = (18 * Math.PI) / 180
    const d: P = [t[0] * Math.cos(th) - t[1] * Math.sin(th), t[0] * Math.sin(th) + t[1] * Math.cos(th)]
    for (const span of [5, 9, 16]) {
      const run: P[] = [0, 1, 2, 3].map((k) => [mid.x + d[0] * span * (k / 3 - 0.5), mid.z + d[1] * span * (k / 3 - 0.5)])
      expect(fly.run(run), `${span} m run`).toBeNull()
    }
  })

  it('leaves a Western rail running alongside, 4 m off or more, on the ground', () => {
    // Out beyond the pair: away from the Up path, which runs on the Down path's other side.
    const up = fly.paths[1].points.find((q) => q.m === mid.m)!
    const side = Math.sign((up.x - mid.x) * n[0] + (up.z - mid.z) * n[1])
    expect(fly.run(beside(-side * 4.5))).toBeNull()
  })
})
