/**
 * Bake real Western Railway timetable data from the raw PDF extraction
 * (scripts/extract-timetable-pdfs.py) into committed JSON.
 *
 * Pipeline: run the Python extractor whenever WR publishes a new PTT (drop
 * the new PDFs in data/timetable/, re-run both scripts) to refresh
 * scripts/.cache/timetable-raw.json, then `pnpm bake:realtimetable` maps
 * station names to network ids, repairs known extraction noise, splits
 * round-trip diagrams (the Dahanu PTT prints a down leg then its immediate
 * return as one column), classifies each run, and validates against known
 * reality before committing.
 *
 * Usage: pnpm bake:realtimetable
 */
import { AMENDMENTS } from './timetable-amendments'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import westernJson from '../src/data/western.json'
import type { NetworkData } from '../src/data/network-types'
import type { Direction, ServiceType } from '../src/sim/types'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RAW_PATH = join(ROOT, 'scripts', '.cache', 'timetable-raw.json')
const OUT_PATH = join(ROOT, 'src', 'data', 'western-real-timetable.json')

const network = westernJson as NetworkData

interface RawStop {
  stationId: string // display name from the Python extractor, e.g. "Mumbai Central"
  timeSeconds: number
}
interface RawTrain {
  source: string
  page: number
  direction: 'down' | 'up'
  trainNumber: string
  route: string | null
  cars: number | null
  serviceHint: 'ac' | null
  stops: RawStop[]
  notes: string[]
}

export interface RealStop {
  stationId: string
  /** Seconds since midnight; departure (arrival for the final stop). */
  t: number
}
export interface RealService {
  id: string
  serviceType: ServiceType
  direction: Direction
  /** The Line this Service is booked on — see src/sim/types.ts LINE_*. */
  lineId: number
  cars: number | null
  stops: RealStop[]
  /** The days it runs, as the PTT marks them (src/sim/running-days.ts); left out, every day. */
  days?: RunningDays
}

/** A day the PTT names: Saturday, Sunday or a public holiday. */
type DayName = 'saturday' | 'sunday' | 'holiday'
interface RunningDays {
  /** Not on these days. */
  notOn?: DayName[]
  /** Only on these days. */
  onlyOn?: DayName[]
  /** An AC service run by a plain (non-AC) Rake on these days. */
  plainOn?: DayName[]
}

/**
 * A train's running days, from the marks WR prints in its column (the
 * extractor keeps them, a word at a time, in `notes`): "NOT ON SUN ONLY"
 * (not on Sundays; on holidays it runs), "NOT ON SUN & HOLIDAY", "SUN &
 * HOLIDAY" (only then: most are the Sunday stand-ins for 15-coach fasts that
 * don't run), "SUN ONLY", and on AC services "ON SAT & SUN NON AC" (a plain
 * Rake works it at the weekend). A Ladies' Special "On Sun General" runs
 * every day and is not a running-day mark.
 */
function runningDays(notes: string[], isAc: boolean): RunningDays | undefined {
  const text = ` ${notes.join(' ').toUpperCase()} `
  if (isAc && /\bSAT?\b/.test(text) && /\bSUN?\b/.test(text)) return { plainOn: ['saturday', 'sunday'] }
  if (isAc && /SUN NON AC/.test(text)) return { plainOn: ['saturday', 'sunday'] }
  const not = /\bNOT\b|\bNOS\b/.test(text)
  const holiday = /HOLIDAY/.test(text)
  if (not && (holiday || /\bSUN\b|\bONLY\b|\bNOS\b/.test(text))) return { notOn: holiday ? ['sunday', 'holiday'] : ['sunday'] }
  if (/\bSUN\b/.test(text) && holiday) return { onlyOn: ['sunday', 'holiday'] }
  if (/\bSUN ONLY\b/.test(text)) return { onlyOn: ['sunday'] }
  return undefined
}

const stationByName = new Map(network.stations.map((s) => [s.name, s]))
const stationOf = (name: string) => {
  const s = stationByName.get(name)
  if (!s) throw new Error(`unknown station in extracted data: "${name}"`)
  return s
}
const chainageOf = (name: string): number => stationOf(name).chainageM
/**
 * Split a raw stop list into maximal chainage-monotonic runs. Almost every
 * train is one run; the Dahanu PTT prints a down leg immediately followed
 * by its return leg in the same column, which shows up as one clean
 * direction reversal at the far end.
 */
