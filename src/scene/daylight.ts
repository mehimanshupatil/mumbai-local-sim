/**
 * Sim-clock lighting from the real sun and moon over Mumbai (src/sim/sun.ts):
 * the sun's elevation sets every colour and strength, so the light goes
 * through each part of the day in turn rather than switching. Below −12° it
 * is night, the moon the key light (brighter as it fills), never quite black
 * so the map stays readable; −12° to −4° the blue hour; to +6° sunrise or
 * sunset, warm and low; to about 20° the golden morning or evening; above it
 * day, near-white and hard at noon. The sim clock is the only time source,
 * so a 60× run sweeps the whole day visibly.
 */
import { useEffect, useRef, useState } from 'react'
import { useInterval } from '@mantine/hooks'
import { Color, MathUtils } from 'three'
import { moonAt, sunAt, type SkyBody } from '../sim/sun'
import { type Season, seasonOf, type Weather } from '../sim/weather'
import { weatherNow } from './weather-state'
import { simClock } from './sim-clock'

export type DayPhase = 'night' | 'blue hour' | 'sunrise' | 'morning' | 'day' | 'evening' | 'sunset'

export interface Daylight {
  /** 0 = full day … 1 = full night: when the lights come on (night > 0.03), stars, bloom. */
  night: number
  /** The part of the day, by the sun's elevation and whether it is rising. */
  phase: DayPhase
  sun: SkyBody
  moon: SkyBody & { illuminated: number }
  /** Direction the key light comes from, the sun's or the moon's (scaled to ~200). */
  sunPos: [number, number, number]
  /** Where the sky's sun really is, below the horizon at night (scaled to ~100). */
  skySunPos: [number, number, number]
  sunColor: string
  sunIntensity: number
  ambientColor: string
  ambientIntensity: number
  /** The horizon's colour: the background, the fog, what land and sea fade into. */
  skyColor: string
  /** The sky overhead. */
  zenithColor: string
  /** The sun's own colour, for its disc and glow: red at the horizon. */
  sunGlowColor: string
  /** Where the moon is (scaled to ~100). */
  moonPos: [number, number, number]
  weather: Weather
  /** How much thicker the haze is than on a clear day: the monsoon's short view. */
  hazeScale: number
  season: Season
  /** What the ground and leaves are multiplied by for the season (surface-weather.ts). */
  groundTint: string
  /** The final colour grade over the frame (#234): each -1 to 1, 0 leaving it as drawn. */
  grade: Grade
}

export interface Grade {
  saturation: number
  contrast: number
  brightness: number
}

/** Cubic-Hermite smoothstep from a to b (three's), shared with Terrain's urban-tint falloff. */
export const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b)

/** A colour along stops keyed by the sun's elevation (degrees), blended between them. */
function ramp(stops: [number, string][], e: number): Color {
  if (e <= stops[0][0]) return new Color(stops[0][1])
  for (let i = 1; i < stops.length; i++) {
    const [e1, c1] = stops[i]
    if (e <= e1) {
      const [e0, c0] = stops[i - 1]
      return new Color(c0).lerp(new Color(c1), smooth(e0, e1, e))
    }
  }
  return new Color(stops[stops.length - 1][1])
}

/**
 * The horizon: deep night blue, the blue hour, the pink and orange of the sun
 * at the horizon, and by day a pale, milky blue, nearly white low down, as the
 * cab ride shows Mumbai's horizon in the dry months (#cbd6e3 at the horizon
 * there, the towers a kilometre or two off washed out to nearly the same).
 */
const SKY: [number, string][] = [
  [-18, '#050d1a'],
  [-12, '#0a1830'],
  [-8, '#22325a'],
  [-4, '#5a5f92'],
  [-1, '#c48a86'],
  [1.5, '#e8956a'],
  [5, '#e2b799'],
  [12, '#cfd5d8'],
  [30, '#c3d3df'],
  [60, '#b8cfe2'],
]
/** The sun's light: red at the horizon, gold low, near-white high. */
const SUN: [number, string][] = [
  [-2, '#ff5a1f'],
  [1, '#ff7b35'],
  [4, '#ffa05a'],
  [10, '#ffc98f'],
  [20, '#ffe6c4'],
  [40, '#fff5e8'],
  [70, '#fffaf2'],
]
/** Light from the whole sky: cool at night, violet in the blue hour, peach at sunrise, warm white by day. */
const AMBIENT: [number, string][] = [
  [-18, '#4a5f88'],
  [-8, '#6470a2'],
  [-2, '#c4a2a4'],
  [3, '#f4bc8c'],
  [15, '#f4ead9'],
  [40, '#fff3e2'],
]
/** The sky overhead: near black at night, deep blue through twilight, the day's blue. */
const ZENITH: [number, string][] = [
  [-18, '#02060f'],
  [-10, '#0a1838'],
  [-4, '#2f4a86'],
  [0, '#4a6fae'],
  [8, '#3a6fb2'],
  [30, '#2c6cc0'],
]
const MOONLIGHT = '#a9c4e6'

