/**
 * Data shared by the scene and the HTML overlay: the baked network, the
 * expanded service day, and the camera-focus state shape.
 */
import westernJson from './data/western.json'
import westernTracksJson from './data/western-tracks.json'
import realTimetableJson from './data/western-real-timetable.json'
import type { NetworkData } from './data/network-types'
import type { TrackLayout } from './data/track-layout'
import { buildCueStream, type Cue } from './sim/cues'
import { syntheticScheduler } from './sim/scheduler'
import { faceTracksByStation } from './sim/platforms'
import { buildTimetable, type Timetable } from './sim/simulate'
import { buildRealDay, type RealService } from './sim/turnback'
import { planLineSwitches } from './sim/line-switch'
import { terminiOf } from './sim/terminal-roads'
import { TERMINAL_ROADS } from './data/terminal-roads'
import { isHoliday } from './data/holidays'
import { dayKey, dayKind, servicesOn } from './sim/running-days'

export const network = westernJson as NetworkData
/** Where each Track really is along the Route (`pnpm bake:tracks`, #51). */
// JSON imports widen the yard roads' [lon, lat] pairs to number[]; the bake writes pairs.
export const trackLayout = westernTracksJson as unknown as TrackLayout

// Real Western Railway Public Time Tables cover every slow/fast/AC local
// (src/data/western-real-timetable.json — see CLAUDE.md for the bake
// pipeline). They don't cover long-distance mail/express services — real
// suburban PTTs never carry those — so the synthetic scheduler still
// supplies the occasional nonstop express on the 5th/6th lines per the v1
// spec; everything else now runs on real, authoritative timetables.
// Each terminating Rake turned round onto the run it works next (src/sim/turnback.ts),
// where the real rails take it across: a turnback path was baked (pnpm bake:tracks).
const turns = new Set((trackLayout.turnbacks ?? []).map((t) => `${t.station}:${t.from}:${t.to}:${t.cars}`))
const realServices = (realTimetableJson as { services: RealService[] }).services
const termini = terminiOf(TERMINAL_ROADS, trackLayout.roads ?? [])
const buildDay = (services: RealService[]): Timetable[] =>
  buildRealDay(network, services, (station, from, to, cars) => turns.has(`${station}:${from}:${to}:${cars}`), termini)
const syntheticExpresses: Timetable[] = syntheticScheduler(network)
  .filter((def) => def.serviceType === 'express')
  .map((def) => buildTimetable(network, def))

// Where a later train would catch an earlier one on its Line out on the open
// line, one of them crosses over to the other Line of its direction for that
// stretch (src/sim/line-switch.ts, #205).
function crossedOver(day: Timetable[]): Timetable[] {
  const switches = planLineSwitches(network, day, trackLayout.transfers ?? [])
  return day.map((tt) => {
    const own = switches.get(tt.def.id)
    return own ? { ...tt, switches: own } : tt
  })
}

/**
 * Every Service of every day at once: for what is the same whichever day it
 * is (the platform faces, the stop marks), never for running trains, since a
 * Sunday's stand-ins would run beside the trains they stand in for.
 */
export const allTimetables: Timetable[] = [...buildDay(realServices), ...syntheticExpresses]

/**
 * The Timetables of the day `epochDay` (days since 1970, IST): the Services
 * WR runs that day (src/sim/running-days.ts, the PTT's marks and
 * src/data/holidays.ts), each Rake turned round as it can. Built once per kind
 * of day (weekday, Saturday, Sunday, holiday) and kept.
 */
const byKind = new Map<string, Timetable[]>()
export function timetablesFor(epochDay: number): Timetable[] {
  const kind = dayKind(epochDay, isHoliday)
  const key = dayKey(kind)
  let out = byKind.get(key)
  if (!out) byKind.set(key, (out = crossedOver([...buildDay(servicesOn(realServices, kind)), ...syntheticExpresses])))
  return out
}

/**
 * Which Tracks each Station has a Platform Face beside, derived from the
 * Section's Track count and the Services that actually Halt there — never
 * baked, see docs/adr/0001-platform-faces-derived-not-baked.md.
 */
export const faceTracks = faceTracksByStation(
  network,
  allTimetables.map((tt) => ({
    lineId: tt.def.lineId,
    stopIds: tt.stops.map((s) => s.id),
  })),
)

/**
 * How the camera rides a followed service. Chase keeps the whole rake in
 * frame from behind; orbit circles it under the viewer's hand; side keeps pace alongside at coach height; the
 * windows look out from a seat on the left or right of the direction of
 * travel; cab is the driver's eye in the leading cab; lineside plants the
 * camera by the track ahead and lets the train come past it.
 */
export type FollowView = 'chase' | 'orbit' | 'side' | 'window-left' | 'window-right' | 'cab' | 'lineside'

/** The views in the order the menu shows them and the C key cycles them. */
export const FOLLOW_VIEWS: { id: FollowView; label: string }[] = [
  { id: 'chase', label: 'Chase' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'side', label: 'Side' },
  { id: 'window-left', label: 'Window L' },
  { id: 'window-right', label: 'Window R' },
  { id: 'cab', label: 'Cab' },
  { id: 'lineside', label: 'Lineside' },
]

export type Focus =
  | { mode: 'free' }
  | { mode: 'follow'; trainId: string; view?: FollowView }
  | { mode: 'station'; stationId: string }

/**
 * Every Cue the service day calls for, built on first use rather than at
 * module load: expanding ~1,350 Services into ~137,000 Cues costs about
 * 130 ms, and nothing needs it until there is a sound to play. Time to first
 * frame stays exactly as it was.
 */
const cues = new Map<Timetable[], Cue[]>()
export function cueStream(timetables: Timetable[]): Cue[] {
  let out = cues.get(timetables)
  if (!out) cues.set(timetables, (out = buildCueStream(network, timetables)))
  return out
}