interface SplitResult {
  runs: RawStop[][]
  /** Fragments too short to be a real service (e.g. a trailing reversal
   * anchor with nothing after it) — tracked so the caller can gate on an
   * unexpectedly high drop rate instead of losing them silently. */
  tooShortDropped: number
}

function splitIntoRuns(stops: RawStop[]): SplitResult {
  const runs: RawStop[][] = []
  let current: RawStop[] = []
  let dir: 1 | -1 | 0 = 0
  for (const stop of stops) {
    if (current.length === 0) {
      current.push(stop)
      continue
    }
    const prevChain = chainageOf(current[current.length - 1].stationId)
    const chain = chainageOf(stop.stationId)
    const step = chain === prevChain ? 0 : chain > prevChain ? 1 : -1
    if (step === 0) continue // duplicate row, ignore
    if (dir === 0) dir = step
    if (step !== dir) {
      runs.push(current)
      current = [current[current.length - 1], stop] // the reversal point anchors both legs
      dir = 0
      continue
    }
    current.push(stop)
  }
  if (current.length > 0) runs.push(current)
  const kept = runs.filter((r) => r.length >= 2)
  return { runs: kept, tooShortDropped: runs.length - kept.length }
}

/**
 * Repair a run into strictly increasing SimTime seconds. Two distinct
 * things happen here:
 *  - Genuine midnight crossings (a service running e.g. 23:38 -> 00:04):
 *    the PDF prints wall-clock HH:MM, which wraps to a small number: we
 *    accumulate a running +86400 offset so the stored sequence keeps
 *    increasing past 24h, matching how SimTime is used everywhere else.
 *  - Single-cell misreads from tight column spacing (~1 in 1,468 trains in
 *    the source data): a stop that still doesn't increase after the wrap
 *    correction is noise, not a schedule feature — drop it.
 * Real multi-leg reversals (the Dahanu round-trip diagrams) are already
 * split out by splitIntoRuns before this runs, so every remaining backward
 * jump here is one of the two cases above.
 */
function repairMonotonic(stops: RawStop[]): RawStop[] {
  const out: RawStop[] = [{ ...stops[0] }]
  let offset = 0
  for (let i = 1; i < stops.length; i++) {
    const last = out[out.length - 1]
    let t = stops[i].timeSeconds + offset
    if (t - last.timeSeconds < -20 * 3600) {
      offset += 86400
      t += 86400
    }
    if (t > last.timeSeconds) out.push({ stationId: stops[i].stationId, timeSeconds: t })
  }
  return out
}

/**
 * Real WR services split into two clear regimes, not a spectrum: locals
 * with a handful of incidental skips (an express Churchgate hop, the
 * frequently-skipped Ram Mandir halt — 1-8 skipped stations in the baked
 * data) and genuine fast-pattern trains (9-20 skips). "Any skip = fast"
 * would lump the former in with the latter; this counts total skipped
 * stations across the run and only calls it fast past the gap between
 * those two clusters.
 */
const FAST_SKIP_THRESHOLD = 7

function countSkippedStations(run: RawStop[]): number {
  const chains = network.stations.map((s) => s.chainageM)
  let skipped = 0
  for (let i = 1; i < run.length; i++) {
    const a = chainageOf(run[i - 1].stationId)
    const b = chainageOf(run[i].stationId)
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    skipped += chains.filter((c) => c > lo && c < hi).length
  }
  return skipped
}

/**
 * The PTT publishes times to the minute, so two services on the same line can
 * be printed at the identical station-minute — and taking that literally puts
 * them at the same second, 0 m apart, on top of each other.
 *
 * Each service is shifted by a whole number of seconds inside its own
 * published minute, the same shift at every one of its stops so legs are
 * untouched, chosen to hold it as far as possible from services already
 * placed at the same station-minute on the same line. A service nudged to
 * 09:14:20 still *shows* 09:14: the published data has 60 s granularity and
 * this resolves an ambiguity it never expressed rather than contradicting it.
 * A headway hold *would* contradict it, which is why holds are out of scope.
 *
 * Greedy and order-dependent, so services are placed in a fixed order and the
 * whole pass is deterministic: same input, byte-identical output.
 */
const MINUTE_S = 60

