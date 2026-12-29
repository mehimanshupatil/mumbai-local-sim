/**
 * Dates, through dayjs. The sim counts a date as an IST calendar day since
 * 1970-01-01 (`epochDay`); this turns one into a calendar date to ask about,
 * and reads the IST day and time off the real clock. IST is UTC+05:30 all
 * year (India keeps no summer time), so a fixed offset is the whole of it.
 */
import dayjs, { type Dayjs } from 'dayjs'
import dayOfYearPlugin from 'dayjs/plugin/dayOfYear'
import durationPlugin from 'dayjs/plugin/duration'
import utc from 'dayjs/plugin/utc'

dayjs.extend(utc)
dayjs.extend(dayOfYearPlugin)
dayjs.extend(durationPlugin)

/** IST's offset from UTC, minutes. */
export const IST_OFFSET_MIN = 330

const EPOCH = dayjs.utc(0)

/** The calendar date of `epochDay`, to read its year, month, day and weekday from. */
export function dateOf(epochDay: number): Dayjs {
  return EPOCH.add(epochDay, 'day')
}

/** The IST calendar day `epochMs` (a Unix time in milliseconds) falls on, as days since 1970. */
export function istEpochDayAt(epochMs: number): number {
  const ist = dayjs.utc(epochMs).utcOffset(IST_OFFSET_MIN)
  return dayjs.utc(ist.format('YYYY-MM-DD')).diff(EPOCH, 'day')
}

/** IST wall-clock seconds since midnight at `epochMs`. */
export function istSecondsAt(epochMs: number): number {
  const ist = dayjs.utc(epochMs).utcOffset(IST_OFFSET_MIN)
  return ist.hour() * 3600 + ist.minute() * 60 + ist.second()
}

/** "HH:mm" of `seconds` into a day. */
export function formatClock(seconds: number): string {
  return dayjs.duration(Math.floor(seconds / 60) * 60, 'seconds').format('HH:mm')
}

export { dayjs }
