/**
 * The Timetables of the sim's day: the Services WR runs on `simClock.epochDay`
 * (app-data's `timetablesFor`, built once per kind of day). A run past midnight
 * belongs to the day it set out, as the sim clock's time runs on past 24 h.
 *
 * A day not built yet is built in a worker (`src/scene/scene-worker.ts`): it takes
 * seconds, which on the main thread froze the page as it loaded. Until it
 * arrives the last day built stands in, or none at first (no trains yet, the
 * loading board still up: `loading.owe('timetable')`).
 */
import type { SceneJob } from './scene-worker'
import { useEffect, useState } from 'react'
import { dayKeyFor, hasDay, keepDay, timetablesFor } from '../app-data'
import { loading } from '../loading/progress'
import { dayFromData, type TimetableData } from '../sim/leg-spec'
import type { Timetable } from '../sim/simulate'
import { simClock } from './sim-clock'

const NONE: Timetable[] = []
let last: Timetable[] = NONE
/** The kinds of day asked of a worker. */
const asked = new Set<string>()
/** How many are being built now. */
let building = 0

function build(epochDay: number) {
  const key = dayKeyFor(epochDay)
  if (asked.has(key)) return
  asked.add(key)
  loading.owe('timetable', ++building)
  const done = () => loading.owe('timetable', --building)
  // Built here instead if no worker can (an old browser): slower, but the same day.
  const here = () => {
    keepDay(key, timetablesFor(epochDay))
    done()
  }
  if (typeof Worker === 'undefined') return here()
  const worker = new Worker(new URL('./scene-worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<{ key: string; day: TimetableData[] }>) => {
    keepDay(e.data.key, dayFromData(e.data.day))
    worker.terminate()
    done()
  }
  worker.onerror = () => {
    worker.terminate()
    here()
  }
  worker.postMessage({ kind: 'day', epochDay } satisfies SceneJob)
}

/** The sim day's Timetables, for code that reads them now (a frame, a poll). */
export function dayTimetables(): Timetable[] {
  const day = simClock.epochDay
  if (hasDay(day)) return (last = timetablesFor(day))
  build(day)
  return last
}

/** The sim day's Timetables, re-rendering when the day's change (the date set, the clock synced, or a day built). */
export function useDayTimetables(): Timetable[] {
  const [tts, setTts] = useState(dayTimetables)
  useEffect(() => {
    const id = setInterval(() => setTts(dayTimetables()), 1000)
    return () => clearInterval(id)
  }, [])
  return tts
}