function deRoundWithinMinute(services: RealService[]): void {
  /** Times already claimed, by line, station and published minute. */
  const claimed = new Map<string, number[]>()
  const key = (lineId: number, stationId: string, t: number) =>
    `${lineId}:${stationId}:${Math.floor(t / MINUTE_S)}`
  const neighbours = (lineId: number, stationId: string, t: number) => {
    const minute = Math.floor(t / MINUTE_S)
    const out: number[] = []
    for (const m of [minute - 1, minute, minute + 1]) {
      const held = claimed.get(`${lineId}:${stationId}:${m}`)
      if (held) out.push(...held)
    }
    return out
  }
  for (const svc of [...services].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    let bestOffset = 0
    let bestGap = -1
    for (let offset = 0; offset < MINUTE_S; offset++) {
      let gap = Infinity
      for (const stop of svc.stops) {
        for (const other of neighbours(svc.lineId, stop.stationId, stop.t)) {
          gap = Math.min(gap, Math.abs(stop.t + offset - other))
        }
      }
      if (gap > bestGap) {
        bestGap = gap
        bestOffset = offset
      }
      if (gap === Infinity) break // nothing to avoid; the first offset will do
    }
    for (const stop of svc.stops) {
      stop.t += bestOffset
      const k = key(svc.lineId, stop.stationId, stop.t)
      const held = claimed.get(k)
      if (held) held.push(stop.t)
      else claimed.set(k, [stop.t])
    }
  }
}

/**
 * Same-line pairs that genuinely cross — one passes the other between two
 * stations they share. Separating those needs holds longer than the published
 * minute can absorb, which would move a service off its printed time, so they
 * are counted and left alone rather than resolved (see #22, #24).
 */
function countOvertakingPairs(services: RealService[]): number {
  const byLine = new Map<number, RealService[]>()
  for (const svc of services) {
    const line = byLine.get(svc.lineId)
    if (line) line.push(svc)
    else byLine.set(svc.lineId, [svc])
  }
  let overtakes = 0
  for (const line of byLine.values()) {
    for (let i = 0; i < line.length; i++) {
      const a = new Map(line[i].stops.map((s) => [s.stationId, s.t]))
      for (let j = i + 1; j < line.length; j++) {
        let sign = 0
        let crossed = false
        for (const stop of line[j].stops) {
          const t = a.get(stop.stationId)
          if (t === undefined) continue
          const next = Math.sign(t - stop.t)
          if (next === 0) continue
          if (sign !== 0 && next !== sign) {
            crossed = true
            break
          }
          sign = next
        }
        if (crossed) overtakes++
      }
    }
  }
  return overtakes
}

/**
 * A leg no train could have run: long enough to be a real gap, yet implying a
 * crawl. The 989xx short-workings carry 75-80 minute legs over 4-8 km, which
 * is the grid extraction picking a time out of an adjacent train's column
 * where the source cell is blank or dashed.
 *
 * Dropped rather than repaired — repairing means inventing a departure time
 * the PDF does not contain, and the same file already drops runs it cannot
 * read (see runsDroppedTooShort).
 */
const IMPOSSIBLE_LEG_S = 900
const IMPOSSIBLE_LEG_KMH = 15
/** Committed count. A new PTT that pushes it up should break the bake rather
 * than quietly ship trains crawling the corridor for over an hour. */
const IMPOSSIBLE_SERVICES_EXPECTED = 66

function hasImpossibleLeg(run: RawStop[]): boolean {
  for (let i = 1; i < run.length; i++) {
    const secs = run[i].timeSeconds - run[i - 1].timeSeconds
    if (secs <= IMPOSSIBLE_LEG_S) continue
    const distM = Math.abs(chainageOf(run[i].stationId) - chainageOf(run[i - 1].stationId))
    if ((distM / secs) * 3.6 < IMPOSSIBLE_LEG_KMH) return true
  }
  return false
}

/** Skips enough intermediate stations to be running as a fast. */
function isFastPattern(run: RawStop[]): boolean {
  return countSkippedStations(run) > FAST_SKIP_THRESHOLD
}

function classifyServiceType(run: RawStop[], isAc: boolean): ServiceType {
  if (isAc) return 'ac' // a livery, not a calling pattern — see lineFor
  return isFastPattern(run) ? 'fast' : 'slow'
}