/** A number along stops keyed by the sun's elevation, eased between them like `ramp`. */
function rampN(stops: [number, number][], e: number): number {
  if (e <= stops[0][0]) return stops[0][1]
  for (let i = 1; i < stops.length; i++) {
    const [e1, v1] = stops[i]
    if (e <= e1) {
      const [e0, v0] = stops[i - 1]
      return MathUtils.lerp(v0, v1, smooth(e0, e1, e))
    }
  }
  return stops[stops.length - 1][1]
}

/**
 * The look of each part of the day (#234), as a grade over the frame: night
 * cool and a touch flat, the blue hour clear, sunrise and sunset rich, the
 * golden hours warm, midday soft in its haze. The colours themselves come from the
 * ramps above; this only sets how much they sing.
 */
const SATURATION: [number, number][] = [
  [-14, 0.02],
  [-6, 0.1],
  [0, 0.22],
  [6, 0.22],
  [18, 0.14],
  [40, 0.05],
]
/** By day only a touch: the haze takes the edge off Mumbai's noon (the cab ride's frames are soft, not crisp). */
const CONTRAST: [number, number][] = [
  [-14, 0.06],
  [-6, 0.05],
  [0, 0.1],
  [18, 0.1],
  [40, 0.07],
]
const BRIGHTNESS: [number, number][] = [
  [-14, 0],
  [0, 0.02],
  [40, 0.01],
]

/** A unit direction (scene: +x east, +y up, +z south) toward a body, times `r`. */
function toward(b: SkyBody, r: number, minElevationDeg = -90): [number, number, number] {
  const el = Math.max(minElevationDeg, b.elevationDeg) * (Math.PI / 180)
  const az = b.azimuthDeg * (Math.PI / 180)
  return [Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r, -Math.cos(az) * Math.cos(el) * r]
}

/** A colour turned toward a grey of its own brightness, times `dim`, by `t`. */
function greyed(c: Color, t: number, dim = 1): Color {
  const l = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) * dim
  return c.lerp(new Color(l * 0.97, l, l * 1.03), t)
}
/**
 * Each season's dry-weather look: the haze over the horizon and how much of
 * it, how far the view reaches (`haze`, times a clear day's), the grade's
 * nudges at midday, the sun's strength, and the ground's tint.
 * Winter: the pale smog and dust of the dry months, the view short.
 * Summer: a hot, dusty glare, the light strong and a little bleached, the grass dry.
 * Monsoon (a day without rain): heavy humid air, everything lush.
 * After the monsoon: the clearest air of the year, the green still deep.
 */
const SEASON: Record<Season, { haze: string; hazeMix: number; view: number; saturation: number; contrast: number; brightness: number; sun: number; ground: string }> = {
  winter: { haze: '#e2dccd', hazeMix: 0.3, view: 1.3, saturation: -0.03, contrast: 1, brightness: 0, sun: 1, ground: '#f4efe2' },
  summer: { haze: '#eadab8', hazeMix: 0.32, view: 1.35, saturation: -0.05, contrast: 1.06, brightness: 0.02, sun: 1.1, ground: '#f6e7c2' },
  monsoon: { haze: '#d9ded8', hazeMix: 0.3, view: 1.6, saturation: 0.04, contrast: 0.92, brightness: 0, sun: 0.85, ground: '#dcefd2' },
  postMonsoon: { haze: '#dfe6ea', hazeMix: 0.08, view: 0.8, saturation: 0.06, contrast: 1.05, brightness: 0.01, sun: 1, ground: '#e7f3dc' },
}

/**
 * The light at an IST hour on a day (days since 1970-01-01), in a weather:
 * sunny is winter's clear light with a pale haze low down; rain is the
 * monsoon's, the sun behind low grey cloud, the light flat and dim, the
 * lights on sooner, the view short.
 */
