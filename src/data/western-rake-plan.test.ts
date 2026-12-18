import { describe, expect, it } from 'vitest'
import plan from './western-rake-plan.json'

type CoachType = 'A' | 'B' | 'C'
interface Coach {
  type: CoachType
  south: string[]
  north: string[]
}
const plans = plan.plans as Record<string, Coach[]>
const holds = (c: Coach, kind: string) => [...c.south, ...c.north].includes(kind)

describe.each(Object.entries(plans))('the %s-coach Western Rake', (length, coaches) => {
  it('is whole three-Coach Units, with a cab Coach at each end', () => {
    expect(coaches).toHaveLength(Number(length))
    expect(coaches.length % 3).toBe(0)
    expect(coaches[0].type).toBe('C')
    expect(coaches.at(-1)?.type).toBe('C')
  })

  it('runs C B A from Churchgate in every Unit but the Virar-end one, which is turned round', () => {
    const units = Array.from({ length: coaches.length / 3 }, (_, u) => coaches.slice(3 * u, 3 * u + 3).map((c) => c.type).join(''))
    expect(units.slice(0, -1).every((u) => u === 'CBA')).toBe(true)
    expect(units.at(-1)).toBe('ABC')
  })

  it('keeps luggage and divyangjan in cab Coaches, and first class in trailers', () => {
    for (const c of coaches) {
      if (holds(c, 'luggage') || holds(c, 'divyangjan')) expect(c.type).toBe('C')
      if (holds(c, 'first') || holds(c, 'ladies-first')) expect(c.type).toBe('A')
    }
  })

  it('always gives first class the Virar half of its Coach', () => {
    for (const c of coaches.filter((c) => holds(c, 'first'))) expect(c.north).toEqual(['first'])
  })

  it('gives ladies first class the Churchgate half of the ladies Coach (clip 19: 5026A)', () => {
    for (const c of coaches.filter((c) => holds(c, 'ladies-first'))) {
      expect(c.south).toEqual(['ladies-first'])
      expect(c.north).toEqual(['ladies-second'])
    }
  })

  it('seats senior citizens at the Churchgate-side door of their half', () => {
    for (const c of coaches) for (const half of [c.south, c.north]) if (half.includes('senior')) expect(half[0]).toBe('senior')
  })

  it('puts divyangjan and luggage at opposite ends of a cab Coach, with ladies between', () => {
    for (const c of coaches.filter((c) => holds(c, 'divyangjan') && holds(c, 'luggage'))) {
      expect([...c.south, ...c.north]).toEqual(['divyangjan', 'ladies-second', 'ladies-second', 'luggage'])
    }
  })

  it('gives ladies one door of the turned motor Coach, at its Churchgate end, and general the other two', () => {
    expect(coaches.at(-2)).toMatchObject({ type: 'B', south: ['ladies-second', 'general'], north: ['general'] })
  })

  it('couples every inner C, which has no cab, to the trailer of the Unit before it', () => {
    coaches.forEach((c, i) => {
      if (c.type !== 'C') return
      const turned = i >= coaches.length - 3
      const faced = coaches[turned ? i + 1 : i - 1]   // the cab is at the Churchgate end, or Virar if turned
      if (faced) expect(faced.type).toBe('A')
    })
  })

  it('names only known Compartment kinds', () => {
    for (const c of coaches) for (const k of [...c.south, ...c.north]) expect(Object.keys(plan.kinds)).toContain(k)
  })
})

describe('the 15-coach Western Rake', () => {
  const coaches = plans['15']
  it('gives ladies the Churchgate-end cab Coach whole', () => {
    expect([...coaches[0].south, ...coaches[0].north].every((k) => k === 'ladies-second')).toBe(true)
  })
  it('has luggage in three Coaches and divyangjan in three', () => {
    expect(coaches.filter((c) => holds(c, 'luggage'))).toHaveLength(3)
    expect(coaches.filter((c) => holds(c, 'divyangjan'))).toHaveLength(3)
  })
})

describe('the 12-coach Western Rake', () => {
  const coaches = plans['12']
  it('has a luggage compartment behind both end cabs', () => {
    expect(holds(coaches[0], 'luggage')).toBe(true)
    expect(holds(coaches[11], 'luggage')).toBe(true)
  })
  it('seats senior citizens and divyangjan in two cab Coaches each', () => {
    expect(coaches.filter((c) => holds(c, 'senior'))).toHaveLength(2)
    expect(coaches.filter((c) => holds(c, 'divyangjan'))).toHaveLength(2)
  })
})
