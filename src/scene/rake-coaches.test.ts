import { describe, expect, it } from 'vitest'
import { COACH_EXTENT, rakeCoaches, rakeLengthM } from './rake-coaches'

const S = { general: 0, first: 1, divyangjan: 2, ladies: 3, ladiesFirst: 6, senior: 7, luggage: 8 }

describe.each([12, 15] as const)('a %i-coach Rake', (cars) => {
  const coaches = rakeCoaches(cars)

  it('has that many coaches', () => {
    expect(coaches).toHaveLength(cars)
  })

  it('has a driving cab at its two ends only: an inner C is drawn plain', () => {
    expect(coaches[0].type).toBe('C')
    expect(coaches[cars - 1].type).toBe('C')
    expect(coaches.slice(1, -1).map((c) => c.type)).not.toContain('C')
    expect(coaches.slice(1, -1).filter((c) => c.type === 'C-plain').length).toBe(cars / 3 - 2)
  })

  it('runs C B A from Churchgate, the Virar-end Unit turned round (A B C)', () => {
    const types = coaches.map((c) => c.type.replace('-plain', ''))
    expect(types.slice(0, 3)).toEqual(['C', 'B', 'A'])
    expect(types.slice(-3)).toEqual(['A', 'B', 'C'])
    expect(coaches.map((c) => c.turned)).toEqual(coaches.map((_, i) => i >= cars - 3))
  })

  it('stands coupler to coupler, Churchgate nose at 0', () => {
    let end = 0
    for (const c of coaches) {
      const { minZ, maxZ } = COACH_EXTENT[c.type]
      const south = c.originM - (c.turned ? -minZ : maxZ)
      expect(south).toBeCloseTo(end, 6)
      end = c.originM + (c.turned ? maxZ : -minZ)
    }
    expect(rakeLengthM(cars)).toBeCloseTo(end, 6)
  })

  it('gives the Churchgate cab coach to ladies second class, luggage at its far end on 12', () => {
    // Doors from the coach's own +Z (cab) end, which faces Churchgate.
    const far = cars === 12 ? S.luggage : S.ladies
    expect(coaches[0].doorStyles).toEqual([S.ladies, S.ladies, far, far])
  })

  it('turns the Virar cab coach round: luggage toward Churchgate, its cab end senior and general', () => {
    // From Churchgate: luggage, luggage, senior, general; from its own cab end the other way.
    expect(coaches[cars - 1].doorStyles).toEqual([S.general, S.senior, S.luggage, S.luggage])
  })

  it('gives the turned motor coach one ladies door at its Churchgate end and two general', () => {
    // The motor coach has three doorways; turned, its own first is at Virar.
    expect(coaches[cars - 2].doorStyles).toEqual([S.general, S.general, S.ladies, 0])
  })
})

describe('the C coaches holding divyangjan and luggage', () => {
  // From Churchgate: divyangjan, ladies, ladies, luggage (the maintainer, December 2026).
  const both = [S.divyangjan, S.ladies, S.ladies, S.luggage]
  it('are 12-coach coach 4', () => {
    expect(rakeCoaches(12)[3].doorStyles).toEqual(both)
  })
  it('are 15-coach coaches 4 and 7', () => {
    expect(rakeCoaches(15)[3].doorStyles).toEqual(both)
    expect(rakeCoaches(15)[6].doorStyles).toEqual(both)
  })
})

describe('an AC Rake', () => {
  // An AC local has no classes: only its ladies' and divyangjan doors are marked.
  for (const cars of [12, 15] as const)
    it(`of ${cars} coaches marks only ladies and divyangjan, where the Plan has them`, () => {
      const ac = rakeCoaches(cars, true)
      const plain = rakeCoaches(cars)
      expect(new Set(ac.flatMap((c) => c.doorStyles))).toEqual(new Set([0, 2, 3]))
      // Door by door, in any order: an AC motor coach stands the other way round.
      const sorted = (a: readonly number[]) => [...a].sort()
      ac.forEach((c, i) =>
        expect(sorted(c.doorStyles), `coach ${i + 1}`).toEqual(sorted(plain[i].doorStyles.map((was) => (was === 2 ? 2 : was === 3 || was === 6 ? 3 : 0)))),
      )
    })
})

describe.each([12, 15] as const)("a %i-coach Rake's coach ends", (cars) => {
  const coaches = rakeCoaches(cars, true)
  // In its own frame, a coach's end facing Churchgate (toward i - 1) is +Z unless turned.
  const south = (i: number) => (coaches[i].turned ? 2 : 1)
  const north = (i: number) => (coaches[i].turned ? 1 : 2)
  const closedSouth = (i: number) => coaches[i].type === 'B' && south(i) === 1
  const closedNorth = (i: number) => coaches[i].type === 'B' && north(i) === 1

  it('shuts each end that meets a motor coach\'s closed end, and no other', () => {
    coaches.forEach((c, i) => {
      const want = (i > 0 && closedNorth(i - 1) ? south(i) : 0) | (i + 1 < coaches.length && closedSouth(i + 1) ? north(i) : 0)
      expect(c.shutEnds, `coach ${i + 1}`).toBe(want)
    })
    expect(coaches.filter((c) => c.shutEnds).length).toBe(coaches.filter((c) => c.type === 'B').length)
  })

  it("shuts only trailers' ends: a motor coach's closed end faces its trailer, a cab coach's coupled end stays open", () => {
    expect(coaches.filter((c) => c.shutEnds).every((c) => c.type === 'A')).toBe(true)
  })
})

describe('rake lengths', () => {
  it('are about 270 m and 335 m', () => {
    expect(rakeLengthM(12)).toBeGreaterThan(260)
    expect(rakeLengthM(12)).toBeLessThan(280)
    expect(rakeLengthM(15)).toBeGreaterThan(325)
    expect(rakeLengthM(15)).toBeLessThan(345)
  })
})
