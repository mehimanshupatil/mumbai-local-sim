import { useState } from 'react'
import type { WeatherChoice } from './sim/weather'
import { weatherState } from './scene/weather-state'

const NEXT: Record<WeatherChoice, WeatherChoice> = { auto: 'sunny', sunny: 'rain', rain: 'auto' }
const LABEL: Record<WeatherChoice, string> = { auto: 'Season', sunny: '☀︎', rain: '☂︎' }
const TITLE: Record<WeatherChoice, string> = {
  auto: "The season's weather: rain June to September. Click for sun.",
  sunny: 'Sunny. Click for rain.',
  rain: "Monsoon rain. Click for the season's weather.",
}

/** Beside the clock: the season's weather, or sun, or rain. */
export function WeatherToggle() {
  const [choice, setChoice] = useState(weatherState.choice)
  return (
    <button
      className={choice === 'auto' ? 'speed-btn' : 'speed-btn active'}
      title={TITLE[choice]}
      aria-label={`Weather: ${choice === 'auto' ? 'season' : choice}`}
      onClick={() => {
        weatherState.choice = NEXT[choice]
        setChoice(weatherState.choice)
      }}
    >
      {LABEL[choice]}
    </button>
  )
}
