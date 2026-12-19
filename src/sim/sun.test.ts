import { describe, expect, it } from 'vitest'
import { istEpochDay } from './clock'
import { moonAt, solarNoon, sunAt, sunCrossing } from './sun'

const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 86_400_000
const hm = (h: number) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`
/** Sunrise and sunset are when the sun's upper edge meets the horizon, refraction lifting it: centre at −0.833°. */
const HORIZON = -0.833

describe('the sun over Mumbai', () => {
  // Published times for Mumbai (timeanddate.com), within the few minutes the Route's length spans.
  it.each([
    ['mid January', day(2026, 1, 15), 7 + 14 / 60, 18 + 20 / 60],
    ['midsummer', day(2026, 6, 21), 6 + 2 / 60, 19 + 18 / 60],
    ['the October equinox', day(2026, 9, 23), 6 + 28 / 60, 18 + 34 / 60],
  ])('rises and sets on time in %s', (_, d, rise, set) => {
    const r = sunCrossing(d, HORIZON, true)!
    const s = sunCrossing(d, HORIZON, false)!
    expect(Math.abs(r - rise) * 60, `rise ${hm(r)}`).toBeLessThan(6)
    expect(Math.abs(s - set) * 60, `set ${hm(s)}`).toBeLessThan(6)
  })

  it('stands at 90° less the gap between latitude and declination at solar noon', () => {
    expect(sunAt(day(2026, 6, 21), solarNoon(day(2026, 6, 21))).elevationDeg).toBeCloseTo(90 - (23.44 - 19.25), 0)
    expect(sunAt(day(2026, 12, 21), solarNoon(day(2026, 12, 21))).elevationDeg).toBeCloseTo(90 - (19.25 + 23.44), 0)
  })

  it('rises in the east, stands south at noon in winter, sets over the sea in the west', () => {
    const d = day(2026, 1, 15)
    expect(sunAt(d, 7.5).azimuthDeg).toBeGreaterThan(100)
    expect(sunAt(d, 7.5).azimuthDeg).toBeLessThan(125)
    expect(sunAt(d, solarNoon(d)).azimuthDeg).toBeCloseTo(180, 0)
    expect(sunAt(d, 18).azimuthDeg).toBeGreaterThan(235)
    expect(sunAt(d, 18).azimuthDeg).toBeLessThan(260)
  })

  it('is well below the horizon at midnight', () => {
    expect(sunAt(day(2026, 6, 21), 0).elevationDeg).toBeLessThan(-40)
  })
})

describe('the moon', () => {
  it('is full on 3 January 2026 and new on 18 January 2026', () => {
    expect(moonAt(day(2026, 1, 3), 15.5).illuminated).toBeGreaterThan(0.97)
    expect(moonAt(day(2026, 1, 18), 23).illuminated).toBeLessThan(0.03)
  })

  it('stands high near midnight when full, and sets with the sun when new', () => {
    expect(moonAt(day(2026, 1, 3), 0.5).elevationDeg).toBeGreaterThan(55)
    const d = day(2026, 1, 18)
    expect(Math.abs(moonAt(d, 13).azimuthDeg - sunAt(d, 13).azimuthDeg)).toBeLessThan(15)
  })
})

describe('the IST calendar day', () => {
  it('turns at midnight IST, not UTC', () => {
    // 2026-01-14 19:00 UTC is 00:30 on the 15th in Mumbai.
    expect(istEpochDay(Date.UTC(2026, 0, 14, 19, 0))).toBe(day(2026, 1, 15))
  })
})
