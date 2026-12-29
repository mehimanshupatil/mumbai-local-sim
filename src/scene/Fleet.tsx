import { lineAt } from '../sim/line-switch'
import { loading } from '../loading/progress'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TrackLayout } from '../data/track-layout'
import { useFrame } from '@react-three/fiber'
import { Color, Object3D, MathUtils } from 'three'
import type { NetworkData } from '../data/network-types'
import type { ServiceType } from '../sim/types'
import { trainStates, type Timetable } from '../sim/simulate'
import { CoachFleet } from './coach-fleet'
import { DisplayAtlas, type DisplayService } from './coach-displays'
import { LAMP_UNIFORMS, showTvSlide } from './coach-livery'
import { COACH_TYPES, type CoachModelType, loadCoachModel } from './coach-model'
import { coachSettings } from './coach-settings'
import { drawnRakes } from './drawn-rakes'
import { followedRake, publishFollowed } from './followed-rake'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { MOST_PER_RAKE, rakeCoaches, rakeLengthM } from './rake-coaches'
import {
  buildYardRoadTracks,
  trackLateralAtChainage,
  parkedNoseM,
  PLATFORM_NOSE_OFFSET_M,
  platformNoseOffsetM,
  roadForSlot,
  railPoint,
  pathLateral,
  roadNoseM,
  switchPieces,
  roadPiece,
  turnbackPiece,
  type PathPiece,
} from './rake-geometry'
import { trackForLineAt } from '../sim/lines'
import { MARKER_PX, RakeMarkers } from './rake-markers'
import { simClock } from './sim-clock'
import { stopKey } from './stop-marks'
import { buildTrainTrack, poseAt, type TrainTrack } from './track-geometry'
import { sceneFlyover } from './scene-flyover'

/** Instance capacity — plenty above the ~70 concurrent rakes at peak. */
const MAX_RAKES = 176
/**
 * Past this a Rake also wears a screen-space marker (rake-markers.ts): at
 * real scale it is a hairline from here out, and a speck soon after.
 */
const MARKER_FROM_M = 2500
/** Marker colour per Service Type: the colours the sim has always used for them. */
const MARKER_COLOR: Record<ServiceType, Color> = {
  slow: new Color('#efecf1'),
  fast: new Color('#efecf1'),
  ac: new Color('#3a7bd5'),
  express: new Color('#77302c'),
}
/** Height of a marker above the rail, about the roof. */
const MARKER_Y = 4.2


let warnedCapacity = false

/**
 * The whole fleet, posed from the sim seam every frame: every Rake is our own
 * coaches in the order the Rake Plan gives (rake-coaches.ts, ADR 0006), at real
 * scale (ADR 0005), each coach on the Track beneath it; a screen-space marker
 * keeps far Rakes visible.
 *
 * What a coach looks like lives in its model (`pnpm bake:coach`), how coaches
 * are instanced in coach-fleet.ts; this file is posing and the sim wiring.
 */
/** Further than this between press and release (px), a press on a train was a drag. */
const CLICK_SLOP_PX = 8

/** Half the distance between a coach's bogie centres (an EMU's are ~14.6 m apart). */
const BOGIE_HALF_M = 7.3
const bogieA = { x: 0, z: 0 }
const bogieB = { x: 0, z: 0 }


