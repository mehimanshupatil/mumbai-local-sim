/**
 * Our own assets, each to turn and look at (#79): the coach in its four
 * types, a 12- and a 15-coach rake, every piece of the track kit with its
 * measurements, the baked rails round any turnout, and the platform kit,
 * piece by piece and put together on a made-up island. A page of its own
 * (assets.html), so the sim loads none of it; it reuses the sim's loaders,
 * so what is shown is what the sim draws.
 */
import { Suspense, useEffect, useMemo, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Box3, BoxGeometry, type Group, Matrix4, Mesh, MeshStandardMaterial, type Object3D, type PerspectiveCamera, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { CATALOGUE, type Assembly, type Entry } from './catalogue'
import { coachMeshes, type Placement } from './coach-meshes'
import { RailsPlan } from './RailsPlan'
import { loadCoachModel, type CoachModel, type CoachModelType, type CoachPartName } from '../scene/coach-model'
import { LAMP_UNIFORMS } from '../scene/coach-livery'
import { TIER_PARTS } from '../scene/coach-fleet'
import { rakeCoaches } from '../scene/rake-coaches'
import { loadPlatformKit, placeKit } from '../scene/PlatformKit'
import { PLATFORM_COLOR, PLATFORM_H } from '../scene/StationDressing'
import { dressPlatform, RailIndex, type Placement as KitPlacement, type Pt } from '../scene/platform-layout'

/** The track kit's GLBs, each fetched only when shown. */
const TRACK_GLBS = import.meta.glob('../../assets/track/*.glb', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>

type Level = 'near' | 'saloon' | 'far'
const LEVEL_PARTS: Record<Level, CoachPartName[]> = {
  near: TIER_PARTS.near,
  saloon: [...TIER_PARTS.near, ...TIER_PARTS.interior],
  far: TIER_PARTS.far,
}
const LEVEL_NOTE: Record<Level, string> = {
  near: 'Near: the whole body, as within 450 m of the camera.',
  saloon: 'Saloon: with the interior, as within 90 m.',
  far: 'Far: under 13k triangles, the windows dark, as beyond 450 m.',
}
/** Door styles 0–8, in the livery's order (STYLES in scripts/coach/textures.mjs). */
const DOOR_STYLE_NAMES = [
  'Second class',
  'First class',
  'Divyangjan',
  'Ladies second (green)',
  'Ladies first, 24 h (red)',
  'Second (violet)',
  'Ladies first (blue)',
  'Senior citizens',
  'Luggage',
]

const models = new Map<CoachModelType, Promise<CoachModel>>()
const model = (t: CoachModelType) => {
  if (!models.has(t)) models.set(t, loadCoachModel(t))
  return models.get(t)!
}

function useAsync<T>(make: () => Promise<T>, deps: unknown[]): T | null {
  const [v, setV] = useState<T | null>(null)
  useEffect(() => {
    let live = true
    setV(null)
    make().then((x) => live && setV(x))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return v
}

function Coach({ type, level, doorStyles }: { type: CoachModelType; level: Level; doorStyles: number[] }) {
  const m = useAsync(() => model(type), [type])
  const meshes = useMemo(
    () => (m ? coachMeshes(m, LEVEL_PARTS[level], [{ matrix: new Matrix4(), doorStyles, lead: type === 'C' ? 1 : 0 }]) : []),
    [m, level, doorStyles, type],
  )
  return <Shown objects={meshes} />
}

function Rake({ cars, level }: { cars: 12 | 15; level: Level }) {
  const all = useAsync(() => Promise.all((['A', 'B', 'C', 'C-plain'] as const).map(model)), [])
  const meshes = useMemo(() => {
    if (!all) return []
    const coaches = rakeCoaches(cars)
    return all.flatMap((m) => {
      const at: Placement[] = coaches
        .map((c, i) => ({ c, i }))
        .filter(({ c }) => c.type === m.type)
        .map(({ c, i }) => ({
          // Churchgate end at 0, the rake running north along −Z; a turned coach faces the other way.
          matrix: new Matrix4().makeTranslation(0, 0, -c.originM).multiply(new Matrix4().makeRotationY(c.turned ? Math.PI : 0)),
          doorStyles: c.doorStyles,
          lead: i === 0 ? 1 : 0,
        }))
      return at.length ? coachMeshes(m, LEVEL_PARTS[level], at) : []
    })
  }, [all, cars, level])
  // The leading three coaches, the rest running away behind them.
  return <Shown objects={meshes} upTo={-66} />
}

function TrackPiece({ piece }: { piece: string }) {
  const scene = useAsync(async () => {
    const url = await TRACK_GLBS[`../../assets/track/${piece}.glb`]()
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)
    return gltf.scene as Group
  }, [piece])
  return <Shown objects={scene ? [scene] : []} />
}

/** A made-up island 200 m long and 10 m wide, a track down each side. */
const ISLAND: Pt[] = [
  [-5, 100],
  [5, 100],
  [5, -100],
  [-5, -100],
]
const ISLAND_RAILS = new RailIndex([-6.7, 6.7].map((x): Pt[] => [[x, 120], [x, -120]]))
// A side platform 8 m wide, a track along its east side only.
const SIDE: Pt[] = [
  [-4, 100],
  [4, 100],
  [4, -100],
  [-4, -100],
]
const SIDE_RAILS = new RailIndex([
  [
    [5.7, 120],
    [5.7, -120],
  ],
])
/** Each made-up platform: its outline, the rails beside it, the Station whose roof it takes, its numbers. */
const ASSEMBLIES: Record<Assembly, { ring: Pt[]; rails: RailIndex; station: string; ref: string; width: number }> = {
  island: { ring: ISLAND, rails: ISLAND_RAILS, station: 'dadar', ref: '4;5', width: 10 },
  butterfly: { ring: ISLAND, rails: ISLAND_RAILS, station: 'bandra', ref: '4;5', width: 10 },
  side: { ring: SIDE, rails: SIDE_RAILS, station: 'dadar', ref: '1', width: 8 },
}

/**
 * A platform piece as the sim paints it, or (an assembly) a whole made-up
 * platform dressed by the sim's own layout.
 */
function PlatformPiece({ piece, assembly }: { piece: string | null; assembly?: Assembly }) {
  const meshes = useAsync(async () => {
    const k = await loadPlatformKit()
    const station = k.faces.stations.indexOf('dadar')
    if (piece === null) {
      const a = ASSEMBLIES[assembly ?? 'island']
      const d = dressPlatform(a.ring, a.station, a.ref, k.kit, k.faces, a.rails)
      if (!d) return []
      // The platform itself, its top at 0 as the kit stands on it.
      const slab = new Mesh(new BoxGeometry(a.width, PLATFORM_H, 200), new MeshStandardMaterial({ color: PLATFORM_COLOR, roughness: 0.9 }))
      slab.position.y = -PLATFORM_H / 2
      return [slab, ...placeKit(k, d.placements, () => 0, d.floor)]
    }
    const label = k.faces.labels.indexOf('4|5')
    const one: KitPlacement = {
      piece,
      x: 0,
      z: 0,
      yaw: 0,
      scaleX: 1,
      tiles: {
        board_face: station,
        classic_face: station,
        canopy_face: station,
        secondary_face: station,
        roundel_face: station,
        sign_face: label,
        sign_back: k.faces.labels.indexOf('5|4'),
      },
    }
    return placeKit(k, [one], () => 0)
  }, [piece, assembly])
  return <Shown objects={meshes ?? []} upTo={piece === null ? -40 : undefined} />
}

/**
 * Objects framed by the camera as they arrive: from the side and a little
 * above, since every asset here is long and thin; `upTo` frames only the
 * part from z 0 back to it (a rake's leading coaches).
 */
function Shown({ objects, upTo }: { objects: Object3D[]; upTo?: number }) {
  const { camera, controls } = useThree() as unknown as { camera: PerspectiveCamera; controls: { target: Vector3; update(): void } | null }
  useEffect(() => {
    if (!objects.length || !controls) return
    const box = new Box3()
    for (const o of objects) box.expandByObject(o)
    if (upTo !== undefined) box.min.z = Math.max(box.min.z, upTo)
    const centre = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3())
    const across = Math.max(size.z, size.x)
    const fov = (camera.fov * Math.PI) / 180
    const fit = Math.max(across / camera.aspect, size.y * 2) / (2 * Math.tan(fov / 2))
    const dir = new Vector3(1, 0.42, 0.3).normalize()
    camera.position.copy(centre).addScaledVector(dir, fit * 1.05 + Math.max(size.x, 3))
    camera.near = Math.max(0.02, fit / 500)
    camera.far = fit * 40 + 1000
    camera.updateProjectionMatrix()
    controls.target.copy(centre)
    controls.update()
  }, [objects, upTo, camera, controls])
  return (
    <group>
      {objects.map((o) => (
        <primitive key={o.uuid} object={o} />
      ))}
    </group>
  )
}

function Viewer({ entry, level, night, doorStyles }: { entry: Entry; level: Level; night: boolean; doorStyles: number[] }) {
  LAMP_UNIFORMS.uNight.value = night ? 1 : 0
  return (
    <Canvas camera={{ position: [18, 8, 18], fov: 35, near: 0.05, far: 2000 }} dpr={[1, 2]}>
      <color attach="background" args={[night ? '#0b1020' : '#dfe6ec']} />
      <hemisphereLight args={[night ? '#3a4a70' : '#ffffff', night ? '#101418' : '#8a8470', night ? 0.7 : 1.1]} />
      <directionalLight position={[20, 30, 12]} intensity={night ? 0.35 : 1.8} color={night ? '#a9c4e6' : '#fff4e2'} />
      <gridHelper args={[400, 400, night ? '#26304a' : '#b8bcc0', night ? '#1a2236' : '#cfd4d8']} position={[0, -0.001, 0]} />
      <Suspense fallback={null}>
        {entry.kind === 'coach' && <Coach type={entry.type} level={level} doorStyles={doorStyles} />}
        {entry.kind === 'rake' && <Rake cars={entry.cars} level={level} />}
        {entry.kind === 'track' && <TrackPiece piece={entry.piece} />}
        {entry.kind === 'platform' && <PlatformPiece piece={entry.piece} assembly={entry.assembly} />}
      </Suspense>
      <OrbitControls makeDefault />
    </Canvas>
  )
}

export function AssetsPage() {
  const all = CATALOGUE.flatMap((g) => g.entries)
  const fromHash = () => all.find((e) => e.id === location.hash.slice(1))?.id ?? 'coach-C'
  const [id, setId] = useState(fromHash)
  const entry = all.find((e) => e.id === id)!
  const [level, setLevel] = useState<Level>('saloon')
  const [night, setNight] = useState(false)
  const [doors, setDoors] = useState([2, 3, 3, 8])
  useEffect(() => {
    history.replaceState(null, '', `#${id}`)
  }, [id])
  // A link to an entry, or the back button, picks it.
  useEffect(() => {
    const on = () => setId(fromHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const isCoach = entry.kind === 'coach' || entry.kind === 'rake'

  return (
    <div className="assets">
      <nav className="assets-nav">
        <a className="assets-back" href={import.meta.env.BASE_URL}>
          ← Mumbai Local
        </a>
        <h1>Our assets</h1>
        {CATALOGUE.map((g) => (
          <section key={g.group}>
            <h2>{g.group}</h2>
            {g.entries.map((e) => (
              <button key={e.id} className={e.id === id ? 'active' : ''} onClick={() => setId(e.id)}>
                {e.title}
              </button>
            ))}
          </section>
        ))}
      </nav>
      <main className="assets-main">
        <div className="assets-stage">
          {entry.kind === 'rails' ? <RailsPlan /> : <Viewer entry={entry} level={level} night={night} doorStyles={doors} />}
        </div>
        <aside className="assets-info">
          <h2>{entry.title}</h2>
          {isCoach && (
            <div className="assets-controls">
              {(['near', 'saloon', 'far'] as const).map((l) => (
                <button key={l} className={l === level ? 'active' : ''} onClick={() => setLevel(l)}>
                  {l[0].toUpperCase() + l.slice(1)}
                </button>
              ))}
              <button className={night ? 'active' : ''} onClick={() => setNight(!night)}>
                {night ? 'Night' : 'Day'}
              </button>
              <p>{LEVEL_NOTE[level]}</p>
            </div>
          )}
          {entry.kind === 'coach' && (
            <div className="assets-doors">
              {doors.map((s, k) => (
                <label key={k}>
                  Door {k + 1}{' '}
                  <select value={s} onChange={(e) => setDoors(doors.map((d, j) => (j === k ? Number(e.target.value) : d)))}>
                    {DOOR_STYLE_NAMES.map((n, i) => (
                      <option key={i} value={i}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          {(entry.kind === 'track' || entry.kind === 'platform') && (
            <dl>
              {entry.facts.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="assets-how">{entry.note}</p>
          {entry.kind !== 'rails' && <p className="assets-hint">Drag to turn, scroll to zoom, right-drag to pan.</p>}
        </aside>
      </main>
    </div>
  )
}
