/**
 * Our own assets, each to turn and look at (#79): the coach in its four
 * types, a 12- and a 15-coach rake, every piece of the track kit with its
 * measurements, the baked rails round any turnout, and the platform kit,
 * piece by piece and put together on a made-up island, and the signs,
 * equipment and overhead kits beside the line. A page of its own
 * (assets.html), so the sim loads none of it; it reuses the sim's loaders,
 * so what is shown is what the sim draws.
 */
import { Suspense, useEffect, useMemo, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Box3, BoxGeometry, BufferAttribute, BufferGeometry, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshStandardMaterial, type Object3D, type PerspectiveCamera, SRGBColorSpace, TextureLoader, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { CATALOGUE, type Assembly, type Entry, type Kit } from './catalogue'
import oheLayout from '../../scripts/ohe/layout.json'
import { coachMeshes, type Placement } from './coach-meshes'
import { RailsPlan } from './RailsPlan'
import { BASE_COACH_TYPES, baseOf, loadCoachModel, type CoachModel, type CoachModelType, type CoachPartName } from '../scene/coach-model'
import { LAMP_UNIFORMS } from '../scene/coach-livery'
import { TIER_PARTS } from '../scene/coach-fleet'
import { rakeCoaches } from '../scene/rake-coaches'
import { atlasMaterial, loadPlatformKit, placeKit } from '../scene/PlatformKit'
import { PLATFORM_COLOR, PLATFORM_H } from '../scene/StationDressing'
import { dressPlatform, RailIndex, type Placement as KitPlacement, type Pt } from '../scene/platform-layout'
import { bridgeLines, dressBridge, type FobKitInfo } from '../scene/fob-layout'

/** A kit's piece as the sim has it (public/models/<kit>/), fetched only when shown. */
const pieceGlb = async (kit: string, piece: string) =>
  (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}models/${kit}/${piece}.glb`)).scene as Group
const kitGlb = (kit: Kit, piece: string) => pieceGlb(kit, piece)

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

/** The styles an AC coach's doors can take: an AC local marks only its ladies' and divyangjan compartments. */
const AC_STYLES = [0, 2, 3]
/** A door style as an AC coach shows it: ladies of any class as ladies, the rest plain (rake-coaches.ts AC_DOOR_STYLE). */
const acStyle = (s: number) => (s === 2 ? 2 : s === 3 || s === 4 || s === 6 ? 3 : 0)
const AC_STYLE_NAMES: Record<number, string> = { 0: 'Plain', 2: 'Divyangjan', 3: 'Ladies' }

/** The parts a coach is drawn with at a level, its ads left out when they are hidden. */
const partsAt = (level: Level, ads: boolean) => LEVEL_PARTS[level].filter((p) => ads || p !== 'ads')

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

function Coach({ type, level, doorStyles, ads }: { type: CoachModelType; level: Level; doorStyles: number[]; ads: boolean }) {
  const m = useAsync(() => model(type), [type])
  const meshes = useMemo(
    () => (m ? coachMeshes(m, partsAt(level, ads), [{ matrix: new Matrix4(), doorStyles, lead: type === 'C' || type === 'C-ac' ? 1 : 0, ac: type.endsWith('-ac') ? 1 : 0 }]) : []),
    [m, level, doorStyles, type, ads],
  )
  return <Shown objects={meshes} />
}

function Rake({ cars, level, ac, ads }: { cars: 12 | 15; level: Level; ac: boolean; ads: boolean }) {
  const all = useAsync(() => Promise.all(BASE_COACH_TYPES.map((t) => model(ac ? `${t}-ac` : t))), [ac])
  const meshes = useMemo(() => {
    if (!all) return []
    const coaches = rakeCoaches(cars, ac)
    return all.flatMap((m) => {
      const at: Placement[] = coaches
        .map((c, i) => ({ c, i }))
        .filter(({ c }) => c.type === baseOf(m.type))
        .map(({ c, i }) => ({
          // Churchgate end at 0, the rake running north along −Z; a turned coach faces the other way.
          matrix: new Matrix4().makeTranslation(0, 0, -c.originM).multiply(new Matrix4().makeRotationY(c.turned ? Math.PI : 0)),
          doorStyles: c.doorStyles,
          shutEnds: c.shutEnds,
          lead: i === 0 ? 1 : 0,
          ac: ac ? 1 : 0,
        }))
      return at.length ? coachMeshes(m, partsAt(level, ads), at) : []
    })
  }, [all, cars, level, ac, ads])
  // The leading three coaches, the rest running away behind them.
  return <Shown objects={meshes} upTo={-66} />
}

function TrackPiece({ piece }: { piece: string }) {
  const scene = useAsync(async () => {
    return pieceGlb('track', piece)
  }, [piece])
  return <Shown objects={scene ? [scene] : []} />
}

/** The kilometre a post's plate shows here. */
const SHOWN_KM = 12

/**
 * A piece of the signs, lineside or overhead kit; a kilometre post's plate
 * painted from the sim's atlas, as the sim paints it.
 */
function KitPiece({ kit, piece }: { kit: Kit; piece: string }) {
  const scene = useAsync(async () => {
    const g = await kitGlb(kit, piece)
    if (kit === 'signs' && piece !== 'warning-board') {
      const base = `${import.meta.env.BASE_URL}models/signs/`
      type Grid = { tileW: number; tileH: number; cols: number; rows: number }
      const notice = piece === 'notice-board'
      const board = piece === 'track-board' || piece === 'stop-board'
      const [allFaces, atlas] = await Promise.all([
        fetch(`${base}faces.json`).then((r) => r.json() as Promise<Grid & { half: number; notices: Grid; boards: Grid & { speeds: number[]; stop: number } }>),
        new TextureLoader().loadAsync(`${base}${notice ? 'notice' : board ? 'boards' : 'km'}.png`),
      ])
      atlas.colorSpace = SRGBColorSpace
      atlas.flipY = false
      const faces: Grid = notice ? allFaces.notices : board ? allFaces.boards : allFaces
      // A track board shows a 60 km/h limit, as on the curve at Charni Road.
      const tile = notice ? 0 : piece === 'stop-board' ? allFaces.boards.stop : board ? allFaces.boards.speeds.indexOf(60) : piece === 'km-post' ? SHOWN_KM : allFaces.half
      const material = notice ? 'notice' : board ? 'board' : 'face'
      g.traverse((o) => {
        const m = o as Mesh
        if (!m.isMesh || (m.material as MeshStandardMaterial).name !== material) return
        m.material = atlasMaterial(m.material as MeshStandardMaterial, atlas, faces, 0)
        const n = m.geometry.getAttribute('position').count
        const at = new Float32Array(n * 2)
        for (let i = 0; i < n; i++) at.set([tile % faces.cols, Math.floor(tile / faces.cols)], 2 * i)
        m.geometry.setAttribute('aTile', new BufferAttribute(at, 2))
      })
    }
    // A person's skin and clothes are white in the model: one person's colours, as the sim picks them from the palettes.
    if (kit === 'people') {
      const colours: Record<string, string> = { skin: '#a06a45', top: '#3d5a80', bottom: '#5a5148', bag: '#6d2e2e' }
      if (piece === 'woman-saree') Object.assign(colours, { top: '#c2185b', bottom: '#c2185b' })
      if (piece === 'woman-salwar') Object.assign(colours, { top: '#00838f', bag: '#e8b33c' })
      g.traverse((o) => {
        const m = o as Mesh
        const mat = m.isMesh ? (m.material as MeshStandardMaterial) : null
        if (mat && colours[mat.name]) mat.color.set(colours[mat.name])
      })
    }
    return g
  }, [kit, piece])
  return <Shown objects={scene ? [scene] : []} />
}

/**
 * The overhead pieces put together as the sim puts them, on the ballast bed
 * at 0: a track carried by a mast and its arm, and 27 m on a portal across
 * three tracks, the wires running along all three and, at their near end,
 * down to anchor masts.
 */
function OheTogether() {
  const O = oheLayout
  const objects = useAsync(async () => {
    const [mast, mastI, arm, armTubes, armEnd, steady, dropEnd, bay, drop, anchor] = await Promise.all(
      ['mast', 'mast-i', 'cantilever', 'cantilever-arm', 'cantilever-end', 'steady', 'drop-end', 'portal-bay', 'drop', 'anchor'].map((p) => kitGlb('ohe', p)),
    )
    const dropTop = O.BED + O.WIRE.CATENARY + 0.35 + O.CANTILEVER.INSULATOR[1]
    const hang = (x: number, z: number) => {
      const tube = put(drop, x, z)
      tube.position.y = dropTop
      tube.scale.y = O.PORTAL.TOP - O.PORTAL.BOOM_H - dropTop
      return [put(dropEnd, x, z), tube, put(steady, x, z)]
    }
    const st = O.CANTILEVER.FACE + O.CANTILEVER.HINGE + O.CANTILEVER.INSULATOR[1]
    const tracks = [0, -4.5, -9]
    const gap = O.PLACE.MAST_GAP
    const put = (src: Group, x: number, z: number, sx = 1) => {
      const o = src.clone()
      o.position.set(x, 0, z)
      o.scale.x = sx
      return o
    }
    const wires: number[] = []
    const left = tracks[2] - gap
    const right = tracks[0] + gap
    // Each track's wires end at z 20 and run on down to an anchor mast beyond, to one side.
    const END = 20
    const R = O.ANCHOR.RUN
    const anchors: [number, number, number][] = [
      [tracks[0], right, END + R],
      [tracks[1], left, END + R + 10],
      [tracks[2], left, END + R],
    ]
    const anchorObjs = anchors.map(([x, ax, az]) => {
      const dx = ax - x
      const dz = az - END
      const l = Math.hypot(dx, dz)
      const o = anchor.clone()
      o.position.set(ax, 0, az)
      o.rotation.y = Math.atan2(-dz / l, dx / l)
      const ix = ax - (dx / l) * 0.8
      const iz = az - (dz / l) * 0.8
      wires.push(x, O.BED + O.WIRE.CONTACT, END, ix, O.BED + O.ANCHOR.CONTACT_AT, iz)
      wires.push(x, O.BED + O.WIRE.CATENARY, END, ix, O.BED + O.ANCHOR.CATENARY_AT, iz)
      return o
    })
    for (const x of tracks) {
      for (const h of [O.WIRE.CONTACT, O.WIRE.CATENARY]) wires.push(x, O.BED + h, END, x, O.BED + h, -50)
      for (let z = END - O.WIRE.DROPPER; z >= -50; z -= O.WIRE.DROPPER) wires.push(x, O.BED + O.WIRE.CONTACT, z, x, O.BED + O.WIRE.CATENARY, z)
    }
    const geo = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(wires), 3))
    // Turned a quarter so the page's camera, from the side, sees the arm and boom broadside.
    const all = new Group()
    all.rotation.y = Math.PI / 2
    all.add(
      put(mastI, right, 0),
      put(arm, right, 0),
      put(armTubes, right - st, 0, (gap - st) / (O.CANTILEVER.REACH - st)),
      put(armEnd, tracks[0], 0),
      put(steady, tracks[0], 0),
      put(mast, right, -27),
      put(mast, left, -27),
      ...Array.from({ length: Math.round((right - left) / O.PORTAL.BAY) }, (_, k, a = Math.round((right - left) / O.PORTAL.BAY)) =>
        put(bay, left + ((right - left) * k) / a, -27, (right - left) / a / O.PORTAL.BAY),
      ),
      ...tracks.flatMap((x) => hang(x, -27)),
      ...anchorObjs,
      new LineSegments(geo, new LineBasicMaterial({ color: '#80848a' })),
    )
    all.updateMatrixWorld(true)
    return [all]
  }, [])
  return <Shown objects={objects ?? []} />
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
const ASSEMBLIES: Record<Exclude<Assembly, 'bridge'>, { ring: Pt[]; rails: RailIndex; station: string; ref: string; width: number }> = {
  island: { ring: ISLAND, rails: ISLAND_RAILS, station: 'dadar', ref: '4;5', width: 10 },
  butterfly: { ring: ISLAND, rails: ISLAND_RAILS, station: 'bandra', ref: '4;5', width: 10 },
  side: { ring: SIDE, rails: SIDE_RAILS, station: 'dadar', ref: '1', width: 8 },
}

// The bridge's Station: a side platform 6 m wide, a track, an island 10 m wide, a track.
const BRIDGE_PLATFORMS: { ring: Pt[]; stationId: string; width: number; x: number }[] = [
  { x: -13, width: 6 },
  { x: 0, width: 10 },
].map(({ x, width }) => ({
  ring: [
    [x - width / 2, 100],
    [x + width / 2, 100],
    [x + width / 2, -100],
    [x - width / 2, -100],
  ],
  stationId: 'dadar',
  width,
  x,
}))
const BRIDGE_RAILS = new RailIndex([-7.5, 7.5].map((x): Pt[] => [[x, 120], [x, -120]]))

/** The made-up Station's platforms dressed, with a foot-over-bridge across them, by the sim's own layouts. */
async function bridgeAssembly(k: Awaited<ReturnType<typeof loadPlatformKit>>) {
  const fob = (await fetch(`${import.meta.env.BASE_URL}models/fob/kit.json`).then((r) => r.json())) as FobKitInfo
  const [line] = bridgeLines(BRIDGE_PLATFORMS, [], fob.place)
  const bridge = dressBridge(line, BRIDGE_PLATFORMS, fob, BRIDGE_RAILS)
  const out: Object3D[] = []
  for (const p of BRIDGE_PLATFORMS) {
    const d = dressPlatform(p.ring, p.stationId, p === BRIDGE_PLATFORMS[0] ? '1' : '2;3', k.kit, k.faces, BRIDGE_RAILS, bridge?.clear.get(p.ring))
    const slab = new Mesh(new BoxGeometry(p.width, PLATFORM_H, 200), new MeshStandardMaterial({ color: PLATFORM_COLOR, roughness: 0.9 }))
    slab.position.set(p.x, -PLATFORM_H / 2, 0)
    out.push(slab, ...placeKit(k, d?.placements ?? [], () => 0, d?.floor))
  }
  if (bridge) out.push(...placeKit(k, bridge.placements, () => 0))
  return out
}

/**
 * A platform piece as the sim paints it, or (an assembly) a whole made-up
 * platform dressed by the sim's own layout.
 */
function PlatformPiece({ piece, assembly }: { piece: string | null; assembly?: Assembly }) {
  const meshes = useAsync(async () => {
    const k = await loadPlatformKit()
    const station = k.faces.stations.indexOf('dadar')
    if (piece === null && assembly === 'bridge') return bridgeAssembly(k)
    if (piece === null) {
      const a = ASSEMBLIES[assembly === undefined || assembly === 'bridge' ? 'island' : assembly]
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
    // A stall shows the first name of its kind, its body painted as that name's.
    const kind = piece.startsWith('stall-') && k.station ? k.station.stallKinds.indexOf(piece.slice(6)) : -1
    if (kind >= 0 && k.station) {
      one.tiles = { ...one.tiles, stall_face: kind }
      one.paint = { st_stall: k.station.stallBodies[kind] }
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

function Viewer({ entry, level, night, doorStyles, ads }: { entry: Entry; level: Level; night: boolean; doorStyles: number[]; ads: boolean }) {
  LAMP_UNIFORMS.uNight.value = night ? 1 : 0
  return (
    <Canvas camera={{ position: [18, 8, 18], fov: 35, near: 0.05, far: 2000 }} dpr={[1, 2]}>
      <color attach="background" args={[night ? '#0b1020' : '#dfe6ec']} />
      <hemisphereLight args={[night ? '#3a4a70' : '#ffffff', night ? '#101418' : '#8a8470', night ? 0.7 : 1.1]} />
      <directionalLight position={[20, 30, 12]} intensity={night ? 0.35 : 1.8} color={night ? '#a9c4e6' : '#fff4e2'} />
      <gridHelper args={[400, 400, night ? '#26304a' : '#b8bcc0', night ? '#1a2236' : '#cfd4d8']} position={[0, -0.001, 0]} />
      <Suspense fallback={null}>
        {entry.kind === 'coach' && <Coach type={entry.type} level={level} doorStyles={doorStyles} ads={ads} />}
        {entry.kind === 'rake' && <Rake cars={entry.cars} level={level} ac={!!entry.ac} ads={ads} />}
        {entry.kind === 'track' && <TrackPiece piece={entry.piece} />}
        {entry.kind === 'platform' && <PlatformPiece piece={entry.piece} assembly={entry.assembly} />}
        {entry.kind === 'kit' && (entry.piece ? <KitPiece kit={entry.kit} piece={entry.piece} /> : <OheTogether />)}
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
  const [ads, setAds] = useState(true)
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
  const acCoach = entry.kind === 'coach' && entry.type.endsWith('-ac')
  // An AC coach shows the doors as an AC local marks them; the choices are kept for the others.
  const shownDoors = acCoach ? doors.map(acStyle) : doors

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
          {entry.kind === 'rails' ? <RailsPlan /> : <Viewer entry={entry} level={level} night={night} doorStyles={shownDoors} ads={ads} />}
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
              <button className={ads ? 'active' : ''} aria-pressed={ads} onClick={() => setAds(!ads)}>
                Ads
              </button>
              <p>{LEVEL_NOTE[level]}</p>
            </div>
          )}
          {entry.kind === 'coach' && (
            <div className="assets-doors">
              {shownDoors.map((s, k) => (
                <label key={k}>
                  Door {k + 1}{' '}
                  <select value={s} onChange={(e) => setDoors(doors.map((d, j) => (j === k ? Number(e.target.value) : d)))}>
                    {acCoach
                      ? AC_STYLES.map((i) => (
                          <option key={i} value={i}>
                            {AC_STYLE_NAMES[i]}
                          </option>
                        ))
                      : DOOR_STYLE_NAMES.map((n, i) => (
                          <option key={i} value={i}>
                            {n}
                          </option>
                        ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          {(entry.kind === 'track' || entry.kind === 'platform' || entry.kind === 'kit') && (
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