export function Fleet({
  network,
  layout,
  projection,
  heightfield,
  timetables,
  night,
  stopNoses,
  onSelectTrain,
}: {
  network: NetworkData
  /** Where each Track really is (`pnpm bake:tracks`). */
  layout: TrackLayout
  projection: Projection
  heightfield: Heightfield
  timetables: Timetable[]
  night: number
  /** Where the cab stops at each halt (stop-marks.ts), by stopKey; null until the platforms load. */
  stopNoses: Map<string, number> | null
  onSelectTrain: (trainId: string) => void
}) {
  const [fleet, setFleet] = useState<CoachFleet | null>(null)
  /** What each Service's destination displays read: its end station, length and type. */
  const displayOf = useMemo(() => {
    const byId = new Map(network.stations.map((s) => [s.id, s]))
    return new Map<string, DisplayService>(
      timetables.map((tt) => {
        const end = byId.get(tt.stops[tt.stops.length - 1].id)
        return [tt.def.id, { name: end?.name ?? '', nameMr: end?.nameMr ?? '', cars: tt.def.cars, serviceType: tt.def.serviceType }]
      }),
    )
  }, [network, timetables])
  /** Where each Service starts and ends: the Stations its terminal roads are at. */
  const endsOf = useMemo(() => new Map(timetables.map((tt) => [tt.def.id, { first: tt.stops[0].id, last: tt.stops[tt.stops.length - 1].id }])), [timetables])
  const displayCell = useRef(new Map<string, number>())
  useEffect(() => {
    let cancelled = false
    let made: CoachFleet | null = null
    // For the loading overlay (#225): the coaches still to come.
    loading.owe('trains', 1)
    Promise.all(COACH_TYPES.map((t) => loadCoachModel(t)))
      .finally(() => loading.owe('trains', 0))
      .then((models) => {
        if (cancelled) return
        const capacity = Object.fromEntries(COACH_TYPES.map((t) => [t, MAX_RAKES * MOST_PER_RAKE[t]]))
        const displays = new DisplayAtlas([...displayOf.values()])
        displayCell.current = new Map([...displayOf].map(([id, d]) => [id, displays.cellOf(d)]))
        made = new CoachFleet(models, capacity as Record<CoachModelType, number>, displays)
        const cab = models.find((m) => m.cabCamera)
        followedRake.cabCamera = cab?.cabCamera ?? null
        followedRake.cabFovDeg = cab?.cabFovDeg ?? followedRake.cabFovDeg
        followedRake.cabModels = new Map(models.filter((m) => m.live).map((m) => [m.type, m]))
        // Dev affordance, like window.simClock: the instanced coaches, to inspect from the console.
        if (import.meta.env.DEV) (window as unknown as { coachFleet?: CoachFleet }).coachFleet = made
        setFleet(made)
      })
      .catch((err) => console.error('coach models failed to load, trains show as markers only:', err))
    return () => {
      cancelled = true
      made?.dispose()
    }
  }, [displayOf])
  const markers = useMemo(() => new RakeMarkers(MAX_RAKES), [])
  const markerIds = useRef<string[]>([])
  const dummy = useMemo(() => new Object3D(), [])

  const centerTrack = useMemo(() => buildTrainTrack(network, projection, 0), [network, projection])
  const flyover = useMemo(() => sceneFlyover(), [])
  const yardRoads = useMemo(
    () => buildYardRoadTracks(network, projection, centerTrack, layout),
    [network, projection, centerTrack, layout],
  )
  const sections = network.sections
  const stationChainageById = useMemo(
    () => new Map(network.stations.map((s) => [s.id, s.chainageM])),
    [network],
  )
  /** The Station at a chainage, within a few metres: where a leg began. */
  const stationAt = useMemo(() => {
    const byChainage = [...network.stations].sort((a, b) => a.chainageM - b.chainageM)
    return (chainageM: number): string | undefined => {
      let best: string | undefined
      let bestD = 30
      for (const s of byChainage) {
        const d = Math.abs(s.chainageM - chainageM)
        if (d < bestD) {
          bestD = d
          best = s.id
        }
      }
      return best
    }
  }, [network])

  useFrame(({ camera, gl, size }) => {
    // Headlights burn day and night on the real stock; the night makes them read.
    LAMP_UNIFORMS.uNight.value = night
    showTvSlide(simClock.t)
    if (fleet) {
      fleet.showAds = coachSettings.showAds
      fleet.begin(camera)
    }
    followedRake.coaches.length = 0 // refilled below if the followed Rake is drawn
    // Running trains first, so a full Fleet leaves out parked Rakes, never moving ones.
    const states = trainStates(timetables, simClock.t).sort((a, b) => Number(a.parkedYardId !== null) - Number(b.parkedYardId !== null))
    if (states.length > MAX_RAKES && !warnedCapacity) {
      warnedCapacity = true
      console.warn(`Fleet: ${states.length} concurrent rakes exceed capacity ${MAX_RAKES}; truncating`)
    }
    // Where each rake will actually be drawn: on the line it is timetabled
    // on, nose shifted toward the platform edge on an approach or departure.
    const rakes = states.slice(0, MAX_RAKES).map((state) => {
      const dirSign = state.direction === 'down' ? 1 : -1
      const nextStopChainageM = stationChainageById.get(state.nextStopId) ?? state.chainageM
      const parked = state.parkedYardId !== null
      const lengthM = rakeLengthM(state.cars)
      const ends = endsOf.get(state.id)
      // Where it is drawn off its Line: out of the terminal road it leaves
      // from, or (a Rake turned round at its first stop) from where it stood on
      // the Line it came in on, across to its own (TrackLayout.turnbacks); and
      // into the terminal road it arrives at (TrackLayout.roads).
      const turned = state.turnedFrom
      const out = parked || !ends || !state.fromRoad ? null : roadPiece(layout, ends.first, state.fromRoad, 'out', state.bookedLineId, state.cars)
      const turnPiece = parked || out || !turned ? null : turnbackPiece(layout, turned.stationId, turned.lineId, state.bookedLineId, state.cars)
      const into = parked || !ends || !state.toRoad ? null : roadPiece(layout, ends.last, state.toRoad, 'in', state.bookedLineId, state.cars)
      const own = [out, turnPiece, into].filter((p): p is PathPiece => p !== null)
      // Crossing over to the other Line of its direction for a stretch (#205).
      if (!parked) own.push(...switchPieces(layout, state.id, state.bookedLineId, state.switches))
      const turn = own.length ? own : null
      const fromNose = out && ends && state.fromRoad ? roadNoseM(layout, ends.first, state.fromRoad) : null
      const toNose = into && ends && state.toRoad ? roadNoseM(layout, ends.last, state.toRoad) : null
      // Where the cab stops at the next halt and the last one: the stop marks
      // at the real platforms' ends, ahead of the Station in travel; at a
      // terminal road, its nose.
      const ahead = (stationId: string | undefined) => {
        const c = stationId ? stationChainageById.get(stationId) : undefined
        // (All ahead of the Station in travel: a stop mark's nose is by chainage.)
        if (c !== undefined && ends && stationId === ends.last && toNose !== null) return dirSign * (toNose - c)
        // Leaving a road, it stood with its nose at the road's: its new front is a Rake length back.
        if (c !== undefined && ends && stationId === ends.first && fromNose !== null) return dirSign * (fromNose + dirSign * lengthM - c)
        if (turnPiece && turned && stationId === turned.stationId) {
          // It came in the other way and stood with its nose there; its new
          // front is a Rake length back (as scripts/bake-tracks.ts has it).
          const n = stopNoses?.get(stopKey(stationId, turned.lineId, state.direction === 'down' ? 'up' : 'down')) ?? PLATFORM_NOSE_OFFSET_M
          return dirSign * (lengthM - n)
        }
        // The stop mark of the Line it is on at that halt (on a stretch, the slow one), not where it is now.
        const n = stationId && c !== undefined ? stopNoses?.get(stopKey(stationId, lineAt(state.bookedLineId, state.switches ?? undefined, c), state.direction)) : undefined
        return n === undefined ? undefined : dirSign * n
      }
      const lastStopId = stationAt(state.chainageM - dirSign * state.legDistanceM)
      // On a terminal road, it queues behind no other train: each road holds one.
      const road =
        ends && state.toRoad && state.nextStopId === ends.last
          ? `${ends.last}#${state.toRoad}`
          : ends && state.fromRoad && (state.nextStopId === ends.first || lastStopId === ends.first)
            ? `${ends.first}#${state.fromRoad}`
            : null
      return {
        state,
        dirSign,
        turn,
        road,
        lengthM,
        // Capped below, so keep the unclamped pull-up distance to hand.
        wantOffset: parked
          ? 0
          : platformNoseOffsetM(state.chainageM, nextStopChainageM, state.legDistanceM, ahead(state.nextStopId), ahead(lastStopId)),
        refOffset: 0,
      }
    })

    // The sim holds trains a block apart on the line (MIN_SEPARATION_M), but
    // that is in chainage, and pulling a rake up to the platform edge moves
    // the drawn one forward by up to ~150 m on top of it — enough to
    // eat the gap and put it inside the train ahead. A driver does not pull
    // up into an occupied platform either: the pull-up is given only as much
    // room as the train ahead leaves.
    const lines = new Map<string, typeof rakes>()
    for (const r of rakes) {
      if (r.state.parkedYardId !== null) continue
      const key = r.road ?? `${trackForLineAt(sections, r.state.lineId, r.state.chainageM, network.railShares)}:${r.state.direction}`
      const line = lines.get(key)
      if (line) line.push(r)
      else lines.set(key, [r])
    }
    for (const line of lines.values()) {
      const sign = line[0].dirSign
      line.sort((a, b) => sign * (b.state.chainageM - a.state.chainageM)) // leader first
      let aheadTail = sign * Infinity
      for (const r of line) {
        const want = r.state.chainageM + sign * r.wantOffset
        // Keep a rake length between this nose and the tail ahead of it.
        const limit = aheadTail - sign * r.lengthM
        // Held back by the train ahead, but never behind where it would stop
        // anyway (a platform ending short of its Station stops it short).
        const floor = sign * Math.min(sign * want, sign * r.state.chainageM)
        const nose = sign > 0 ? MathUtils.clamp(want, floor, limit) : Math.min(Math.max(want, limit), floor)
        r.refOffset = nose - r.state.chainageM
        aheadTail = r.state.chainageM + r.refOffset - sign * r.lengthM
      }
    }
    // For the signals: each running Rake's nose and tail as drawn.
    drawnRakes.length = 0
    for (const r of rakes) {
      if (r.state.parkedYardId !== null) continue
      const nose = r.state.chainageM + r.refOffset
      drawnRakes.push({ lineId: r.state.lineId, dir: r.dirSign as 1 | -1, nose, tail: nose - r.dirSign * r.lengthM })
    }

    markers.viewportHeightPx = size.height
    markers.sizePx = MARKER_PX * gl.getPixelRatio()
    let markerN = 0
    for (const { state, dirSign: baseDirSign, refOffset: baseRefOffset, lengthM, turn } of rakes) {
      // Parked rakes (ticket #17) pose on their own yard siding instead of
      // the Route: a fixed nose-to-tail slot, no platform or Track geometry.
      const roads = state.parkedYardId ? yardRoads.get(state.parkedYardId) : undefined
      const yardTrack = roads ? roadForSlot(roads, state.parkedSlot) : undefined
      const track: TrainTrack = yardTrack ?? centerTrack
      const dirSign = yardTrack ? 1 : baseDirSign // nose points from the junction into the yard
      const trackChainageM = yardTrack ? parkedNoseM(yardTrack, lengthM) : state.chainageM
      const refOffset = yardTrack ? 0 : baseRefOffset
      // An AC Rake is the same Plan in the AC coaches (#57), marked as an AC local is.
      const ac = state.serviceType === 'ac'
      const coaches = rakeCoaches(state.cars, ac)
      const display = displayCell.current.get(state.id) ?? 0
      const followed = state.id === followedRake.id
      if (followed) {
        followedRake.coaches.length = fleet ? coaches.length : 0
        followedRake.dirSign = dirSign
        followedRake.parked = !!yardTrack
        followedRake.speedMps = state.speedMps
        followedRake.dwelling = state.dwelling
      }
      for (let i = 0; fleet && i < coaches.length; i++) {
        const coach = coaches[i]
        const type: CoachModelType = ac ? `${coach.type}-ac` : coach.type
        // The nose is the Virar end going down, the Churchgate end coming up.
        const behindNoseM = dirSign === 1 ? lengthM - coach.originM : coach.originM
        const alongOffset = refOffset - dirSign * behindNoseM
        // A coach rides on two bogies, so it sits on its Track at both bogie
        // centres and points along the line between them. Each takes the
        // lateral of the Track beneath *it*: a rake is ~270 m long and the
        // Tracks shift sideways across a Section boundary and fan out at a
        // yard throat, so one lateral for the whole train (or one heading per
        // coach taken from the centreline) leaves it cutting the corner of its
        // own Track, a staircase of coaches each turned square to the Route.
        const rear = railPoint(layout, track, trackChainageM, alongOffset - BOGIE_HALF_M, yardTrack ? null : state.lineId, bogieA, turn)
        const front = railPoint(layout, track, trackChainageM, alongOffset + BOGIE_HALF_M, yardTrack ? null : state.lineId, bogieB, turn)
        const px = (rear.x + front.x) / 2
        const pz = (rear.z + front.z) / 2
        // On the Harbour flyover (#205) each bogie rides its own height on the ramp.
        const lineId = yardTrack ? null : state.lineId
        const liftR = flyover.line(lineId, trackChainageM + alongOffset - BOGIE_HALF_M)
        const liftF = flyover.line(lineId, trackChainageM + alongOffset + BOGIE_HALF_M)
        dummy.position.set(px, heightfield.railY(px, pz) + (liftR + liftF) / 2, pz)
        // A model's +Z (its cab end) faces Churchgate unless the coach is turned;
        // facing up the chainage, toward Virar, is atan2 of rear-to-front.
        const angle = Math.atan2(front.x - rear.x, front.z - rear.z)
        // Pitched along the ramp: its +Z end (the rear bogie's, unless turned) dips as the front climbs.
        const pitch = liftF === liftR ? 0 : Math.atan2(liftF - liftR, 2 * BOGIE_HALF_M) * (coach.turned ? -1 : 1)
        dummy.rotation.set(pitch, angle + (coach.turned ? 0 : Math.PI), 0, 'YXZ')
        dummy.updateMatrix()
        // The cab at the nose shows its headlights, the one at the tail its red lamps.
        const leads = !yardTrack && (i === 0 ? dirSign === -1 : i === coaches.length - 1 && dirSign === 1)
        fleet.place({
          type,
          matrix: dummy.matrix,
          doorStyles: coach.doorStyles,
          shutEnds: coach.shutEnds,
          lead: leads ? 1 : 0,
          ac: ac ? 1 : 0,
          display,
          rakeId: state.rakeId,
        })
        if (followed) publishFollowed(i, type, coach.turned, dummy.matrix)
      }
      // The far view: a cab marker at the middle of the rake; while following a
      // train, only its own, so the others' markers don't crowd the view.
      if (followedRake.id !== null && !followed) continue
      const mid = poseAt(track, trackChainageM, refOffset - (dirSign * lengthM) / 2)
      const midLateral = yardTrack ? 0 : turn ? pathLateral(layout, state.lineId, turn, state.chainageM) : trackLateralAtChainage(layout, state.lineId, state.chainageM)
      const mx = mid.x + -Math.cos(mid.angleRad) * midLateral
      const mz = mid.z + Math.sin(mid.angleRad) * midLateral
      const my = heightfield.railY(mx, mz) + MARKER_Y + flyover.line(yardTrack ? null : state.lineId, trackChainageM + refOffset - (dirSign * lengthM) / 2)
      if (camera.position.distanceTo(dummy.position.set(mx, my, mz)) > MARKER_FROM_M) {
        const c = MARKER_COLOR[state.serviceType]
        markers.setMarker(markerN, mx, my, mz, c.r, c.g, c.b)
        markerIds.current[markerN++] = state.id
      }
    }
    fleet?.end()
    markers.count = markerN
    markerIds.current.length = markerN
  })

  return (
    <group>
      <primitive
        object={markers}
        onClick={(e: { stopPropagation: () => void; index?: number; delta: number }) => {
          e.stopPropagation()
          if (e.delta > CLICK_SLOP_PX) return // a drag that ends on a train is not a click on it
          const id = e.index === undefined ? undefined : markerIds.current[e.index]
          if (id) onSelectTrain(id)
        }}
      />
      {fleet && (
        <primitive
          object={fleet.group}
          // Clicking any coach selects the Service that Rake is working.
          onClick={(e: { stopPropagation: () => void; object: { userData: object }; instanceId?: number; delta: number }) => {
            e.stopPropagation()
            // Looking around from inside a coach is a drag across that coach.
            if (e.delta > CLICK_SLOP_PX) return
            const id = CoachFleet.rakeAt(e.object as never, e.instanceId)
            if (id) onSelectTrain(id)
          }}
        />
      )}
    </group>
  )
}
