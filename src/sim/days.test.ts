import { describe, expect, it } from 'vitest'
import { formatSimTime, istEpochDay, istSecondsSinceMidnight } from './clock'
import { dateOf } from './days'
import { dayKind } from './running-days'
import { dayOfYear } from './sun'
import { isHoliday } from '../data/holidays'

// 2026-12-29 is day 20816 since 1970, a Tuesday.
const DAY = 20816

describe('dates', () => {
  it('reads a calendar date off the day count', () => {
    expect(dateOf(DAY).format('YYYY-MM-DD dddd')).toBe('2026-12-29 Tuesday')
    expect(dateOf(0).format('YYYY-MM-DD dddd')).toBe('1970-01-01 Thursday')
  })

  it('tells the timetable what kind of day it is', () => {
    expect(dayKind(DAY, isHoliday)).toEqual({ saturday: false, sunday: false, holiday: false })
    expect(dayKind(DAY - 2, isHoliday).sunday).toBe(true)
    expect(dayKind(DAY - 3, isHoliday).saturday).toBe(true)
    expect(isHoliday(DAY - 4)).toBe(true) // Christmas
  })

  it('counts the days of the year, leap years too', () => {
    expect(dayOfYear(DAY)).toBe(363)
    expect(dayOfYear(dateOf(DAY).year(2028).month(11).date(31).diff(dateOf(0), 'day'))).toBe(366)
  })

  it('reads IST off the real clock, past midnight UTC and before it', () => {
    // 2026-12-29 18:29:59 UTC is 23:59:59 IST; a second later it is the next IST day.
    const ms = Date.UTC(2026, 11, 29, 18, 29, 59)
    expect(istEpochDay(ms)).toBe(DAY)
    expect(istSecondsSinceMidnight(ms)).toBe(86399)
    expect(istEpochDay(ms + 1000)).toBe(DAY + 1)
    expect(istSecondsSinceMidnight(ms + 1000)).toBe(0)
  })

  it('shows the time as the clocks do', () => {
    expect(formatSimTime(8.5 * 3600)).toBe('08:30')
    expect(formatSimTime(86399)).toBe('23:59')
    expect(formatSimTime(-60)).toBe('23:59')
  })
})
