import { describe, expect, it } from 'vitest'
import realTimetableJson from '../data/western-real-timetable.json'
import { isHoliday } from '../data/holidays'
import { dayKey, dayKind, servicesOn } from './running-days'
import type { RealService } from './turnback'

const services = (realTimetableJson as { services: RealService[] }).services
// Days since 1970 (IST) of a week in December 2026.
const FRI_25 = 20812 // Christmas
const SAT_26 = 20813
const SUN_27 = 20814
const MON_28 = 20815
const on = (day: number) => servicesOn(services, dayKind(day, isHoliday))
const ids = (day: number) => new Set(on(day).map((s) => s.id))

describe('the days a train runs', () => {
  it('knows the day of the week and the public holidays', () => {
    expect(dayKey(dayKind(MON_28, isHoliday))).toBe('weekday')
    expect(dayKey(dayKind(SAT_26, isHoliday))).toBe('sat')
    expect(dayKey(dayKind(SUN_27, isHoliday))).toBe('sun')
    expect(dayKey(dayKind(FRI_25, isHoliday))).toBe('hol')
  })

  it('runs fewer trains on a Sunday than on a weekday, and a Saturday the weekday\u2019s', () => {
    expect(on(SUN_27).length).toBeLessThan(on(MON_28).length - 150)
    expect(on(SAT_26).length).toBe(on(MON_28).length)
  })

  it('runs the Sundays-and-holidays stand-ins only then', () => {
    expect(ids(MON_28).has('90047')).toBe(false)
    expect(ids(SUN_27).has('90047')).toBe(true)
    expect(ids(FRI_25).has('90047')).toBe(true)
  })

  it('on a weekday holiday runs the trains marked not on Sundays only, but not those not on holidays', () => {
    const notSunday = services.filter((s) => s.days?.notOn?.join() === 'sunday')
    const notHoliday = services.filter((s) => s.days?.notOn?.includes('holiday'))
    expect(notSunday.length).toBeGreaterThan(100)
    expect(notHoliday.length).toBeGreaterThan(10)
    expect(notSunday.every((s) => ids(FRI_25).has(s.id))).toBe(true)
    expect(notHoliday.some((s) => ids(FRI_25).has(s.id))).toBe(false)
  })

  it('works some AC services with a plain Rake at the weekend, typed by their Line', () => {
    const ac = (day: number) => on(day).filter((s) => s.serviceType === 'ac').length
    expect(ac(SAT_26)).toBeLessThan(ac(MON_28) - 20)
    const plain = on(SAT_26).find((s) => s.days?.plainOn)!
    expect(['slow', 'fast']).toContain(plain.serviceType)
    expect(services.find((s) => s.id === plain.id)!.serviceType).toBe('ac')
  })
})
