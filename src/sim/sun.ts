/**
 * Where the sun and moon stand over Mumbai: elevation and azimuth from the
 * calendar day and the IST clock (NOAA's solar position equations, good to
 * a fraction of a degree; the moon from its mean phase, good to a few).
 * Pure: the render layer lights the scene from it (src/scene/daylight.ts).
 */

import { clamp } from 'es-toolkit'
import * as SunCalc from 'suncalc'
import { dateOf, IST_OFFSET_MIN, istSecondsAt } from './days'

/** Churchgate–Dahanu's middle, near enough for the whole Route. */
export const MUMBAI = { latDeg: 19.25, lonDeg: 72.85, utcOffsetH: 5.5 }

const RAD = Math.PI / 180

export interface SkyBody {
  /** Degrees above the horizon (negative below). */
  elevationDeg: number
  /** Degrees clockwise from north. */
  azimuthDeg: number
}

/** Day of the year, 1 on 1 January, for a day counted from 1970-01-01. */
export function dayOfYear(epochDay: number): number {
  return dateOf(epochDay).dayOfYear()
}

/** Elevation and azimuth of a body at a declination and hour angle, seen from Mumbai. */
function place(declRad: number, hourAngleRad: number): SkyBody {
  const lat = MUMBAI.latDeg * RAD
  const sinEl = Math.sin(lat) * Math.sin(declRad) + Math.cos(lat) * Math.cos(declRad) * Math.cos(hourAngleRad)
  const az = Math.atan2(Math.sin(hourAngleRad), Math.cos(hourAngleRad) * Math.sin(lat) - Math.tan(declRad) * Math.cos(lat)) + Math.PI
  return { elevationDeg: Math.asin(clamp(sinEl, -1, 1)) / RAD, azimuthDeg: ((az / RAD) % 360 + 360) % 360 }
}

/** The sun's declination (radians) and equation of time (minutes) on a day, at an IST hour. */
function solar(epochDay: number, hour: number) {
  const g = ((2 * Math.PI) / 365) * (dayOfYear(epochDay) - 1 + (hour - MUMBAI.utcOffsetH - 12) / 24)
  const eqtMin =
    229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g))
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g)
  // True solar time, minutes; the hour angle is 0 at solar noon.
  const tst = hour * 60 + eqtMin + 4 * MUMBAI.lonDeg - 60 * MUMBAI.utcOffsetH
  return { decl, hourAngle: (tst / 4 - 180) * RAD }
}

/** The sun over Mumbai on a day (days since 1970-01-01, IST) at an IST hour (0–24). */
export function sunAt(epochDay: number, hour: number): SkyBody {
  const { decl, hourAngle } = solar(epochDay, hour)
  return place(decl, hourAngle)
}

/** A known new moon, 2000-01-06 18:14 UTC, in days since 1970-01-01; and the synodic month. */
const NEW_MOON_DAY = 10_962.76
const SYNODIC_DAYS = 29.530588

/**
 * The moon over Mumbai: its age through the month sets how far it trails the
 * sun (its phase angle), and so its hour angle, and its declination is the
 * ecliptic's at the sun's longitude plus that angle (its 5° tilt ignored).
 */
export function moonAt(epochDay: number, hour: number): SkyBody & { illuminated: number; ageDays: number } {
  const t = epochDay + (hour - MUMBAI.utcOffsetH) / 24
  const ageDays = (((t - NEW_MOON_DAY) % SYNODIC_DAYS) + SYNODIC_DAYS) % SYNODIC_DAYS
  const phase = (ageDays / SYNODIC_DAYS) * 2 * Math.PI
  const { hourAngle } = solar(epochDay, hour)
  const sunLongitude = ((2 * Math.PI) / 365.25) * (dayOfYear(epochDay) - 80)
  const decl = Math.asin(Math.sin(23.44 * RAD) * Math.sin(sunLongitude + phase))
  return { ...place(decl, hourAngle - phase), illuminated: (1 - Math.cos(phase)) / 2, ageDays }
}

/** The IST hour (fractional) the sun's centre crosses an elevation, rising or setting; null if it never does. */
export function sunCrossing(epochDay: number, elevationDeg: number, rising: boolean): number | null {
  // Bisect on the half day before or after solar noon.
  const noon = solarNoon(epochDay)
  let [a, b] = rising ? [noon - 12, noon] : [noon, noon + 12]
  const f = (h: number) => sunAt(epochDay, h).elevationDeg - elevationDeg
  if (Math.sign(f(a)) === Math.sign(f(b))) return null
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2
    if (Math.sign(f(m)) === Math.sign(f(a))) a = m
    else b = m
  }
  return (a + b) / 2
}

/** The IST hour of solar noon on a day. */
export function solarNoon(epochDay: number): number {
  let h = 12.5
  for (let i = 0; i < 3; i++) h -= solar(epochDay, h).hourAngle / RAD / 15
  return h
}

/** That day's sunrise and sunset over Mumbai, IST seconds since midnight (suncalc). */
export function sunTimes(epochDay: number): { sunrise: number; sunset: number } {
  // Noon IST that day: suncalc reads the calendar day from the instant given.
  const noon = dateOf(epochDay).add(12 * 60 - IST_OFFSET_MIN, 'minute').toDate()
  const times = SunCalc.getTimes(noon, MUMBAI.latDeg, MUMBAI.lonDeg)
  // At 19° N the sun rises and sets every day of the year.
  return { sunrise: istSecondsAt(times.sunrise!.getTime()), sunset: istSecondsAt(times.sunset!.getTime()) }
}
