import { useEffect, useMemo, useRef } from 'react'
import { useReducedMotion } from '@mantine/hooks'
import { sceneFlyover } from './scene-flyover'
import type { TrackLayout } from '../data/track-layout'
import { useFrame, useThree } from '@react-three/fiber'
import { Matrix4, MOUSE, type PerspectiveCamera, TOUCH, Vector3, MathUtils } from 'three'
import type { Focus } from '../app-data'
import type { NetworkData } from '../data/network-types'
import { trainStates, type Timetable } from '../sim/simulate'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { type FollowedCoach, followedRake } from './followed-rake'
import {
  stationCentre,
  buildYardRoadTracks,
  parkedNoseM,
  RAKE_LEN,
  roadForSlot,
  pathLateral,
  switchPieces,
} from './rake-geometry'
import { baseOf } from './coach-model'
import { simClock } from './sim-clock'
import { poseAt, type TrainTrack } from './track-geometry'
import { FLIGHT_MIN_M, planFlight } from './station-flight'
import { loading } from '../loading/progress'

/** Chase-cam geometry while the models load: behind and above the rake, whole train in frame. */
const CHASE_BACK_M = 380
const CHASE_UP_M = 130
/**
 * Chase and orbit both look at the leading coach's front bogie (its centre
 * along the cab coach, `BOGIES` in scripts/coach/layout.json, at axle height)
 * from a distance and a slant the viewer can drag and zoom: the chase from
 * behind and above, the orbit circling slowly round it on its own, picking up
 * again a few seconds after the viewer lets go.
 */
const FRONT_BOGIE_M = 8.5
const BOGIE_UP_M = 1.2
const CHASE_RIG = { yaw: 0, pitch: (20 * Math.PI) / 180, dist: 110 }
const ORBIT_RIG = { yaw: Math.PI / 2, pitch: (12 * Math.PI) / 180, dist: 45 }
/** The orbit's own turn, radians a second (once round in 50 s), and how long it waits after a drag. */
const ORBIT_RATE = (2 * Math.PI) / 50
const ORBIT_RESUME_S = 3
const RIG_DIST = [15, 600] as const
const RIG_PITCH = [(3 * Math.PI) / 180, (80 * Math.PI) / 180] as const
/** Kept at least this far above the rail, however low it is dragged. */
const RIG_CLEAR_M = 2
/** Side view: alongside the middle coach at about its window height. */
const SIDE_OUT_M = 12
const SIDE_EYE_M = 2.6
/**
 * Window views, in the coach's own frame: a seat by the window, eye at a
 * seated passenger's height above the floor (FLOOR 1.05 m in layout.json), in
 * the bay between the middle doors, looking out and a little ahead.
 */
const WINDOW_EYE = { x: 1.05, y: 2.25, z: 0.55 }
const WINDOW_LOOK = { x: 20, y: 2.0, z: 6 }
/**
 * Looking around: in the views that put the viewer somewhere (cab, windows,
 * side, lineside) a drag turns the head from where the view looks, like
 * grabbing the scene: drag right and the view turns left. As far as a head
 * turns with the shoulders, and up and down short of the vertical.
 */
const LOOK_YAW_MAX = (150 * Math.PI) / 180
const LOOK_PITCH_MAX = (70 * Math.PI) / 180
const LOOK_VIEWS = new Set(['cab', 'window-left', 'window-right', 'side', 'lineside'])
const UP = new Vector3(0, 1, 0)
/** Inside a coach the walls are within a metre: the near plane comes in to suit. */
const NEAR_INSIDE_M = 0.05
/**
 * Lineside view: the camera is planted beside the track ahead of the train
 * and holds still while the train comes past, instead of tracking it — the
 * whole point is the pass-by, and a camera that follows has no parallax and
 * so no sense of speed. Re-anchors once the rake is clear of it.
 *
 * Planted only a few hundred metres ahead: at line speed that is ~15 seconds
 * of approach, where a kilometre is most of a minute spent watching a dot.
 */
