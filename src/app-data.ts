/**
 * Data shared by the scene and the HTML overlay: the baked network, the
 * expanded service day, and the camera-focus state shape.
 */
import { railShares } from './sim/rail-shares'
import { lineCrossings } from './sim/line-crossings'
import westernJson from './data/western.json'
import westernTracksJson from './data/western-tracks.json'
import realTimetableJson from './data/western-real-timetable.json'
import type { NetworkData } from './data/network-types'
import type { TrackLayout } from './data/track-layout'
import { buildCueStream, type Cue } from './sim/cues'
import { syntheticScheduler } from './sim/scheduler'
import { faceTracksByStation } from './sim/platforms'
import { buildTimetable, type Timetable } from './sim/simulate'
import { buildRealDay, relinkTermini, type RealService } from './sim/turnback'
import { lineAt, planLineSwitches } from './sim/line-switch'
import { bookStretches } from './sim/stretch-lines'
import { holdAtSignals } from './sim/block-working'
import { signalChainages, type StopNose } from './sim/signal-chainages'
import stopNosesJson from './data/stop-noses.json'
import signalKit from '../public/models/signals/kit.json'
import { terminiOf } from './sim/terminal-roads'
import { placeCabs, type CabSpots } from './sim/stop-cabs'
import { rakeLengthM } from './scene/rake-coaches'
import { roadNoseM } from './scene/rake-geometry'
import type { RakeLength } from './sim/types'
import { platformGroups, roadCrossings, roadFouls, roadJoins, roadReach } from './scene/road-clearance'
import { TERMINAL_ROADS } from './data/terminal-roads'
import { isHoliday } from './data/holidays'
import { dayKey, dayKind, servicesOn } from './sim/running-days'

export const trackLayoutJson = westernTracksJson as unknown as TrackLayout
// Where the bake draws two Lines on one rail, so the sim keeps their trains apart as one Track.
export const network: NetworkData = {
  ...(westernJson as NetworkData),
  railShares: railShares(trackLayoutJson.lines, trackLayoutJson.stepM),
}
/** Where each Track really is along the Route (`pnpm bake:tracks`, #51). */
// JSON imports widen the yard roads' [lon, lat] pairs to number[]; the bake writes pairs.
export const trackLayout = trackLayoutJson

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
// A road too short for the Rake leaves its tail across a main Line's platform,
// and a train running in is on its road from its points (src/scene/road-clearance.ts).
const stationM = new Map(network.stations.map((s) => [s.id, s.chainageM]))
const termini = terminiOf(
  TERMINAL_ROADS,
  trackLayout.roads ?? [],
  (road, path) => roadFouls(trackLayout, road, path),
  (road, path) => roadReach(trackLayout, road, path, stationM.get(road.station) ?? road.noseM),
  roadCrossings(trackLayout),
)
const buildDay = (services: RealService[]): Timetable[] =>
  buildRealDay(network, services, (station, from, to, cars) => turns.has(`${station}:${from}:${to}:${cars}`), termini)
const syntheticExpresses: Timetable[] = syntheticScheduler(network)
  .filter((def) => def.serviceType === 'express')
  .map((def) => buildTimetable(network, def))

// Where a later train would catch an earlier one on its Line out on the open
// line, one of them crosses over to the other Line of its direction for that
// stretch (src/sim/line-switch.ts, #205).
function crossedOver(booked: Timetable[]): Timetable[] {
  const day = onStretches(booked)
  const switches = planLineSwitches(network, day, trackLayout.transfers ?? [])
  return day.map((tt) => {
    const own = switches.get(tt.def.id)
    return own ? { ...tt, switches: own } : tt
  })
}

// Each train on the Line it really runs on, stretch by stretch: a train booked
// fast that calls where the fast Lines have no platform runs that stretch slow
// (src/sim/stretch-lines.ts, #222).
const onStretches = (day: Timetable[]): Timetable[] => bookStretches(network, day, trackLayout.transfers ?? []).timetables

