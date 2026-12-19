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

export function resolveWeather(choice: WeatherChoice, epochDay: number): Weather {
  return choice === 'auto' ? seasonalWeather(epochDay) : choice
}