const LINESIDE_AHEAD_M = 450
/**
 * Clear of the platforms but inside the building-free strip: StationDressing
 * scatters blocks from ~(track fan + platform + 80) outward, and a camera
 * planted past that line spends the pass-by looking at the back of a
 * warehouse. Low, too — a lineside shot wants the rake going past above the
 * lens, not seen down on from office-block height.
 */
const LINESIDE_LATERAL_M = 22
const LINESIDE_UP_M = 2.5
/** Re-anchor once the rake's tail has cleared the camera by this much. */
const LINESIDE_PASSED_M = RAKE_LEN + 250
/** Station focus viewpoint. */
const STATION_UP_M = 220
const STATION_SOUTH_M = 320

const desired = new Vector3()
const lookTarget = new Vector3()
const mid = new Vector3()
const ahead = new Vector3()
const eyeMatrix = new Matrix4()
const unitScale = new Vector3()

/** The slice of MapControls the rig drives — keeps three-stdlib types out. */
export interface ControlsLike {
  enabled: boolean
  target: Vector3
  /** Present on MapControls; the orbit view takes them over while it lasts. */
  mouseButtons?: { LEFT?: MOUSE | null; MIDDLE?: MOUSE | null; RIGHT?: MOUSE | null }
  touches?: { ONE?: TOUCH | null; TWO?: TOUCH | null }
  zoomToCursor?: boolean
  update?: (...args: unknown[]) => unknown
}

/** The coach's travel direction along its own Z: +Z faces Churchgate unless it is turned. */
const forwardZ = (c: FollowedCoach) => (c.turned ? 1 : -1) * followedRake.dirSign
/** A point given in a coach's own frame, in the world. */
const inCoach = (c: FollowedCoach, x: number, y: number, z: number, out: Vector3) =>
  out.set(x, y, z).applyMatrix4(c.matrix)
/** The trailer nearest the middle of the Rake: a seat in it is a seat mid-train. */
function windowCoach(coaches: FollowedCoach[]): FollowedCoach {
  let best = coaches[Math.floor(coaches.length / 2)]
  let bestD = Infinity
  coaches.forEach((c, i) => {
    const d = Math.abs(i - (coaches.length - 1) / 2)
    if (baseOf(c.type) === 'A' && d < bestD) [best, bestD] = [c, d]
  })
  return best
}

/** Set a perspective camera's near plane and field of view, recomputing only on change. */
function lens(camera: PerspectiveCamera, near: number, fov: number) {
  if (camera.near === near && camera.fov === fov) return
  camera.near = near
  camera.fov = fov
  camera.updateProjectionMatrix()
}

/**
 * Drives the camera in follow/station modes with critically-damped chasing;
 * hands control back to MapControls in free mode (and around a station once
 * the fly-in lands, so the viewer can orbit the platform).
 */
