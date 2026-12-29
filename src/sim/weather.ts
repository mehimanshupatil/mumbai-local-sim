/**
 * Mumbai's two weathers everyone knows (#75): the monsoon, June to
 * September, and the dry, sunny rest of the year. Pure: the season from the
 * calendar day, and the switch the UI sets.
 */
import { dayOfYear } from './sun'

export type Weather = 'sunny' | 'rain'
/** What the UI asks for: the season's weather, or one of the two. */
export type WeatherChoice = 'auto' | Weather

/** 1 June to 30 September, by day of the year (leap years a day out, which no one will see). */
const MONSOON = { from: 152, to: 273 }

/** The season's weather on a day (days since 1970-01-01, IST). */
export function seasonalWeather(epochDay: number): Weather {
  const d = dayOfYear(epochDay)
  return d >= MONSOON.from && d <= MONSOON.to ? 'rain' : 'sunny'
}

/**
 * Mumbai's four seasons, as they look: winter's dry, hazy months (smog and
 * dust low over the city), the hot bright summer before the rains, the
 * monsoon, and the clear green weeks after it.
 */
export type Season = 'winter' | 'summer' | 'monsoon' | 'postMonsoon'

/** By day of the year: March to May summer, June to September the monsoon, October and November after it. */
export function seasonOf(epochDay: number): Season {
  const d = dayOfYear(epochDay)
  if (d >= MONSOON.from && d <= MONSOON.to) return 'monsoon'
  if (d >= 60 && d < MONSOON.from) return 'summer'
  if (d > MONSOON.to && d < 335) return 'postMonsoon'
  return 'winter'
}

export function resolveWeather(choice: WeatherChoice, epochDay: number): Weather {
  return choice === 'auto' ? seasonalWeather(epochDay) : choice
}
