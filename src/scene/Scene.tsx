import { useEffect, useMemo, useRef, useState } from 'react'
import { Sun } from './Sun'
import { PerfProbe } from './PerfProbe'
import { depthBuffer } from './depth-buffer'
import { AdaptiveResolution, maxDpr, useResolutionSettings } from './AdaptiveResolution'
import { usePerfStats } from './perf-stats'
import { RailwayContext, useRailwayContext } from './RailwayContext'
import { City } from './City'
import { TrackKit } from './TrackKit'
import { PlatformKit } from './PlatformKit'
import { StopMarks } from './StopMarks'
import { LevelCrossings } from './LevelCrossings'
import { CarSheds } from './CarSheds'
import { LinesideSigns } from './LinesideSigns'
import { Signals } from './Signals'
import { StationGlow } from './StationGlow'
import { Headlight } from './Headlight'
import { LinesideEquipment } from './LinesideEquipment'
import { Overhead } from './Overhead'
import { stopMarks } from './stop-marks'
import { Canvas, useFrame } from '@react-three/fiber'
import { loading } from '../loading/progress'
import { MapControls } from '@react-three/drei'
import { SkyDome } from './SkyDome'
import { Rain } from './Rain'
import { allTimetables, faceTracks, network, trackLayout, type Focus } from '../app-data'
import { useDayTimetables } from './day-timetables'
import { Atmosphere } from './Atmosphere'
import { SurfaceWeather } from './SurfaceWeather'
import { AudioRig } from './AudioRig'
import { Bridges } from './Bridges'
import { CabControls } from './CabControls'
import { CameraRig, type ControlsLike } from './CameraRig'
import { Effects } from './Effects'
import { useSimDaylight } from './daylight'
import { DevCamera } from './dev-camera'
import { DevBench } from './dev-bench'
import { Birds } from './Birds'
import { Fleet } from './Fleet'
import { loadHeightfield, type Heightfield } from './heightfield'
import { createProjection } from './projection'
import { CueDriver } from './sim-audio'
import { SimClockDriver } from './sim-clock'
import { StationDressing } from './StationDressing'
import { buildTrainTrack } from './track-geometry'
import { Terrain } from './Terrain'
import { useSubways } from './Subways'
import { overSubway, subwayPits } from './subway-layout'

const FOV_DEG = 45
/**
 * Landing camera, as fractions of the framing distance: oblique rather than
 * top-down, because a near-vertical framing reads as a paper map and flattens
 * 124 km of corridor into a line.
 */
const LANDING_UP = 0.42
const LANDING_SOUTH = 0.5
/** Slack past the landing framing before the zoom-out stops. */
const MAX_ZOOM_OUT = 1.2