export function CameraRig({
  focus,
  onFocus,
  controls,
  network,
  layout,
  projection,
  heightfield,
  timetables,
  track,
}: {
  focus: Focus
  onFocus: (f: Focus) => void
  controls: React.RefObject<ControlsLike | null>
  network: NetworkData
  /** Where each Track really is (`pnpm bake:tracks`). */
  layout: TrackLayout
  projection: Projection
  heightfield: Heightfield
  timetables: Timetable[]
  track: TrainTrack
}) {
  const landed = useRef(false)
  // Asked for less motion: no flight between Stations, the camera eases straight across.
  const reducedMotion = useReducedMotion()
  /** The camera's own lens, put back when a view inside the train ends. */
  const baseLens = useRef<{ near: number; fov: number } | null>(null)
  /** The followed train and view the orbit was started for; empty when not orbiting. */
  const orbiting = useRef('')
  /** MapControls' own buttons, put back when the orbit ends. */
  const savedControls = useRef<Pick<ControlsLike, 'mouseButtons' | 'touches' | 'zoomToCursor'> | null>(null)
  /** The head turn a drag has added to the view, and the view it was added in. */
  const look = useRef({ yaw: 0, pitch: 0, key: '' })
  /** Where the lineside camera is planted, and for which service. */
  const linesideAnchor = useRef({ trainId: '', chainageM: 0 })
  const lastFocusRef = useRef<Focus>(focus)
  /** Where the chase or orbit camera sits round the front bogie, for which train and view, and when last dragged. */
  const rig = useRef({ key: '', yaw: 0, pitch: 0, dist: 0, touchedS: -Infinity })
  /** The flight to a picked Station (station-flight.ts), and when it set off (the clock's elapsed seconds). */
  const flight = useRef<{ plan: ReturnType<typeof planFlight>; startS: number } | null>(null)
  const yardRoads = useMemo(
    () => buildYardRoadTracks(network, projection, track, layout),
    [network, projection, track, layout],
  )

  // drei updates the controls every frame, enabled or not, and an update re-clamps the
  // camera to the controls' limits (its polar angle, its 15 m minimum distance): a level
  // cab or window camera is lifted metres off where the rig put it, before Fleet culls
  // the coaches by it. While the rig drives the camera, the controls keep their hands off.
  useEffect(() => {
    const ctl = controls.current
    const update = ctl?.update
    if (!ctl || !update) return
    ctl.update = (...args: unknown[]) => (ctl.enabled ? update.apply(ctl, args) : false)
    return () => {
      ctl.update = update
    }
  }, [controls])

  // Drag to look around, in the views the controls are not driving.
  const gl = useThree((s) => s.gl)
  const camForDrag = useThree((s) => s.camera)
  const viewNow = focus.mode === 'follow' ? (focus.view ?? 'chase') : null
  useEffect(() => {
    if (!viewNow || !LOOK_VIEWS.has(viewNow)) return
    const el = gl.domElement
    let from: { x: number; y: number; id: number } | null = null
    const down = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      from = { x: e.clientX, y: e.clientY, id: e.pointerId }
      el.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return
      // One pixel turns the view by one pixel's worth of the field of view, so the scene stays under the finger.
      const perPx = (((camForDrag as PerspectiveCamera).fov ?? 60) * Math.PI) / 180 / el.clientHeight
      const l = look.current
      l.yaw = MathUtils.clamp(l.yaw + (e.clientX - from.x) * perPx, -LOOK_YAW_MAX, LOOK_YAW_MAX)
      l.pitch = MathUtils.clamp(l.pitch + (e.clientY - from.y) * perPx, -LOOK_PITCH_MAX, LOOK_PITCH_MAX)
      from.x = e.clientX
      from.y = e.clientY
    }
    const up = (e: PointerEvent) => {
      if (from?.id === e.pointerId) from = null
    }
    // A double-click looks where the view looks again.
    const reset = () => Object.assign(look.current, { yaw: 0, pitch: 0 })
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('dblclick', reset)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('dblclick', reset)
    }
  }, [gl, camForDrag, viewNow])

  // Drag to turn round the front bogie and wheel or pinch to zoom, in the chase and the orbit.
  const clockForDrag = useThree((s) => s.clock)
  useEffect(() => {
    if (viewNow !== 'chase' && viewNow !== 'orbit') return
    const el = gl.domElement
    const pointers = new Map<number, { x: number; y: number }>()
    let pinch = 0
    const touch = () => (rig.current.touchedS = clockForDrag.elapsedTime)
    const down = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      el.setPointerCapture(e.pointerId)
      touch()
    }
    const move = (e: PointerEvent) => {
      const from = pointers.get(e.pointerId)
      if (!from) return
      const r = rig.current
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const before = Math.hypot(a.x - b.x, a.y - b.y)
        from.x = e.clientX
        from.y = e.clientY
        const [c, d] = [...pointers.values()]
        const after = Math.hypot(c.x - d.x, c.y - d.y)
        if (pinch && before > 0) r.dist = Math.min(RIG_DIST[1], Math.max(RIG_DIST[0], (r.dist * before) / after))
        pinch = after
      } else {
        // Half a screen's width turns it half way round.
        r.yaw -= ((e.clientX - from.x) / el.clientWidth) * Math.PI
        r.pitch = Math.min(RIG_PITCH[1], Math.max(RIG_PITCH[0], r.pitch + ((e.clientY - from.y) / el.clientHeight) * Math.PI * 0.6))
        from.x = e.clientX
        from.y = e.clientY
      }
      touch()
    }
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
      pinch = 0
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = rig.current
      r.dist = Math.min(RIG_DIST[1], Math.max(RIG_DIST[0], r.dist * Math.exp(e.deltaY * 0.0015)))
      touch()
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
    }
  }, [gl, clockForDrag, viewNow])

  // Only the followed service's timetable is simulated per frame.
  const followed = useMemo(
    () =>
      focus.mode === 'follow' ? timetables.filter((t) => t.def.id === focus.trainId) : [],
    [focus, timetables],
  )

  useFrame(({ camera, clock }, delta) => {
    // Focus-change bookkeeping lives here, not in render — a discarded
    // concurrent render must not replay the station fly-in.
    if (lastFocusRef.current !== focus) {
      lastFocusRef.current = focus
      landed.current = false
      flight.current = null
    }
    const ctl = controls.current
    if (!ctl) return
    const damp = 1 - Math.exp(-3.5 * delta)
    const cam = camera as PerspectiveCamera
    baseLens.current ??= { near: cam.near, fov: cam.fov }
    followedRake.id = focus.mode === 'follow' ? focus.trainId : null
    const view = focus.mode === 'follow' ? (focus.view ?? 'chase') : null
    // A new view, or a new train, starts looking where the view looks.
    const lookKey = focus.mode === 'follow' ? `${focus.trainId}:${view}` : ''
    if (look.current.key !== lookKey) Object.assign(look.current, { yaw: 0, pitch: 0, key: lookKey })
    /** Turn the head by the drag, after the view has set where it looks. */
    const turnHead = () => {
      camera.rotateOnWorldAxis(UP, look.current.yaw)
      camera.rotateX(-look.current.pitch)
    }
    // Views from inside the train bring the near plane in; every other view puts it back.
    if (view !== 'cab' && view !== 'window-left' && view !== 'window-right')
      lens(cam, baseLens.current.near, baseLens.current.fov)
    // The orbit lends MapControls to the viewer, with drag to turn; anything else takes it back.
    const orbitKey = focus.mode === 'follow' ? `${focus.trainId}:orbit` : ''
    if (view !== 'orbit' || orbiting.current !== orbitKey) {
      if (savedControls.current) {
        Object.assign(ctl, savedControls.current)
        savedControls.current = null
      }
      if (view !== 'orbit') orbiting.current = ''
    }

    if (focus.mode === 'follow') {
      const state = trainStates(followed, simClock.t)[0]
      if (!state) {
        onFocus({ mode: 'free' }) // service ended — release the camera
        return
      }
      // A yard-parked rake (ticket #17) renders on its own siding, not the
      // main corridor at its old chainage — chase it there instead, or the
      // camera would settle on empty track while the train sits elsewhere.
      const roads = state.parkedYardId ? yardRoads.get(state.parkedYardId) : undefined
      const yardTrack = roads ? roadForSlot(roads, state.parkedSlot) : undefined
      const chaseTrack = yardTrack ?? track
      const chaseChainageM = yardTrack ? parkedNoseM(yardTrack) : state.chainageM
      const pose = poseAt(chaseTrack, chaseChainageM)
      // Up on the Harbour flyover (#205) with its train.
      const y = heightfield.railY(pose.x, pose.z) + (yardTrack ? 0 : sceneFlyover().line(state.lineId, chaseChainageM))
      // Chase from behind the direction of travel.
      const dirSign = yardTrack ? 1 : state.direction === 'down' ? 1 : -1
      // The Rake is drawn on its own Track, not the centreline the chase cam
      // targets — a cab or lineside camera has to use the same offset or it
      // sits between tracks (see Fleet's lateral).
      const lateral = yardTrack
        ? 0
        : pathLateral(layout, state.bookedLineId, switchPieces(layout, state.id, state.bookedLineId, state.switches), state.chainageM)
      const offsetOf = (p: { x: number; z: number; angleRad: number }, m: number) => ({
        x: p.x + -Math.cos(p.angleRad) * m,
        z: p.z + Math.sin(p.angleRad) * m,
      })
      ctl.enabled = false

      // The views that ride the Rake as Fleet drew it this frame (followed-rake.ts).
      // Until it has been drawn once (the models still loading), they wait where they are.
      const coaches = followedRake.coaches
      const riding = view !== 'chase' && view !== 'lineside'
      if (riding && coaches.length === 0) return
      const middle = coaches[Math.floor(coaches.length / 2)]

      if (view === 'cab') {
        // The driver's eye in the leading cab, as modelled (cab.py's cab_camera).
        const lead = followedRake.dirSign === 1 ? coaches[coaches.length - 1] : coaches[0]
        if (followedRake.cabCamera) {
          eyeMatrix.multiplyMatrices(lead.matrix, followedRake.cabCamera)
          eyeMatrix.decompose(camera.position, camera.quaternion, unitScale)
        } else {
          inCoach(lead, 0, 3.0, 12.4, camera.position)
          camera.lookAt(inCoach(lead, 0, 2.4, 60, lookTarget))
        }
        lens(cam, NEAR_INSIDE_M, followedRake.cabCamera ? followedRake.cabFovDeg : baseLens.current.fov)
        turnHead()
        // Snapped, not damped: a cab camera that lags its own train reads as
        // the train sliding sideways out from under the viewer.
        ctl.target.copy(ahead.set(0, 0, -50).applyQuaternion(camera.quaternion).add(camera.position))
        return
      }

      if (view === 'window-left' || view === 'window-right') {
        const coach = windowCoach(coaches)
        const fz = forwardZ(coach)
        // Left of travel is +X when travel is +Z (Y up), so the side's sign follows fz.
        const sx = (view === 'window-left' ? 1 : -1) * fz
        inCoach(coach, sx * WINDOW_EYE.x, WINDOW_EYE.y, -fz * WINDOW_EYE.z, camera.position)
        inCoach(coach, sx * WINDOW_LOOK.x, WINDOW_LOOK.y, fz * WINDOW_LOOK.z, lookTarget)
        lens(cam, NEAR_INSIDE_M, baseLens.current.fov)
        ctl.target.copy(lookTarget)
        camera.lookAt(lookTarget)
        turnHead()
        return
      }

      if (view === 'side') {
        const sx = forwardZ(middle)
        inCoach(middle, sx * SIDE_OUT_M, SIDE_EYE_M, 0, camera.position)
        inCoach(middle, 0, SIDE_EYE_M - 0.4, 0, lookTarget)
        ctl.target.copy(lookTarget)
        camera.lookAt(lookTarget)
        turnHead()
        return
      }

      // Chase and orbit: round the leading coach's front bogie.
      if ((view === 'chase' || view === 'orbit') && coaches.length > 0) {
        const lead = followedRake.dirSign === 1 ? coaches[coaches.length - 1] : coaches[0]
        const fz = forwardZ(lead)
        inCoach(lead, 0, BOGIE_UP_M, fz * FRONT_BOGIE_M, mid)
        // The train's heading, level.
        inCoach(lead, 0, BOGIE_UP_M, fz * (FRONT_BOGIE_M + 1), ahead).sub(mid).setY(0).normalize()
        const r = rig.current
        const key = `${focus.trainId}:${view}`
        if (r.key !== key) Object.assign(r, view === 'orbit' ? ORBIT_RIG : CHASE_RIG, { key, touchedS: -Infinity })
        if (view === 'orbit' && clock.elapsedTime - r.touchedS > ORBIT_RESUME_S) r.yaw += ORBIT_RATE * delta
        // yaw 0 is straight behind; turning it swings the camera round, left first.
        const back = -1
        const cy = Math.cos(r.yaw), sy = Math.sin(r.yaw)
        const hx = back * (ahead.x * cy - ahead.z * sy)
        const hz = back * (ahead.x * sy + ahead.z * cy)
        const flat = r.dist * Math.cos(r.pitch)
        desired.set(mid.x + hx * flat, mid.y + r.dist * Math.sin(r.pitch), mid.z + hz * flat)
        desired.y = Math.max(desired.y, heightfield.railY(desired.x, desired.z) + RIG_CLEAR_M)
        camera.position.copy(desired)
        ctl.target.copy(mid)
        camera.lookAt(mid)
        return
      }

      if (view === 'lineside' && !yardTrack) {
        const passed = dirSign * (state.chainageM - linesideAnchor.current.chainageM)
        if (
          linesideAnchor.current.trainId !== focus.trainId ||
          passed > LINESIDE_PASSED_M ||
          passed < -LINESIDE_AHEAD_M * 3
        ) {
          linesideAnchor.current = {
            trainId: focus.trainId,
            chainageM: state.chainageM + dirSign * LINESIDE_AHEAD_M,
          }
        }
        const spot = poseAt(chaseTrack, linesideAnchor.current.chainageM)
        const s = offsetOf(spot, lateral + LINESIDE_LATERAL_M)
        camera.position.set(s.x, heightfield.railY(s.x, s.z) + LINESIDE_UP_M, s.z)
        const p = offsetOf(pose, lateral)
        // Level with the lens: the camera only turns to follow the train past, never tilts up.
        lookTarget.set(p.x, camera.position.y, p.z)
        ctl.target.lerp(lookTarget, damp)
        camera.lookAt(ctl.target)
        turnHead()
        return
      }

      const back = poseAt(chaseTrack, chaseChainageM, -dirSign * CHASE_BACK_M)
      desired.set(back.x, y + CHASE_UP_M, back.z)
      lookTarget.set(pose.x, y + 60, pose.z)
      camera.position.lerp(desired, damp)
      ctl.target.lerp(lookTarget, damp)
      camera.lookAt(ctl.target)
      return
    }

    if (focus.mode === 'station') {
      const station = network.stations.find((s) => s.id === focus.stationId)
      if (!station) return
      const { x, z } = stationCentre(track, layout, station.chainageM)
      const y = heightfield.railY(x, z)
      desired.set(x, y + STATION_UP_M, z + STATION_SOUTH_M)
      lookTarget.set(x, y, z)
      if (!landed.current) {
        ctl.enabled = false
        // Far off, a flight: up and out, along the line, down onto the Station.
        if (!flight.current && Math.hypot(ctl.target.x - x, ctl.target.z - z) > FLIGHT_MIN_M && !reducedMotion) {
          const plan = planFlight(
            track,
            { position: camera.position.toArray(), target: ctl.target.toArray() },
            { position: desired.toArray(), target: lookTarget.toArray() },
          )
          flight.current = { plan, startS: clock.elapsedTime }
          loading.fly()
        }
        const f = flight.current
        if (f) {
          const u = (clock.elapsedTime - f.startS) / f.plan.seconds
          const p = f.plan.at(u)
          camera.position.fromArray(p.position)
          ctl.target.fromArray(p.target)
          camera.lookAt(ctl.target)
          if (u >= 1) {
            flight.current = null
            landed.current = true
            ctl.enabled = true
            loading.settle()
          }
          return
        }
        camera.position.lerp(desired, damp)
        ctl.target.lerp(lookTarget, damp)
        camera.lookAt(ctl.target)
        if (camera.position.distanceTo(desired) < 40) {
          landed.current = true
          ctl.enabled = true // fly-in done — orbit freely around the station
        }
      }
      return
    }

    ctl.enabled = true
  })

  return null
}
