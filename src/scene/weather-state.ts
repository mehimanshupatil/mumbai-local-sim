/**
 * The weather the UI asks for (#75): 'auto' follows the season of the sim's
 * date (src/sim/weather.ts). A mutable singleton like simClock, read by the
 * day cycle a few times a second; WeatherToggle sets it.
 */
import { resolveWeather, type Weather, type WeatherChoice } from '../sim/weather'

export const weatherState = { choice: 'auto' as WeatherChoice }

declare global {
  interface Window {
    weatherState?: typeof weatherState
  }
}
if (typeof window !== 'undefined') window.weatherState = weatherState

export const weatherNow = (epochDay: number): Weather => resolveWeather(weatherState.choice, epochDay)
