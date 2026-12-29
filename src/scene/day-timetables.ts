/**
 * The Timetables of the sim's day: the Services WR runs on `simClock.epochDay`
 * (app-data's `timetablesFor`, built once per kind of day). A run past midnight
 * belongs to the day it set out, as the sim clock's time runs on past 24 h.
 */
import { useEffect, useState } from 'react'
import { timetablesFor } from '../app-data'
import type { Timetable } from '../sim/simulate'
import { simClock } from './sim-clock'

/** The sim day's Timetables, for code that reads them now (a frame, a poll). */
export const dayTimetables = (): Timetable[] => timetablesFor(simClock.epochDay)

/** The sim day's Timetables, re-rendering when the day's change (the date set, or the clock synced). */
export function useDayTimetables(): Timetable[] {
  const [tts, setTts] = useState(dayTimetables)
  useEffect(() => {
    const id = setInterval(() => setTts(dayTimetables()), 1000)
    return () => clearInterval(id)
  }, [])
  return tts
}