export function Scene({ focus, onFocus }: { focus: Focus; onFocus: (f: Focus) => void }) {
  const projection = useMemo(() => createProjection(network), [])
  const railwayContext = useRailwayContext()
  const centerTrack = useMemo(() => buildTrainTrack(network, projection, 0), [projection])
  // OSM's platform outlines, which the lineside signs keep off.
  const platformRings = useMemo(() => railwayContext?.platforms.map((p) => p.ring) ?? [], [railwayContext])
  const bridgeDecks = useMemo(() => railwayContext?.bridges.map((b) => b.dressing) ?? [], [railwayContext])
  // Where each train stops at each halt, at its real platform's end; the
  // stop marks there.
  const marks = useMemo(
    () =>
      railwayContext
        ? stopMarks(network, allTimetables, trackLayout, centerTrack, railwayContext.platforms.map((p) => p.ring))
        : null,
    [railwayContext, centerTrack],
  )
  // What the platforms' live boards show (#171): the trains stopping at each Station, by Line.
  // The day's trains (WR runs fewer on Sundays and holidays), followed as the date changes.
  const timetables = useDayTimetables()
  const liveBoards = useMemo(
    () => (marks ? { marks, timetables, names: new Map(network.stations.map((s) => [s.id, s.name])) } : null),
    [marks, timetables],
  )
  const pointerDownAt = useRef<[number, number] | null>(null)
  const controlsRef = useRef<React.ComponentRef<typeof MapControls> | null>(null)
  const daylight = useSimDaylight()
  const perfStats = usePerfStats((s) => s.on)
  const [heightfield, setHeightfield] = useState<Heightfield | null>(null)
  const [dpr, setDpr] = useState(maxDpr)
  const adaptive = useResolutionSettings((r) => r.adaptive)
  // Switched off, straight back to the screen's own ratio.
  useEffect(() => {
    if (!adaptive) setDpr(maxDpr())
  }, [adaptive])
  // The road subways under the line (#122): the terrain's cuts, and the city draws them.
  const subways = useSubways(railwayContext?.rails, heightfield, projection)
  const pits = useMemo(() => (subways ? subwayPits(subways) : undefined), [subways])
  // A railway bridge over a subway is the subway's own deck.
  const bridgeCrossings = useMemo(
    () => (railwayContext?.crossings ?? []).filter((c) => !subways || !overSubway(subways, c.ways)),
    [railwayContext, subways],
  )
  useEffect(() => {
    let cancelled = false
    loadHeightfield(projection, network.corridor)
      .then((hf) => {
        if (!cancelled) setHeightfield(hf)
      })
      .catch((err) => console.error('terrain failed to load, scene stays empty:', err))
    return () => {
      cancelled = true
    }
  }, [projection])

  const { minX, maxX, minZ, maxZ } = projection.bounds
  const cx = (minX + maxX) / 2
  const cz = (minZ + maxZ) / 2
  // Frame the whole corridor: pull back far enough for its long axis at the
  // camera fov, with margin for the camera tilt foreshortening the near end.
  const extent = Math.max(maxX - minX, maxZ - minZ)
  const distance = (1.3 * extent) / (2 * Math.tan((FOV_DEG / 2) * (Math.PI / 180)))
  // How far the landing camera actually sits from what it looks at. Zooming
  // out is capped just past this: the whole line is already in frame here, so
  // anything further only shrinks the subject and pulls in terrain the line
  // has nothing to do with.
  const landingDistance = distance * Math.hypot(LANDING_UP, LANDING_SOUTH)

  return (
    <Canvas
      // Reversed depth where the GPU can, logarithmic elsewhere (depth-buffer.ts).
      gl={depthBuffer}
      // The screen's own pixel ratio, up to 2; lowered toward 1 while the
      // frame rate can't keep up only if the visitor asks (AdaptiveResolution). A number, not a range:
      // r3f puts the ratio back to the prop's on every render of the Canvas.
      dpr={dpr}
      camera={{
        // See LANDING_UP/LANDING_SOUTH — from here the line recedes toward a
        // hazed horizon with sky above it (see Atmosphere).
        position: [cx, distance * LANDING_UP, cz + distance * LANDING_SOUTH],
        fov: FOV_DEG,
        near: 0.5,
        far: distance * 6,
      }}
      onPointerDown={(e) => (pointerDownAt.current = [e.clientX, e.clientY])}
      onPointerMissed={(e) => {
        // Only a click on the canvas itself is a click on empty space. An
        // overlay that takes its own clicks still reaches here, and releasing
        // the focus underneath it undoes whatever the overlay just did.
        if (!(e.target instanceof HTMLCanvasElement)) return
        // A drag that ends off-target is navigation, not a click-away.
        const d = pointerDownAt.current
        if (d && Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 8) return
        // A followed train is kept until the viewer lets it go (the hint's
        // button, or Esc): a stray click while riding it must not drop it.
        if (focus.mode === 'follow') return
        onFocus({ mode: 'free' })
      }}
    >
      <color attach="background" args={[daylight.skyColor]} />
      <Atmosphere color={daylight.skyColor} haze={daylight.hazeScale} />
      <SurfaceWeather daylight={daylight} />
      <SkyDome daylight={daylight} radius={distance * 4} />
      {daylight.weather === 'rain' && <Rain brightness={1 - daylight.night} sky={daylight.skyColor} />}
      <Sun daylight={daylight} />
      {adaptive && <AdaptiveResolution onDpr={setDpr} />}
      {perfStats && <PerfProbe />}
      {heightfield && (
        <>
          <ReadyMark />
          <Terrain
            heightfield={heightfield}
            projection={projection}
            daylight={daylight}
            corridor={centerTrack.points}
            pits={pits}
          />
          <StationDressing
            network={network}
            layout={trackLayout}
            projection={projection}
            heightfield={heightfield}
            faceTracks={faceTracks}
            osmPlatformStations={railwayContext?.platformStations ?? null}
            onSelectStation={(stationId) => onFocus({ mode: 'station', stationId })}
          />
          <Bridges heightfield={heightfield} crossings={bridgeCrossings} />
          {railwayContext && <RailwayContext context={railwayContext} heightfield={heightfield} />}
          <TrackKit heightfield={heightfield} />
          {railwayContext && subways && <City rails={railwayContext.rails} heightfield={heightfield} projection={projection} night={daylight.night} subways={subways} />}
          {marks && <StopMarks marks={marks} heightfield={heightfield} />}
          {railwayContext && (
            <LinesideSigns
              track={centerTrack}
              rails={railwayContext.rails}
              platforms={platformRings}
              heightfield={heightfield}
              projection={projection}
            />
          )}
          {railwayContext && <LevelCrossings track={centerTrack} rails={railwayContext.rails} heightfield={heightfield} projection={projection} />}
          {railwayContext && <CarSheds rails={railwayContext.rails} heightfield={heightfield} projection={projection} />}
          {railwayContext && (
            <LinesideEquipment
              rails={railwayContext.rails}
              platforms={platformRings}
              crossings={railwayContext.crossings}
              heightfield={heightfield}
            />
          )}
          {railwayContext && (
            <Overhead
              track={centerTrack}
              rails={railwayContext.rails}
              platforms={platformRings}
              crossings={railwayContext.crossings}
              bridges={bridgeDecks}
              heightfield={heightfield}
              night={daylight.night}
              projection={projection}
            />
          )}
          {railwayContext && (
            <PlatformKit
              platforms={railwayContext.platforms}
              bridges={railwayContext.bridges}
              rails={railwayContext.rails}
              heightfield={heightfield}
              night={daylight.night}
              live={liveBoards ?? undefined}
            />
          )}
          {railwayContext && <StationGlow platforms={railwayContext.platforms} heightfield={heightfield} night={daylight.night} />}
          <SimClockDriver />
          <CueDriver />
          <AudioRig
            network={network}
            layout={trackLayout}
            timetables={timetables}
            track={centerTrack}
            focus={focus}
          />
          <Fleet
            network={network}
            layout={trackLayout}
            projection={projection}
            heightfield={heightfield}
            timetables={timetables}
            night={daylight.night}
            // The train already followed stays as it is; another one is ridden the same way.
            onSelectTrain={(trainId) => {
              if (focus.mode === 'follow' && focus.trainId === trainId) return
              onFocus({ mode: 'follow', trainId, view: focus.mode === 'follow' ? focus.view : undefined })
            }}
          />
          {/* After Fleet: the followed Rake's headlight down the track ahead. */}
          <Headlight night={daylight.night} />
          {/* After Fleet: the followed Rake's leading cab's live controls, posed where Fleet drew it. */}
          <CabControls />
          {/* After Fleet: the birds on the wires take off from where it drew the trains this frame. */}
          {railwayContext && <Birds track={centerTrack} heightfield={heightfield} sunElevationDeg={daylight.sun.elevationDeg} />}
          {/* After Fleet: the signals show aspects from where it drew the trains this frame. */}
          {railwayContext && marks && (
            <Signals track={centerTrack} marks={marks} rails={railwayContext.rails} platforms={platformRings} heightfield={heightfield} night={daylight.night} />
          )}
          {/* After the components that register labels: one pass decides
              which Station names are visible this frame. */}
          <DevCamera controls={controlsRef as React.RefObject<ControlsLike | null>} />
          <DevBench />
          <Effects daylight={daylight} />
          <CameraRig
            focus={focus}
            onFocus={onFocus}
            // MapControls satisfies the rig's narrow enabled+target slice.
            controls={controlsRef as React.RefObject<ControlsLike | null>}
            network={network}
            layout={trackLayout}
            projection={projection}
            heightfield={heightfield}
            timetables={timetables}
            track={centerTrack}
          />
        </>
      )}
      {/* Google-Maps-style navigation: drag pans along the ground, right-drag
          (or two fingers) rotates/tilts, wheel zooms toward the cursor. */}
      <MapControls
        ref={controlsRef}
        makeDefault
        target={[cx, 0, cz]}
        maxPolarAngle={Math.PI / 2.3}
        minDistance={15}
        maxDistance={landingDistance * MAX_ZOOM_OUT}
        enableDamping
        // Snappier than the defaults (0.05, 1, 1, 1): damping at 0.05 moves the
        // camera 5% of the way each frame, so a rotate trails the fingers; and a
        // trackpad pinch arrives as many small wheel events, each only a 1–2% zoom.
        dampingFactor={0.15}
        zoomSpeed={2.5}
        rotateSpeed={1.6}
        panSpeed={1.4}
        zoomToCursor
        screenSpacePanning={false}
      />
    </Canvas>
  )
}

/** Tells the loading screen (#225) the ground is drawn: a few frames after the terrain mounts. */
function ReadyMark() {
  const frames = useRef(0)
  useFrame(() => {
    if (++frames.current === 3) loading.markReady()
  })
  return null
}
