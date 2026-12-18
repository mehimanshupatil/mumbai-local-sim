import { useEffect, useMemo, useRef, useState } from 'react'
import type { TrackLayout } from '../data/track-layout'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending,
  type BufferGeometry,
  Color,
  DoubleSide,
  type InstancedBufferAttribute,
  type InstancedMesh,
  type Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  type Texture,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { NetworkData } from '../data/network-types'
import type { ServiceType } from '../sim/types'
import { trainStates, type Timetable } from '../sim/simulate'
import { COACH_PITCH_M } from './config'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import {
  buildYardRoadTracks,
  COACHES,
  trackLateralAtChainage,
  parkedNoseM,
  platformNoseOffsetM,
  RAKE_LEN,
  roadForSlot,
} from './rake-geometry'
import { trackForLineAt } from '../sim/lines'
import { MARKER_PX, RakeMarkers } from './rake-markers'
import { addSeedAttribute, buildBodyMaterial } from './rake-material'
import { simClock } from './sim-clock'
import { buildTrainTrack, poseAt, type TrainTrack } from './track-geometry'

/** Instance capacity — plenty above the ~70 concurrent rakes at peak. */
const MAX_RAKES = 128
/** Vehicles between the two cabs. */
const MIDDLE = COACHES - 2
/** Which vehicles carry a pantograph, counted from the front cab (as supplied). */
const PANTOGRAPH_VEHICLES = [1, 5, 9]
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

const MODEL_URL = `${import.meta.env.BASE_URL}models/rake.glb`

/** The Rake model's parts, by the names `pnpm bake:rake` gives them (ADR 0004). */
interface RakeModel {
  cabFront: BufferGeometry
  coach: BufferGeometry
  cabRear: BufferGeometry
  pantograph: BufferGeometry
  glow: BufferGeometry
  glowMap: Texture | null
  shadow: BufferGeometry
  tailLamps: BufferGeometry
  board: BufferGeometry
}

function loadRakeModel(): Promise<RakeModel> {
  return new GLTFLoader().loadAsync(MODEL_URL).then((gltf) => {
    const part = (name: string) => {
      const mesh = gltf.scene.getObjectByName(name) as Mesh | undefined
      if (!mesh?.geometry) throw new Error(`rake.glb: no part named ${name}`)
      return mesh
    }
    const glow = part('light_glow')
    return {
      cabFront: part('cab_front').geometry,
      coach: part('coach').geometry,
      cabRear: part('cab_rear').geometry,
      pantograph: part('pantograph').geometry,
      glow: glow.geometry,
      glowMap: (glow.material as MeshStandardMaterial).map,
      shadow: part('coach_shadow').geometry,
      tailLamps: part('tail_lamps').geometry,
      board: part('destination_board').geometry,
    }
  })
}

let warnedCapacity = false

/** A lamp: dark glass by day with a little glow, lit properly after dark. */
function lamp(color: string): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: '#202020', emissive: color, emissiveIntensity: 1, roughness: 0.3 })
}

/** A stable seed per Service, so a Rake keeps its lit windows from frame to frame. */
function seedOf(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return (h >>> 0) % 4096
}

/**
 * The whole fleet, posed from the sim seam every frame: every Rake is the
 * authored model (ADR 0004), at real scale (ADR 0005), each vehicle on the
 * Track beneath it; a screen-space marker keeps far Rakes visible.
 *
 * What a Rake looks like lives in the model (`pnpm bake:rake`); this file is
 * instancing, posing and the sim wiring, and nothing else.
 */
