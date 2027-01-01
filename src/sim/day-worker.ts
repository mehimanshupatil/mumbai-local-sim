/**
 * Builds a day's Timetables off the main thread: the day as run (block
 * working, turnbacks, terminal roads) takes seconds, which on the main thread
 * froze the page as it loaded. `day-timetables.ts` asks; the answer is plain
 * data, each leg as what it was made from (`leg-spec.ts`), copied back whole.
 */
import { dayKeyFor, timetablesFor } from '../app-data'
import { dayToData } from './leg-spec'

self.onmessage = (e: MessageEvent<number>) => {
  const epochDay = e.data
  self.postMessage({ key: dayKeyFor(epochDay), day: dayToData(timetablesFor(epochDay)) })
}
