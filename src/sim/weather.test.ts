import { describe, expect, it } from 'vitest'
import { resolveWeather, seasonalWeather, seasonOf } from './weather'

const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 86_400_000

describe('the weather', () => {
  it('rains from June to September and is sunny the rest of the year', () => {
    expect(seasonalWeather(day(2026, 5, 31))).toBe('sunny')
    expect(seasonalWeather(day(2026, 6, 1))).toBe('rain')
    expect(seasonalWeather(day(2026, 7, 20))).toBe('rain')
    expect(seasonalWeather(day(2026, 9, 30))).toBe('rain')
    expect(seasonalWeather(day(2026, 10, 1))).toBe('sunny')
    expect(seasonalWeather(day(2026, 1, 15))).toBe('sunny')
  })

  it('follows the season on auto, and the choice otherwise', () => {
    expect(resolveWeather('auto', day(2026, 7, 20))).toBe('rain')
    expect(resolveWeather('sunny', day(2026, 7, 20))).toBe('sunny')
    expect(resolveWeather('rain', day(2026, 1, 15))).toBe('rain')
  })

  it('names the season by month: winter Dec–Feb, summer Mar–May, the monsoon Jun–Sep, after it Oct–Nov', () => {
    expect([1, 2, 3, 5, 6, 9, 10, 11, 12].map((m) => seasonOf(day(2026, m, 15)))).toEqual([
      'winter', 'winter', 'summer', 'summer', 'monsoon', 'monsoon', 'postMonsoon', 'postMonsoon', 'winter',
    ])
    expect(seasonOf(day(2026, 3, 1))).toBe('summer')
    expect(seasonOf(day(2026, 12, 1))).toBe('winter')
  })
})