export function Fleet({
  network,
  layout,
  projection,
  heightfield,
  timetables,
  night,
  onSelectTrain,
}: {
  network: NetworkData
  /** Where each Track really is (`pnpm bake:tracks`). */
  layout: TrackLayout
  projection: Projection
  heightfield: Heightfield
  timetables: Timetable[]
  night: number
  onSelectTrain: (trainId: string) => void
}) {
  const [model, setModel] = useState<RakeModel | null>(null)
  useEffect(() => {
    let cancelled = false
    loadRakeModel()
      .then((m) => {
        if (!cancelled) setModel(m)
      })
      .catch((err) => console.error('rake model failed to load, trains show as markers only:', err))
    return () => {
      cancelled = true
    }
  }, [])

  const cabFrontRef = useRef<InstancedMesh>(null)
  const coachRef = useRef<InstancedMesh>(null)
  const cabRearRef = useRef<InstancedMesh>(null)
  const panRef = useRef<InstancedMesh>(null)
  const glowRef = useRef<InstancedMesh>(null)
  const shadowRef = useRef<InstancedMesh>(null)
  const tailRef = useRef<InstancedMesh>(null)
  const boardRef = useRef<InstancedMesh>(null)
  const markers = useMemo(() => new RakeMarkers(MAX_RAKES), [])
  /** Service id per drawn Rake slot, refreshed every frame for click picking. */
  const rakeIds = useRef<string[]>([])
  const markerIds = useRef<string[]>([])
  const dummy = useMemo(() => new Object3D(), [])

  const materials = useMemo(
    () => ({
      // The supplied colours were painted for an unlit material; lit, they
      // take the sim's sun, sky and night like everything else, and the
      // windows go dark by day and light by night (rake-material.ts).
      body: buildBodyMaterial(),
      kit: new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3, side: DoubleSide }),
      tail: lamp('#ff2a1a'),
      board: lamp('#ffa21f'),
      glow: new MeshBasicMaterial({
        color: '#fff3c4',
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
      shadow: new MeshBasicMaterial({ color: '#111827', transparent: true, opacity: 0.39, depthWrite: false }),
    }),
    [],
  )
  /** Per-vehicle window seeds, one slot per instance of each vehicle mesh. */
  const seeds = useMemo(
    () =>
      model && {
        cabFront: addSeedAttribute(model.cabFront, MAX_RAKES),
        coach: addSeedAttribute(model.coach, MAX_RAKES * MIDDLE),
        cabRear: addSeedAttribute(model.cabRear, MAX_RAKES),
      },
    [model],
  )
  useEffect(() => {
    materials.glow.map = model?.glowMap ?? null
    materials.glow.needsUpdate = true
  }, [model, materials])

  const centerTrack = useMemo(() => buildTrainTrack(network, projection, 0), [network, projection])
  const yardRoads = useMemo(
    () => buildYardRoadTracks(network, projection, centerTrack, layout),
    [network, projection, centerTrack, layout],
  )
  const sections = network.sections
  const stationChainageById = useMemo(
    () => new Map(network.stations.map((s) => [s.id, s.chainageM])),
    [network],
  )
  /** Each vehicle's centre, back from the Rake's nose. */
  const vehicleOffsets = useMemo(
    () => Array.from({ length: COACHES }, (_, i) => i * COACH_PITCH_M + COACH_PITCH_M / 2),
    [],
  )

  useFrame(({ camera, gl, size }) => {
    const cabFront = cabFrontRef.current
    const coach = coachRef.current
    const cabRear = cabRearRef.current
    const pans = panRef.current
    const glows = glowRef.current
    const shadows = shadowRef.current
    const tails = tailRef.current
    const boards = boardRef.current
    // Headlights burn day and night on the real stock; the night makes them
    // read. The LED board is the same brightness whatever the hour.
    materials.glow.opacity = 0.35 + night * 0.65
    materials.body.uniforms.uNight.value = night
    materials.tail.emissiveIntensity = 0.7 + night * 1.8
    materials.board.emissiveIntensity = 1.1
    const states = trainStates(timetables, simClock.t)
    if (states.length > MAX_RAKES && !warnedCapacity) {
      warnedCapacity = true
      console.warn(`Fleet: ${states.length} concurrent rakes exceed capacity ${MAX_RAKES}; truncating`)
    }
    // Where each rake will actually be drawn: on the line it is timetabled
    // on, nose shifted toward the platform edge on an approach or departure.
    const rakes = states.map((state) => {
      const dirSign = state.direction === 'down' ? 1 : -1
      const nextStopChainageM = stationChainageById.get(state.nextStopId) ?? state.chainageM
      const parked = state.parkedYardId !== null
      return {
        state,
        dirSign,
        // Capped below, so keep the unclamped pull-up distance to hand.
        wantOffset: parked
          ? 0
          : platformNoseOffsetM(state.chainageM, nextStopChainageM, state.legDistanceM),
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
      const key = `${trackForLineAt(sections, r.state.lineId, r.state.chainageM)}:${r.state.direction}`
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
        const limit = aheadTail - sign * RAKE_LEN
        const nose = sign > 0 ? Math.min(want, limit) : Math.max(want, limit)
        r.refOffset = sign * Math.max(0, sign * (nose - r.state.chainageM))
        aheadTail = r.state.chainageM + r.refOffset - sign * RAKE_LEN
      }
    }

    markers.viewportHeightPx = size.height
    markers.material.size = MARKER_PX * gl.getPixelRatio()
    let rake = 0
    let coachN = 0
    let panN = 0
    let markerN = 0
    for (const { state, dirSign: baseDirSign, refOffset: baseRefOffset } of rakes) {
      if (rake >= MAX_RAKES) break
      // Parked rakes (ticket #17) pose on their own yard siding instead of
      // the Route: a fixed nose-to-tail slot, no platform or Track geometry.
      const roads = state.parkedYardId ? yardRoads.get(state.parkedYardId) : undefined
      const yardTrack = roads ? roadForSlot(roads, state.parkedSlot) : undefined
      const track: TrainTrack = yardTrack ?? centerTrack
      const dirSign = yardTrack ? 1 : baseDirSign // nose points from the junction into the yard
      const trackChainageM = yardTrack ? parkedNoseM(yardTrack) : state.chainageM
      const refOffset = yardTrack ? 0 : baseRefOffset
      const seed = seedOf(state.id)
      for (let v = 0; v < COACHES; v++) {
        const alongOffset = refOffset - dirSign * vehicleOffsets[v]
        const pose = poseAt(track, trackChainageM, alongOffset)
        // Same normal convention as offsetPolyline: left of travel = (-dz, dx).
        const nx = -Math.cos(pose.angleRad)
        const nz = Math.sin(pose.angleRad)
        // Each vehicle takes the lateral of the Track beneath *it*, not the one
        // beneath the cab. A rake is ~280 m long and the Tracks shift sideways
        // across a Section boundary, so a single lateral for the whole train
        // leaves it cutting the corner of its own Track — and two trains
        // passing there, each held rigidly off its own rails, can be drawn
        // straight through one another.
        const lateral = yardTrack
          ? 0 // the road itself is already offset; see rake-geometry
          : trackLateralAtChainage(layout, state.lineId, trackChainageM + alongOffset / track.scale)
        const px = pose.x + nx * lateral
        const pz = pose.z + nz * lateral
        dummy.position.set(px, heightfield.railY(px, pz), pz)
        // A vehicle's model faces +Z; turn it the way the Rake runs, and the
        // rear cab round again so its own nose points back down the train.
        const rear = v === COACHES - 1
        dummy.rotation.set(0, pose.angleRad + (dirSign === 1 ? 0 : Math.PI) + (rear ? Math.PI : 0), 0)
        dummy.updateMatrix()
        // The leading cab shows its headlights, the trailing one its red tail
        // lamps; both show the destination board.
        if (v === 0) {
          cabFront?.setMatrixAt(rake, dummy.matrix)
          seeds?.cabFront.setX(rake, seed)
          glows?.setMatrixAt(rake, dummy.matrix)
          boards?.setMatrixAt(rake * 2, dummy.matrix)
        } else if (rear) {
          cabRear?.setMatrixAt(rake, dummy.matrix)
          seeds?.cabRear.setX(rake, seed + v)
          tails?.setMatrixAt(rake, dummy.matrix)
          boards?.setMatrixAt(rake * 2 + 1, dummy.matrix)
        } else {
          seeds?.coach.setX(coachN, seed + v)
          coach?.setMatrixAt(coachN++, dummy.matrix)
        }
        if (PANTOGRAPH_VEHICLES.includes(v)) pans?.setMatrixAt(panN++, dummy.matrix)
        shadows?.setMatrixAt(rake * COACHES + v, dummy.matrix)
      }
      // The far view: a dot at the middle of the rake.
      const mid = poseAt(track, trackChainageM, refOffset - (dirSign * RAKE_LEN) / 2)
      const midLateral = yardTrack ? 0 : trackLateralAtChainage(layout, state.lineId, state.chainageM)
      const mx = mid.x + -Math.cos(mid.angleRad) * midLateral
      const mz = mid.z + Math.sin(mid.angleRad) * midLateral
      const my = heightfield.railY(mx, mz) + MARKER_Y
      if (camera.position.distanceTo(dummy.position.set(mx, my, mz)) > MARKER_FROM_M) {
        const c = MARKER_COLOR[state.serviceType]
        markers.setMarker(markerN, mx, my, mz, c.r, c.g, c.b)
        markerIds.current[markerN++] = state.id
      }
      rakeIds.current[rake] = state.id
      rake++
    }
    rakeIds.current.length = rake
    markers.count = markerN
    markerIds.current.length = markerN
    const counts: [InstancedMesh | null, number][] = [
      [cabFront, rake],
      [cabRear, rake],
      [glows, rake],
      [coach, coachN],
      [pans, panN],
      [shadows, rake * COACHES],
      [tails, rake],
      [boards, rake * 2],
    ]
    for (const [mesh, n] of counts) {
      if (!mesh) continue
      mesh.count = n
      mesh.instanceMatrix.needsUpdate = true
      // InstancedMesh.raycast tests against a bounding sphere it computes once
      // and caches; every instance here moves every frame, so a cached sphere
      // is frozen wherever the rakes stood the first time anything raycast it,
      // and picking silently stops. Dropped each frame, it costs a recompute
      // on the next pointer event and nothing when the pointer is still.
      mesh.boundingSphere = null
    }
    if (seeds) for (const attr of Object.values(seeds) as InstancedBufferAttribute[]) attr.needsUpdate = true
  })

  /** Clicking any vehicle selects the Service that Rake is working. */
  const pick =
    (perRake: number) => (e: { stopPropagation: () => void; instanceId?: number }) => {
      e.stopPropagation()
      if (e.instanceId === undefined) return
      const id = rakeIds.current[Math.floor(e.instanceId / perRake)]
      if (id) onSelectTrain(id)
    }

  return (
    <group>
      <primitive
        object={markers}
        onClick={(e: { stopPropagation: () => void; index?: number }) => {
          e.stopPropagation()
          const id = e.index === undefined ? undefined : markerIds.current[e.index]
          if (id) onSelectTrain(id)
        }}
      />
      {model && (
        <>
          <instancedMesh
            ref={cabFrontRef}
            args={[model.cabFront, materials.body.material, MAX_RAKES]}
            frustumCulled={false}
            onClick={pick(1)}
          />
          <instancedMesh
            ref={coachRef}
            args={[model.coach, materials.body.material, MAX_RAKES * MIDDLE]}
            frustumCulled={false}
            onClick={pick(MIDDLE)}
          />
          <instancedMesh
            ref={cabRearRef}
            args={[model.cabRear, materials.body.material, MAX_RAKES]}
            frustumCulled={false}
            onClick={pick(1)}
          />
          <instancedMesh
            ref={panRef}
            args={[model.pantograph, materials.kit, MAX_RAKES * PANTOGRAPH_VEHICLES.length]}
            frustumCulled={false}
          />
          <instancedMesh ref={glowRef} args={[model.glow, materials.glow, MAX_RAKES]} frustumCulled={false} />
          <instancedMesh ref={tailRef} args={[model.tailLamps, materials.tail, MAX_RAKES]} frustumCulled={false} />
          <instancedMesh ref={boardRef} args={[model.board, materials.board, MAX_RAKES * 2]} frustumCulled={false} />
          <instancedMesh
            ref={shadowRef}
            args={[model.shadow, materials.shadow, MAX_RAKES * COACHES]}
            frustumCulled={false}
            renderOrder={-1}
          />
        </>
      )}
    </group>
  )
}
