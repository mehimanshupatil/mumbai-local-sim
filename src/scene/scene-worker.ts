/**
 * The scene's work done off the page's thread, one module for every job so the
 * browser fetches it once (it carries the baked network either way):
 * - `day`: a day's Timetables (block working, turnbacks, terminal roads), which
 *   on the main thread froze the page as it loaded; `day-timetables.ts` asks,
 *   and gets each leg back as what it was made from (`leg-spec.ts`);
 * - `lineside`: the lineside equipment placed (`lineside-placement.ts` asks).
 */
import { dayKeyFor, timetablesFor } from '../app-data'
import { dayToData } from '../sim/leg-spec'
import { placeLineside, type LinesideAsk } from './lineside-placement'

export type SceneJob = { kind: 'day'; epochDay: number } | { kind: 'lineside'; ask: LinesideAsk }

self.onmessage = (e: MessageEvent<SceneJob>) => {
  const job = e.data
  if (job.kind === 'day') self.postMessage({ key: dayKeyFor(job.epochDay), day: dayToData(timetablesFor(job.epochDay)) })
  else
    placeLineside(job.ask).then(
      (equipment) => self.postMessage({ equipment }),
      (err) => self.postMessage({ error: String(err) }),
    )
}
