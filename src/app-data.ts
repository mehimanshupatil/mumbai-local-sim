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
import { buildRealTimetable, buildTimetable, type Timetable } from './sim/simulate'
import type { ServiceType } from './sim/types'

export const network = westernJson as NetworkData
/** Where each Track really is along the Route (`pnpm bake:tracks`, #51). */
// JSON imports widen the yard roads' [lon, lat] pairs to number[]; the bake writes pairs.
export const trackLayout = westernTracksJson as unknown as TrackLayout

interface RealServiceJson {
  id: string
  serviceType: ServiceType
  direction: 'up' | 'down'
  lineId: number
  stops: { stationId: string; t: number }[]
}

// Real Western Railway Public Time Tables cover every slow/fast/AC local
// (src/data/western-real-timetable.json — see CLAUDE.md for the bake
// pipeline). They don't cover long-distance mail/express services — real
// suburban PTTs never carry those — so the synthetic scheduler still
// supplies the occasional nonstop express on the 5th/6th lines per the v1
// spec; everything else now runs on real, authoritative timetables.
const realTimetables: Timetable[] = (realTimetableJson as { services: RealServiceJson[] }).services.map(
  (svc) => buildRealTimetable(network, svc, svc.stops),
)
const syntheticExpresses: Timetable[] = syntheticScheduler(network)
  .filter((def) => def.serviceType === 'express')
  .map((def) => buildTimetable(network, def))

export const timetables: Timetable[] = [...realTimetables, ...syntheticExpresses]

/**
 * Which Tracks each Station has a Platform Face beside, derived from the
 * Section's Track count and the Services that actually Halt there — never
 * baked, see docs/adr/0001-platform-faces-derived-not-baked.md.
 */
export const faceTracks = faceTracksByStation(
  network,
  timetables.map((tt) => ({
    lineId: tt.def.lineId,
    stopIds: tt.stops.map((s) => s.id),
  })),
)

/**
 * How the camera rides a followed service. Chase keeps the whole rake in
 * frame from behind; aerial looks down on it from high above; orbit circles
 * it under the viewer's hand; side keeps pace alongside at coach height; the
 * windows look out from a seat on the left or right of the direction of
 * travel; cab is the driver's eye in the leading cab; lineside plants the
 * camera by the track ahead and lets the train come past it.
 */
export type FollowView = 'chase' | 'aerial' | 'orbit' | 'side' | 'window-left' | 'window-right' | 'cab' | 'lineside'

/** The views in the order the menu shows them and the C key cycles them. */
export const FOLLOW_VIEWS: { id: FollowView; label: string }[] = [
  { id: 'chase', label: 'Chase' },
  { id: 'aerial', label: 'Aerial' },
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
let cues: Cue[] | null = null
export function cueStream(): Cue[] {
  if (!cues) cues = buildCueStream(network, timetables)
  return cues
}