export function computeDaylight(hour: number, epochDay: number, weather: Weather = 'sunny'): Daylight {
  const rain = weather === 'rain'
  const season = seasonOf(epochDay)
  const look = SEASON[season]
  const sun = sunAt(epochDay, hour)
  const moon = moonAt(epochDay, hour)
  const e = sun.elevationDeg
  // Lights on from a little before sunset to a little after sunrise.
  const dayness = rain ? smooth(-4, 9, e) : smooth(-7, 3, e)
  const night = 1 - dayness
  const rising = sunAt(epochDay, hour + 0.05).elevationDeg > e
  const phase: DayPhase =
    e < -12 ? 'night' : e < -4 ? 'blue hour' : e < 6 ? (rising ? 'sunrise' : 'sunset') : e < 20 ? (rising ? 'morning' : 'evening') : 'day'

  // The key light: the sun, held a few degrees up so it never lights from below
  // in twilight; at night the moon, held higher, brighter as it fills.
  const sunDir = toward(sun, 200, 4)
  const moonDir = toward(moon, 200, 20)
  const w = smooth(-6, -1, e)
  const sunPos: [number, number, number] = [0, 1, 2].map((i) => sunDir[i] * w + moonDir[i] * (1 - w)) as [number, number, number]
  const moonStrength = 0.3 + 0.35 * moon.illuminated * smooth(-5, 15, moon.elevationDeg)
  const sunColor = ramp(SUN, e).lerp(new Color(MOONLIGHT), 1 - w)
  const sky = ramp(SKY, e)
  const zenith = ramp(ZENITH, e)
  const ambient = ramp(AMBIENT, e)
  if (rain) {
    greyed(sky, 0.8, 0.9)
    greyed(zenith, 0.85, 1.25)
    greyed(ambient, 0.6)
    greyed(sunColor, 0.6)
  } else {
    sky.lerp(new Color(look.haze), look.hazeMix * smooth(3, 25, e))
  }
  const sunIntensity = 2.3 * smooth(-1, 35, e) + moonStrength * (1 - w)
  // Night is lifted well above black: a city's sky glow, so the streets and the railway read without a lamp.
  // By day less of it, so the sun models the buildings: light and shade, not one even wash.
  const ambientIntensity = 0.58 - 0.1 * smooth(5, 40, e)
    // Twilight: the sun is down but the whole sky is lit, brighter than the night's glow.
    + 0.3 * smooth(-10, -3, e) * (1 - smooth(2, 12, e))

  return {
    night,
    phase,
    sun,
    moon,
    sunPos,
    skySunPos: toward(sun, 100),
    sunColor: `#${sunColor.getHexString()}`,
    // Under rain cloud the sun gives a fraction of its light, and the sky the rest, evenly.
    sunIntensity: rain ? sunIntensity * 0.28 : sunIntensity * look.sun,
    ambientColor: `#${ambient.getHexString()}`,
    ambientIntensity: rain ? ambientIntensity * 1.2 : ambientIntensity,
    skyColor: `#${sky.getHexString()}`,
    zenithColor: `#${zenith.getHexString()}`,
    sunGlowColor: `#${ramp(SUN, e).getHexString()}`,
    moonPos: toward(moon, 100),
    weather,
    hazeScale: rain ? 3.5 : look.view,
    season,
    groundTint: rain ? SEASON.monsoon.ground : look.ground,
    // Under rain every look is muted: greyer, flatter.
    // The season's nudges count by day, fading out into twilight and night.
    grade: {
      saturation: rampN(SATURATION, e) + (rain ? -0.22 : look.saturation * dayness),
      contrast: rampN(CONTRAST, e) * (rain ? 0.4 : 1 + (look.contrast - 1) * dayness),
      brightness: rampN(BRIGHTNESS, e) + (rain ? 0 : look.brightness * dayness),
    },
  }
}

/** The calendar day and hour the sim clock stands at (it runs on past midnight). */
export function simDayAndHour(): { epochDay: number; hour: number } {
  // Mid-drag on the time of day, the light goes ahead of the trains (#234).
  const t = simClock.preview ?? simClock.t
  const days = Math.floor(t / 86_400)
  return { epochDay: simClock.epochDay + days, hour: (t - days * 86_400) / 3600 }
}

/** Daylight for the current sim time, polled a few times a second. */
export function useSimDaylight(): Daylight {
  const [light, setLight] = useState(() => {
    const { epochDay, hour } = simDayAndHour()
    return computeDaylight(hour, epochDay, weatherNow(epochDay))
  })
  const last = useRef(-1)
  // Often enough that a drag through the day looks fluid; nothing re-renders unless the light changed.
  const poll = useInterval(() => {
    const { epochDay, hour } = simDayAndHour()
    const weather = weatherNow(epochDay)
    const at = epochDay * 24 + hour + (weather === 'rain' ? 1e6 : 0)
    if (Math.abs(at - last.current) < 0.001) return
    last.current = at
    setLight(computeDaylight(hour, epochDay, weather))
  }, 100)
  useEffect(() => {
    poll.start()
    return poll.stop
  }, [])
  return light
}