// The Lines, matching src/sim/types.ts (kept independent — this bake script
// must stay decoupled from the synthetic scheduler module).
const LINE_SLOW_DOWN = 0
const LINE_SLOW_UP = 1
const LINE_FAST_DOWN = 2
const LINE_FAST_UP = 3
const LINE_HARBOUR_DOWN = 6
const LINE_HARBOUR_UP = 7

/**
 * Central Railway's Harbour trains (#205): WR's PTT prints those sharing the
 * corridor from Mahim to Goregaon, their route starting "C.R." (to CSMT, to
 * Panvel, from CSMT to Goregaon). On our Route they call only at the Harbour's
 * own platforms there, on rails of their own; their other column (toward
 * CSMT, off our Route) reads as Prabhadevi or Mumbai Central and is dropped.
 */
const HARBOUR_STATIONS = new Set(['mahimjunction', 'bandra', 'kharroad', 'santacruz', 'vileparle', 'andheri', 'jogeshwari', 'rammandir', 'goregaon'])
const isHarbourTrain = (train: RawTrain) => /^C\.R\./.test(train.route ?? '')

/**
 * Which pair of lines a service runs on. Taken from the calling pattern, not
 * from the service type: 'ac' is a livery, and a real WR AC local runs both
 * fast and slow workings. Keyed off serviceType alone, every AC service went
 * on the slow pair — including the half of them that skip as many stations as
 * a classified fast, which then sat on the same rails as the stopping trains
 * they are timetabled to overtake.
 */
function lineFor(serviceType: ServiceType, direction: Direction, run: RawStop[]): number {
  const fast = serviceType === 'fast' || isFastPattern(run)
  if (direction === 'down') return fast ? LINE_FAST_DOWN : LINE_SLOW_DOWN
  return fast ? LINE_FAST_UP : LINE_SLOW_UP
}

/**
 * The same working is printed more than once across the PTTs, in two ways.
 *
 * Identical copies: a handful of AC services appear inline in the main DN/UP
 * PTT for context and again in full in the dedicated AC PTT, with the same
 * times throughout.
 *
 * Truncated copies: the Dahanu sheet carries a run all the way to Dahanu Road
 * while the main PTT prints the same train only as far as Virar, where that
 * sheet ends. Same train number, same direction, same times at every Station
 * both list, or within a minute or two at one or two of them — one is simply
 * cut short.
 *
 * Both are one train, so the longer record wins and the shorter is dropped. A
 * record that disagrees about a time by more than COPY_SLACK_S is a different
 * working that happens to share a number (WR really does reuse them), and is kept.
 */
const COPY_SLACK_S = 120
function dedupeRawTrains(raw: RawTrain[]): RawTrain[] {
  const byWorking = new Map<string, RawTrain[]>()
  for (const train of raw) {
    const key = `${train.trainNumber}|${train.direction}`
    const group = byWorking.get(key)
    if (group) group.push(train)
    else byWorking.set(key, [train])
  }

  const out: RawTrain[] = []
  for (const group of byWorking.values()) {
    // Longest first, so a full run is always the one a truncation is tested
    // against rather than the other way round.
    const kept: RawTrain[] = []
    for (const train of [...group].sort((a, b) => b.stops.length - a.stops.length)) {
      // A copy: every stop also on a longer run kept, within COPY_SLACK_S. The same
      // train printed in two PTTs (the main one to Virar, the Dahanu Road one in
      // full) can differ by a minute at a stop or two, and baked as two it runs
      // as two Rakes on top of each other (#205). The longer run is kept, with the
      // copy's coach count where it has none.
      const original = kept.find((other) => {
        const times = new Map(other.stops.map((s) => [s.stationId, s.timeSeconds]))
        return train.stops.every((s) => {
          const t = times.get(s.stationId)
          return t !== undefined && Math.abs(t - s.timeSeconds) <= COPY_SLACK_S
        })
      })
      if (!original) kept.push(train)
      else {
        original.cars ??= train.cars
        original.notes.push(...train.notes)   // its running-day marks, printed in either
      }
    }
    out.push(...kept)
  }
  // Source order is otherwise meaningful (page order within a PTT), so restore it.
  return raw.filter((train) => out.includes(train))
}

/**
 * Lays WR's notices since the PTT over it (scripts/timetable-amendments.ts):
 * each run found by its first stop and minute and followed, piece by piece
 * of a split diagram, to the Station the notice says it ends at.
 */
