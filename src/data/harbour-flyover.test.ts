import { describe, expect, it } from 'vitest'
import westernTracksJson from './western-tracks.json'
import westernJson from './western.json'
import type { TrackLayout } from './track-layout'
import { FLYOVER_CLEAR_M, FLYOVER_DECK_M, FLYOVER_GRADE, PLATFORM_REACH_M, flyoverLift, planFlyover } from './harbour-flyover'
import { LINE_HARBOUR_DOWN, LINE_HARBOUR_UP, WESTERN_LINES } from '../sim/types'
import { trackLateralAtChainage } from '../scene/rake-geometry'

// The Harbour line's flyover over the Western line between Bandra and Khar Road (#205).
const layout = westernTracksJson as unknown as TrackLayout
const stations = (westernJson as { stations: { id: string; chainageM: number }[] }).stations
const at = (id: string) => stations.find((s) => s.id === id)!.chainageM
const f = planFlyover(layout, stations)!

describe('the Harbour flyover', () => {
  it('stands between Bandra and Khar Road, over OSM’s bridge ways (about 15.3–15.95 km)', () => {
    expect(f).not.toBeNull()
    expect(f.riseFromM).toBeGreaterThan(at('bandra'))
    expect(f.landM).toBeLessThan(at('kharroad'))
    expect(f.fullFromM).toBeGreaterThan(15_300)
    expect(f.fullToM).toBeLessThan(15_950)
  })

  // Drawn every 5 m: wherever a Harbour path passes a Western one, or comes
  // within a coach's clearance of it, the Harbour train is up on the deck, its
  // underside the road bridges' clearance over the Western rails.
  it('crosses the Western paths only at full height, clear of their wires, never at grade', () => {
    let crossings = 0
    for (const h of [LINE_HARBOUR_DOWN, LINE_HARBOUR_UP])
      for (let w = 0; w < WESTERN_LINES; w++)
        for (let m = at('mahimjunction'); m < at('goregaon'); m += 5) {
          const gap = trackLateralAtChainage(layout, h, m) - trackLateralAtChainage(layout, w, m)
          const next = trackLateralAtChainage(layout, h, m + 5) - trackLateralAtChainage(layout, w, m + 5)
          if (Math.sign(gap) === Math.sign(next) && Math.abs(gap) > 2.5) continue
          if (Math.sign(gap) !== Math.sign(next)) crossings++
          expect(flyoverLift(f, m) - FLYOVER_DECK_M, `Harbour ${h} over Western ${w} at ${m} m`).toBeGreaterThanOrEqual(FLYOVER_CLEAR_M - 1e-9)
        }
    expect(crossings).toBeGreaterThan(0)
  })

  // A 1 in 50 climb where the room allows; to the north Khar Road's platform
  // leaves less, so the descent is steeper, but still one a train can take.
  it('climbs at 1 in 50 from Bandra and comes down no steeper than 1 in 35 short of Khar Road’s platform', () => {
    expect(f.gradeUp).toBeGreaterThanOrEqual(FLYOVER_GRADE - 1e-9)
    expect(f.gradeDown).toBeGreaterThanOrEqual(35)
    expect(f.riseFromM).toBeGreaterThanOrEqual(at('bandra') + PLATFORM_REACH_M)
    expect(f.landM).toBeLessThanOrEqual(at('kharroad') - PLATFORM_REACH_M)
  })

  it('lifts nothing off its ramps and deck', () => {
    expect(flyoverLift(f, f.riseFromM - 1)).toBe(0)
    expect(flyoverLift(f, f.landM + 1)).toBe(0)
    expect(flyoverLift(f, (f.fullFromM + f.fullToM) / 2)).toBe(f.liftM)
    expect(flyoverLift(null, 15_600)).toBe(0)
  })
})
