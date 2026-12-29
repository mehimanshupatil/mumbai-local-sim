/**
 * Which of the real day's Services run on a given date. WR's timetable
 * marks some trains "not on Sundays", some "not on Sundays and holidays",
 * a few "Sundays and holidays only" (stand-ins for the 15-coach fasts that
 * don't run then), and some AC services as worked by a plain Rake on
 * Saturdays and Sundays (`pnpm bake:realtimetable` reads the marks). A
 * Service carries them as `days`; this picks the day's and turns those AC
 * runs plain. A train is dated by the day it sets out, so a run past
 * midnight belongs to the day before. Pure and deterministic.
 */
import type { Direction, ServiceType } from './types'
import { LINE_FAST_DOWN, LINE_FAST_UP } from './types'

/** A day the timetable names. */
export type DayName = 'saturday' | 'sunday' | 'holiday'

export interface RunningDays {
  /** Not on these days. */
  notOn?: DayName[]
  /** Only on these days. */
  onlyOn?: DayName[]
  /** An AC service run by a plain (non-AC) Rake on these days. */
  plainOn?: DayName[]
}

/** What kind of day a date is, for the timetable. */
export interface DayKind {
  saturday: boolean
  sunday: boolean
  holiday: boolean
}

/** 1970-01-01 was a Thursday. */
const THURSDAY = 4

/** The kind of day `epochDay` (days since 1970, IST) is, `isHoliday` saying which are public holidays. */
export function dayKind(epochDay: number, isHoliday: (epochDay: number) => boolean): DayKind {
  const weekday = (((epochDay + THURSDAY) % 7) + 7) % 7 // 0 Sunday … 6 Saturday
  return { saturday: weekday === 6, sunday: weekday === 0, holiday: isHoliday(epochDay) }
}

/** A short key for a kind of day, the same for every date the timetable treats alike. */
export const dayKey = (k: DayKind) => `${k.saturday ? 'sat' : ''}${k.sunday ? 'sun' : ''}${k.holiday ? 'hol' : ''}` || 'weekday'

const isDay = (k: DayKind, names: DayName[] | undefined) => (names ?? []).some((n) => k[n])

interface Dated {
  serviceType: ServiceType
  direction: Direction
  lineId: number
  days?: RunningDays
}

/** The Services that run on a day of this kind, an AC run worked plain that day typed by its Line. */
export function servicesOn<S extends Dated>(services: S[], k: DayKind): S[] {
  const out: S[] = []
  for (const s of services) {
    const d = s.days
    if (d && (isDay(k, d.notOn) || (d.onlyOn && !isDay(k, d.onlyOn)))) continue
    out.push(d && s.serviceType === 'ac' && isDay(k, d.plainOn) ? { ...s, serviceType: s.lineId === LINE_FAST_DOWN || s.lineId === LINE_FAST_UP ? 'fast' : 'slow' } : s)
  }
  return out
}