function applyAmendments(services: RealService[]): void {
  const minute = (t: number) => Math.floor(t / 60)
  for (const a of AMENDMENTS) {
    const [h, m] = a.departs.split(':').map(Number)
    let run = services.find((s) => s.stops[0].stationId === a.from && minute(s.stops[0].t) === h * 60 + m)
    const pieces: RealService[] = []
    while (run && !pieces.includes(run)) {
      pieces.push(run)
      const end = run.stops[run.stops.length - 1]
      if (end.stationId === a.to) break
      const base = run.id.split('-')[0]
      run = services.find((s) => s.id.split('-')[0] === base && s.stops[0].stationId === end.stationId && minute(s.stops[0].t) === minute(end.t))
    }
    const last = pieces[pieces.length - 1]?.stops.at(-1)
    if (!last || last.stationId !== a.to) throw new Error(`amendment not found in the PTT: ${a.notice} (${a.from} ${a.departs} to ${a.to})`)
    for (const p of pieces) p.cars = a.cars
    console.log(`${a.notice}: ${pieces.map((p) => p.id).join(' + ')} now ${a.cars} cars`)
  }
}

function main() {
  const rawAll: RawTrain[] = JSON.parse(readFileSync(RAW_PATH, 'utf8'))
  const raw = dedupeRawTrains(rawAll)
  const services: RealService[] = []
  let runsFromReversal = 0
  let stopsRepaired = 0
  let totalRawStops = 0
  let runsDroppedTooShort = 0
  let runsDroppedImpossible = 0

  for (const train of raw) {
    totalRawStops += train.stops.length
    const isAc =
      train.serviceHint === 'ac' ||
      train.trainNumber.startsWith('94') ||
      train.notes.some((n) => /AIR|CONDITION/i.test(n))

    const days = runningDays(train.notes, isAc)
    const harbour = isHarbourTrain(train)
    const stops = harbour ? train.stops.filter((s) => HARBOUR_STATIONS.has(stationOf(s.stationId).id)) : train.stops
    const { runs: rawRuns, tooShortDropped } = splitIntoRuns(stops)
    runsDroppedTooShort += tooShortDropped
    if (rawRuns.length > 1) runsFromReversal += rawRuns.length - 1

    rawRuns.forEach((run, i) => {
      const before = run.length
      const repaired = repairMonotonic(run)
      stopsRepaired += before - repaired.length
      if (repaired.length < 2) {
        runsDroppedTooShort++
        return
      }
      if (hasImpossibleLeg(repaired)) {
        runsDroppedImpossible++
        return
      }

      const firstChain = chainageOf(repaired[0].stationId)
      const lastChain = chainageOf(repaired[repaired.length - 1].stationId)
      const direction: Direction = lastChain >= firstChain ? 'down' : 'up'
      const serviceType = harbour ? 'slow' : classifyServiceType(repaired, isAc)

      services.push({
        id: rawRuns.length > 1 ? `${train.trainNumber}-${i}` : train.trainNumber,
        serviceType,
        direction,
        lineId: harbour ? (direction === 'down' ? LINE_HARBOUR_DOWN : LINE_HARBOUR_UP) : lineFor(serviceType, direction, repaired),
        cars: train.cars,
        ...(days ? { days } : {}),
        // Sub-minute offsets are applied once every service is in (see
        // deRoundWithinMinute) — it needs to see them all to place them apart.
        stops: repaired.map((s) => ({
          stationId: stationOf(s.stationId).id,
          t: s.timeSeconds,
        })),
      })
    })
  }

  // A rare few train numbers cover two genuinely different real workings on
  // the same PTT (e.g. 92218 is both a 12:13 Virar-origin and a 14:47
  // Borivali-origin) — not an extraction artifact, WR really printed it
  // that way. Disambiguate rather than merge or drop either; the count is
  // logged and gated below so a sudden jump still fails loudly.
  const seenIds = new Map<string, number>()
  let idsDisambiguated = 0
  for (const svc of services) {
    const n = (seenIds.get(svc.id) ?? 0) + 1
    seenIds.set(svc.id, n)
    if (n > 1) {
      svc.id = `${svc.id}-${n}`
      idsDisambiguated++
    }
  }

  deRoundWithinMinute(services)
  const overtakingPairs = countOvertakingPairs(services)
  applyAmendments(services)

  // --- validate against known reality before committing ---
  const problems: string[] = []
  if (services.length < 1000) problems.push(`only ${services.length} services — extraction likely regressed`)
  if (idsDisambiguated > 5) {
    problems.push(`${idsDisambiguated} duplicate train numbers — expected at most a handful, check for a regression`)
  }
  const finalIdCounts = new Map<string, number>()
  for (const svc of services) finalIdCounts.set(svc.id, (finalIdCounts.get(svc.id) ?? 0) + 1)
  if ([...finalIdCounts.values()].some((n) => n > 1)) {
    problems.push('service ids still not unique after disambiguation — this is a bug in the disambiguation step')
  }
  for (const svc of services) {
    for (let i = 1; i < svc.stops.length; i++) {
      if (svc.stops[i].t <= svc.stops[i - 1].t) {
        problems.push(`${svc.id}: non-increasing time at stop ${i}`)
        break
      }
    }
  }
  const acCount = services.filter((s) => s.serviceType === 'ac').length
  if (acCount < 50) problems.push(`only ${acCount} AC services — expected 100+`)
  const stationById = new Map(network.stations.map((s) => [s.id, s]))
  const downSlowTermini = new Map<string, number>()
  for (const s of services) {
    // 'express' is unreachable from this dataset — real suburban PTTs carry
    // only EMU locals/ACs, never mainline mail/express timings — but the
    // filter stays defensive against that classification ever changing.
    if (s.direction !== 'down' || s.serviceType === 'express') continue
    const lastId = s.stops[s.stops.length - 1].stationId
    const last = stationById.get(lastId)
    if (!last) throw new Error(`service ${s.id}: unknown terminus station id "${lastId}"`)
    downSlowTermini.set(last.name, (downSlowTermini.get(last.name) ?? 0) + 1)
  }
  if ((downSlowTermini.get('Borivali') ?? 0) < (downSlowTermini.get('Andheri') ?? 0)) {
    problems.push('Borivali is not the dominant down turnback terminus — check against real WR pattern')
  }
  // Repairs and drops are expected (tight-column misreads, reversal
  // anchors) but should stay rare; a spike means the extraction or the
  // repair heuristics broke on this run of the PDFs, not the data itself.
  if (stopsRepaired / totalRawStops > 0.02) {
    problems.push(
      `repaired ${stopsRepaired}/${totalRawStops} stops (${((stopsRepaired / totalRawStops) * 100).toFixed(1)}%) — expected <2%, extraction may have regressed`,
    )
  }
  if (runsDroppedTooShort > raw.length * 0.05) {
    problems.push(`dropped ${runsDroppedTooShort} runs as too-short out of ${raw.length} trains — expected <5%`)
  }
  if (runsDroppedImpossible > IMPOSSIBLE_SERVICES_EXPECTED) {
    problems.push(
      `dropped ${runsDroppedImpossible} runs with an impossible leg, over the committed ${IMPOSSIBLE_SERVICES_EXPECTED} — ` +
        `this PTT reads worse than the last one, check the extraction before raising the threshold`,
    )
  }
  if (problems.length > 0) {
    throw new Error(`real timetable failed validation:\n  ${problems.join('\n  ')}`)
  }

  writeFileSync(
    OUT_PATH,
    JSON.stringify(
      {
        source: `Western Railway Public Time Tables, PTT 79, W.E.F. 01.09.2026; amended: ${[...new Set(AMENDMENTS.map((a) => a.notice.split(', train')[0]))].join('; ')}`,
        bakedAt: new Date().toISOString().slice(0, 10),
        services,
      },
      null,
      0,
    ),
  )
  console.log(`${services.length} services (${runsFromReversal} split from round-trip diagrams)`)
  console.log(`repaired ${stopsRepaired}/${totalRawStops} noise stops, dropped ${runsDroppedTooShort} too-short runs`)
  console.log(
    `dropped ${runsDroppedImpossible} runs with a leg over ${IMPOSSIBLE_LEG_S}s implying under ${IMPOSSIBLE_LEG_KMH} km/h`,
  )
  console.log(
    `${overtakingPairs} same-line pairs genuinely cross — left as published, they need holds longer than a minute`,
  )
  console.log(`AC: ${acCount}, down turnbacks:`, Object.fromEntries(downSlowTermini))
  console.log(`wrote ${OUT_PATH}`)
}

main()