// The day as it runs: each train held at the signals wherever the one ahead is
// still in the next block (src/sim/block-working.ts, #223), then each Rake turned
// round, and onto its terminal road, as the times as run allow.
// The signals stand where the scene stands them (src/scene/signal-layout.ts):
// by each Line's stop marks, baked (pnpm bake:noses), at the kit's spacing.
const stopNoses = stopNosesJson as StopNose[]
const P = signalKit.place
export const signalling = {
  signals: signalChainages(network, stopNoses, trackLayout.lines.length, { starter: P.STARTER, home: P.HOME, block: P.BLOCK, gap: P.GAP }),
  noses: stopNoses,
  // Where each way out of a road at Borivali and Virar joins its Line, and each
  // way in leaves it: short of there a train is on none of its blocks (#247).
  roadJoins: roadJoins(trackLayout, ['borivali', 'virar']),
  // Where two Lines cross on the level, each held as a block of its own (#260):
  // out of Churchgate and at Virar. Not yet the Up slow's crossing of the Down
  // fast at Mumbai Central (one of our own rails, src/data/added-rails.ts):
  // held, it put 9 in 10 trains within 8.2 min of time rather than 6.9.
  crossings: lineCrossings(trackLayoutJson.lines, trackLayoutJson.stepM).filter((x) => Math.abs(x.atM - network.stations.find((st) => st.id === 'mumbaicentral')!.chainageM) > 1000),
  rakeLength: (cars: number) => rakeLengthM(cars as RakeLength),
}
// Lines drawn on one rail at a Station are one platform there, for the Rakes turning round on it (#205).
const platformOf = platformGroups(trackLayout, network.stations, stopNoses)
// Each train runs between where its cab stands at each halt, as Fleet draws it
// (src/sim/stop-cabs.ts, #256): held at the signals where the timetable first
// plans its roads and turns, which relinkTermini then keeps where they are
// still free on the times as run.
const noseByKey = new Map(stopNoses.map((n) => [`${n.stationId}:${n.lineId}:${n.direction}`, n.nose]))
const cabSpots: CabSpots = {
  noseOf: (station, line, dir) => noseByKey.get(`${station}:${line}:${dir}`),
  roadNose: (station, road) => roadNoseM(trackLayout, station, road),
  length: (cars) => rakeLengthM(cars as RakeLength),
}
const relink = (day: Timetable[], keepRoads = false) =>
  relinkTermini(day, (station, from, to, cars) => turns.has(`${station}:${from}:${to}:${cars}`), termini, platformOf, keepRoads)
const asRun = (day: Timetable[]): Timetable[] => {
  const first = new Map(relink(holdAtSignals(network, placeCabs(day, cabSpots, false), signalling)).map((tt) => [tt.def.id, tt]))
  // Held again on the roads and turns first planned, so most are held where they stand.
  const planned = day.map((tt) => {
    const p = first.get(tt.def.id)
    return p ? { ...tt, roads: p.roads, chain: p.chain } : tt
  })
  return placeCabs(relink(holdAtSignals(network, placeCabs(planned, cabSpots), signalling), true), cabSpots, true, true)
}

/**
 * Every Service of every day at once: for what is the same whichever day it
 * is (the platform faces, the stop marks), never for running trains, since a
 * Sunday's stand-ins would run beside the trains they stand in for.
 */
export const allTimetables: Timetable[] = onStretches([...buildDay(realServices), ...syntheticExpresses])

/**
 * The Timetables of the day `epochDay` (days since 1970, IST): the Services
 * WR runs that day (src/sim/running-days.ts, the PTT's marks and
 * src/data/holidays.ts), each Rake turned round as it can, each train held at
 * the signals wherever the one ahead is still in the next block
 * (src/sim/block-working.ts), and late from there. Built once per kind
 * of day (weekday, Saturday, Sunday, holiday) and kept.
 */
const byKind = new Map<string, Timetable[]>()
/** Which kind of day `epochDay` is: the days with one key run one timetable. */
export const dayKeyFor = (epochDay: number): string => dayKey(dayKind(epochDay, isHoliday))
/** Whether `epochDay`'s Timetables are built, so `timetablesFor` returns at once. */
export const hasDay = (epochDay: number): boolean => byKind.has(dayKeyFor(epochDay))
/** Keeps a kind of day's Timetables built elsewhere (`scene-worker.ts`). */
export const keepDay = (key: string, day: Timetable[]): void => void byKind.set(key, day)
export function timetablesFor(epochDay: number): Timetable[] {
  const kind = dayKind(epochDay, isHoliday)
  const key = dayKey(kind)
  let out = byKind.get(key)
  if (!out) byKind.set(key, (out = asRun(crossedOver([...buildDay(servicesOn(realServices, kind)), ...syntheticExpresses]))))
  return out
}

/**
 * Which Tracks each Station has a Platform Face beside, derived from the
 * Section's Track count and the Services that actually Halt there — never
 * baked, see docs/adr/0001-platform-faces-derived-not-baked.md.
 */
export const faceTracks = faceTracksByStation(
  network,
  // Each halt on the Line the train is on there.
  allTimetables.flatMap((tt) => tt.stops.map((s) => ({ lineId: lineAt(tt.def.lineId, tt.switches, s.chainageM), stopIds: [s.id] }))),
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
