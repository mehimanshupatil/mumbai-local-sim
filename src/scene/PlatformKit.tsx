/**
 * The platform kit (`pnpm bake:platform`) on every real OSM platform: roofs,
 * columns, benches, name boards, roundels, number boards, indicators, train
 * boards, clocks and the floor's edge band, placed by platform-layout.ts.
 *
 * The kit is loaded once and kept for the page's life (loadPlatformKit, which
 * the assets page shares). Each Station's platforms are one group, built the first time the camera
 * comes within NEAR_M of it (one group a frame, so nothing stalls) and shown
 * only while it stays near and low. In a group, every part of every piece is
 * one InstancedMesh; a face's tile in its atlas (which Station, which number)
 * is an instance attribute, so the whole Route's boards share one material.
 */
import { loading } from '../loading/progress'
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type Texture,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { Heightfield } from './heightfield'
import type { PlatformOutline } from './railway-context'
import { PLATFORM_H } from './StationDressing'
import { SHED_STYLE, shedReach, trainSheds } from './shed-layout'
import { dressPlatform, RailIndex, type FaceIndex, type FloorBand, type Placement, type PlatformKitInfo, type Pt, type StationKitInfo } from './platform-layout'
import type { BridgeDressing, BridgeLine } from './fob-layout'
import type { Timetable } from '../sim/simulate'
import { formatSimTime } from '../sim/clock'
import { simClock } from './sim-clock'
import { boardLines, boardTrains, entranceTrains, stationTrains, type BoardTrain } from './board-rows'
import { drawClock, drawEntrance, drawIndicator, drawTrainBoard, LiveAtlas, type BoardField } from './live-boards'
import { LAMP_UNIFORMS } from './coach-livery'
import { bindTubeLightMaps, LIT_MAPS, TUBE_UNIFORMS, tubeLightMap, type TubeLightMap, withFobGlow, withTubeLight } from './tube-light'
import { weatherSurface } from './surface-weather'
import { platformPeople, peopleShare, type PersonSpot, type PlatformSide } from './platform-people'
import { loadPeopleKit, StationPeople, type PeopleKit } from './people-meshes'
import { crowding } from '../sim/crowding'
import { fnv1a } from './hash'
import { vertexNormals } from './vertex-normals'

const base = `${import.meta.env.BASE_URL}models/platform/`
/** Built and shown within this of the camera, and only below SHOW_BELOW_M. */
const NEAR_M = 1400
const SHOW_BELOW_M = 700
/** A lit name board's glow at full night, of its own face's colour. */
const NIGHT_BOARD = 0.6
/** The tubes' light on the platforms at full night (tube-light.ts). */
const TUBE_STRENGTH = 7
/** A platform's glow from afar at full night, where its Station's kit is not built (tube-light.ts' farGlow). */
const FAR_GLOW = 0.9
/** The light under a foot-over-bridge's roof from its own tubes at full night (tube-light.ts' withFobGlow). */
const FOB_GLOW = 0.55
/** The foot-over-bridges' materials its tubes light: all but the tubes, the roof's tops and the piers' paint. */
const FOB_LIT = (name: string) => /^(fob_|esc_|lift_)/.test(name) && !['fob_tube', 'fob_roof', 'fob_roof_bright', 'fob_red', 'fob_white'].includes(name)

/** A built Station's boards go live within this of the camera (#171); further off they show their idle faces. */
const LIVE_M = 700
/** The people on a built Station's platforms are drawn within this of the camera. */
const PEOPLE_M = 700
/** What stands on a platform, for the people to keep clear of: everything but the roof and what hangs from it. */
const OVERHEAD = /bay|fan|roundel|roof-end|hanger|clock|indicator|train-board/
/** A live tile's width in pixels; its height keeps the idle atlas's shape. */
const LIVE_TILE_W = 512

/** What the live boards read (#171): where each Line's trains stop at each Station (stop-marks.ts), the timetables, the Stations' names. */
export interface LiveData {
  marks: { stationId: string; lineId: number; run: Pt[] }[]
  timetables: Timetable[]
  names: Map<string, string>
}

/** The boards drawn live, by piece: their faces, the idle atlas they replace, their glow. */
const LIVE_PIECES: Record<string, { faces: string[]; atlas: string; glow: number }> = {
  'indicator-1': { faces: ['indicator1_face', 'indicator1_back'], atlas: 'indicator1Idle', glow: 0.9 },
  'indicator-2': { faces: ['indicator2_face', 'indicator2_back'], atlas: 'indicator2Idle', glow: 0.9 },
  'train-board': { faces: ['train_board_face', 'train_board_back'], atlas: 'trainBoardIdle', glow: 0.3 },
  'entrance-indicator': { faces: ['entrance_face'], atlas: 'entrance', glow: 0.6 },
}
export const PIECES = [
  'canopy-bay',
  'canopy-bay-striped',
  'canopy-bay-single',
  'canopy-bay-valley',
  'canopy-bay-single-striped',
  'canopy-board',
  'canopy-column',
  'canopy-fan',
  'bench-island',
  'bench-side',
  'bench-row',
  'name-board',
  'name-board-classic',
  'secondary-board',
  'roundel',
  'number-sign',
  'indicator-1',
  'indicator-2',
  'train-board',
  'clock',
  'shed-arch-bay',
  'shed-arch-end',
  'shed-arch-column',
  'shed-ridge-bay',
  'shed-ridge-column',
  'shed-ridge-hanger',
  'lamp-post',
  'lamp-post-single',
] as const
/** The foot-over-bridge kit's pieces (`pnpm bake:fob`), drawn with the platforms they cross. */
const fobBase = `${import.meta.env.BASE_URL}models/fob/`
export const FOB_PIECES = ['fob-span', 'fob-span-truss', 'fob-pier', 'fob-stair', 'fob-escalator', 'fob-lift', 'fob-ramp'] as const
/** The station equipment kit's pieces (`pnpm bake:station`, #129): stalls, coolers, bins and shelters on the platforms, the entrances' offices, machines and indicators. */
const stationBase = `${import.meta.env.BASE_URL}models/station/`
export const STATION_PIECES = ['booking-office', 'atvm', 'entrance-indicator', 'stall-snack', 'stall-chai', 'stall-juice', 'stall-book', 'osop', 'stall-canteen', 'water-cooler', 'dustbin', 'shelter', 'back-railing', 'back-sheet', 'handcart-banana', 'handcart-fruit', 'handcart-snack', 'hawker-spread', 'hawker-stall'] as const
/** The station kit's faces: its own atlases, in its own folder. */
const STATION_FACES: Record<string, { atlas: string; glow: number }> = {
  office_face: { atlas: 'office', glow: 0 },
  entrance_face: { atlas: 'entrance', glow: 0.6 },
  stall_face: { atlas: 'stalls', glow: 0 },
  osop_face: { atlas: 'osop', glow: 0 },
  osop_side: { atlas: 'osop-side', glow: 0 },
  canteen_face: { atlas: 'canteen', glow: 0 },
  canteen_price: { atlas: 'canteen-price', glow: 0 },
}

/** Face material → the atlas it shows (faces.json) and how much it lights itself. */
const PLATFORM_FACES: Record<string, { atlas: string; glow: number; night?: number }> = {
  // The newer name boards, roof-end boards, secondary boards and roundels are lit from
  // within after dark; the classic painted board only by the lamp over it.
  board_face: { atlas: 'board', glow: 0, night: NIGHT_BOARD },
  classic_face: { atlas: 'classic', glow: 0, night: NIGHT_BOARD * 0.35 },
  canopy_face: { atlas: 'canopy', glow: 0, night: NIGHT_BOARD },
  secondary_face: { atlas: 'secondary', glow: 0, night: NIGHT_BOARD },
  roundel_face: { atlas: 'roundel', glow: 0, night: NIGHT_BOARD },
  sign_face: { atlas: 'numbers', glow: 0.35 },
  sign_back: { atlas: 'numbers', glow: 0.35 },
  // Idle until the timetable lights them: each side's number on its plate.
  indicator1_face: { atlas: 'indicator1Idle', glow: 0.9 },
  indicator1_back: { atlas: 'indicator1Idle', glow: 0.9 },
  indicator2_face: { atlas: 'indicator2Idle', glow: 0.9 },
  indicator2_back: { atlas: 'indicator2Idle', glow: 0.9 },
  train_board_face: { atlas: 'trainBoardIdle', glow: 0.3 },
  train_board_back: { atlas: 'trainBoardIdle', glow: 0.3 },
  clock_face: { atlas: 'clock', glow: 1 },
  clock_back: { atlas: 'clock', glow: 1 },
}

const FACE_ATLAS: Record<string, { atlas: string; glow: number; night?: number }> = { ...PLATFORM_FACES, ...STATION_FACES }

interface Atlas {
  tileW: number
  tileH: number
  cols: number
  rows: number
}
type Faces = FaceIndex & Record<string, unknown> & { floorEdge: { band: number; repeat: number } }

interface Part {
  geometry: BufferGeometry
  material: MeshStandardMaterial
  /** The face material's name, when its tile is chosen per instance. */
  face?: string
  /** A material painted per instance (PAINTED): its own colour, which instances keep or swap. */
  paint?: { name: string; color: Color }
  own: Matrix4
}

/** Materials whose colour a placement may swap for another's (Placement.paint). */
const PAINTED = new Set(['roof', 'fob_roof', 'st_stall', 'hk_tarp', 'hk_cloth'])

export interface Kitset {
  kit: PlatformKitInfo
  faces: Faces
  pieces: Map<string, Part[]>
  floor: MeshStandardMaterial
  tubes: MeshStandardMaterial[]
  /** The foot-over-bridges' tubes, lit with the platforms' but not in their light maps. */
  fobTubes: MeshStandardMaterial[]
  /** Every material's baked colour, by name: what a painted part takes. */
  colors: Map<string, Color>
  /** The station equipment kit's measurements, when it loaded. */
  station: StationKitInfo | null
}

/** A material showing one tile of its atlas per instance (attribute aTile). */
export function atlasMaterial(m: MeshStandardMaterial, tex: Texture, a: Atlas, glow: number, night = 0): MeshStandardMaterial {
  const out = m.clone()
  out.map = tex
  out.color = new Color('#ffffff')
  out.metalness = 0
  if (glow > 0) {
    out.emissive = new Color('#ffffff')
    out.emissiveMap = tex
    out.emissiveIntensity = glow
  }
  out.onBeforeCompile = (shader) => {
    shader.uniforms.uTileScale = { value: [1 / a.cols, 1 / a.rows] }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aTile;\nuniform vec2 uTileScale;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = (aTile + uv) * uTileScale;\n#ifdef USE_EMISSIVEMAP\nvEmissiveMapUv = vMapUv;\n#endif')
    if (night > 0) {
      shader.uniforms.uNight = LAMP_UNIFORMS.uNight
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNight;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * ${night.toFixed(3)} * uNight;`)
    }
  }
  out.customProgramCacheKey = () => `atlas-${a.cols}x${a.rows}-${night}`
  return out
}

let kitsetLoad: Promise<Kitset> | null = null
/** The kit, loaded once and shared (the sim and the assets page). */
export function loadPlatformKit(): Promise<Kitset> {
  kitsetLoad ??= loadKitset()
  return kitsetLoad
}

async function loadKitset(): Promise<Kitset> {
  const [kit, faces] = await Promise.all([
    fetch(`${base}kit.json`).then((r) => r.json() as Promise<PlatformKitInfo>),
    fetch(`${base}faces.json`).then((r) => r.json() as Promise<Faces>),
  ])
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const textures = new TextureLoader()
  // The station kit is an extra too: without it, the platforms stand without their stalls and entrances.
  const station = await Promise.all([
    fetch(`${stationBase}kit.json`).then((r) => (r.ok ? (r.json() as Promise<StationKitInfo>) : Promise.reject(new Error(`HTTP ${r.status}`)))),
    fetch(`${stationBase}faces.json`).then((r) => (r.ok ? (r.json() as Promise<Record<string, unknown>>) : Promise.reject(new Error(`HTTP ${r.status}`)))),
    Promise.all(STATION_PIECES.map((p) => loader.loadAsync(`${stationBase}${p}.glb`))),
  ]).catch((err) => {
    console.error('the station equipment kit failed to load, the Stations have no stalls or booking offices:', err)
    return null
  })
  if (station) Object.assign(faces, Object.fromEntries(Object.entries(station[1]).filter(([k]) => k !== '_')))
  const atlasNames = [
    ...new Set(Object.values(PLATFORM_FACES).map((f) => f.atlas)),
    'floor-edge',
    ...(station ? [...new Set(Object.values(STATION_FACES).map((f) => `station/${f.atlas}`))] : []),
  ]
  const tex = new Map<string, Texture>()
  await Promise.all(
    atlasNames.map(async (n) => {
      const t = await textures.loadAsync(n.startsWith('station/') ? `${stationBase}${n.slice(8)}.png` : `${base}${n}.png`)
      t.colorSpace = SRGBColorSpace
      t.flipY = false
      t.anisotropy = 4
      tex.set(n.replace(/^station\//, ''), t)
    }),
  )
  // The bridges are extras: without their kit, the platforms stand without them.
  const fobScenes = await Promise.all(FOB_PIECES.map((p) => loader.loadAsync(`${fobBase}${p}.glb`))).catch((err) => {
    console.error('the bridge kit failed to load, the Stations have no foot-over-bridges:', err)
    return []
  })
  const names: string[] = [...PIECES, ...(fobScenes.length ? FOB_PIECES : []), ...(station ? STATION_PIECES : [])]
  const scenes = [...(await Promise.all(PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)))), ...fobScenes, ...(station?.[2] ?? [])]
  const shared = new Map<string, MeshStandardMaterial>()
  const tubes: MeshStandardMaterial[] = []
  const fobTubes: MeshStandardMaterial[] = []
  const pieces = new Map<string, Part[]>()
  /** Each material's colour as baked, before PAINTED ones are whitened for instance colours. */
  const baked = new Map<string, Color>()
  names.forEach((name, i) => {
    const root = scenes[i].scene
    root.updateMatrixWorld(true)
    const parts: Part[] = []
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return
      const src = o.material as MeshStandardMaterial
      const face = FACE_ATLAS[src.name]
      let material = shared.get(src.name)
      if (!material) {
        if (face) {
          material = atlasMaterial(src, tex.get(face.atlas)!, faces[face.atlas] as Atlas, face.glow, face.night)
          // A face stands a millimetre off its board (kit.py's face()), far under what the
          // depth buffer can part from hundreds of metres: drawn a little nearer, it never
          // flickers through the board behind it.
          material.polygonOffset = true
          material.polygonOffsetFactor = -1
          material.polygonOffsetUnits = -4
        } else {
          material = src.clone()
          // No environment map to shine with: dull the steel.
          material.metalness = Math.min(material.metalness, 0.35)
          if (src.name === 'tube' || src.name === 'fob_tube') {
            material.emissive = new Color('#f4f8ff')
            material.emissiveIntensity = 0
            // A bridge's tubes light the bridge (FOB_GLOW), not the Station's light map.
            ;(src.name === 'tube' ? tubes : fobTubes).push(material)
          }
        }
        // Lit by the tubes after dark, except the tubes themselves.
        if (src.name !== 'tube' && src.name !== 'fob_tube') withTubeLight(material)
        if (FOB_LIT(src.name)) withFobGlow(material, { under: src.name === 'fob_roof_under' })
        shared.set(src.name, material)
        baked.set(src.name, material.color.clone())
        if (PAINTED.has(src.name)) material.color = new Color('#ffffff')
      }
      parts.push({
        geometry: o.geometry,
        material,
        face: face ? src.name : undefined,
        paint: PAINTED.has(src.name) ? { name: src.name, color: baked.get(src.name)! } : undefined,
        own: o.matrixWorld.clone(),
      })
    })
    pieces.set(name, parts)
  })
  const floorTex = tex.get('floor-edge')!
  floorTex.wrapT = RepeatWrapping
  const floor = withTubeLight(
    weatherSurface(
      new MeshStandardMaterial({
        map: floorTex,
        roughness: 0.9,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: DoubleSide,
      }),
      'paving',
    ),
    // Past the roof's tubes, the platform's own glow (as from afar), never darker.
    { farGlow: true },
  )
  return {
    kit,
    faces,
    pieces,
    floor,
    tubes,
    fobTubes,
    colors: baked,
    station: station?.[0] ?? null,
  }
}

const UP = new Vector3(0, 1, 0)

/** The floor bands of a group as one ribbon: u across from the edge, v along. */
function floorGeometry(bands: FloorBand[], y: (x: number, z: number) => number, repeat: number): BufferGeometry | null {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (const b of bands) {
    const o = pos.length / 3
    for (let i = 0; i < b.edge.length; i++) {
      const [ex, ez] = b.edge[i]
      const [ix, iz] = b.inner[i]
      pos.push(ex, y(ex, ez) + 0.01, ez, ix, y(ix, iz) + 0.01, iz)
      const v = b.along[i] / repeat
      uv.push(0, v, b.u, v)
      if (i) idx.push(o + 2 * i - 2, o + 2 * i - 1, o + 2 * i, o + 2 * i - 1, o + 2 * i + 1, o + 2 * i)
    }
  }
  if (!idx.length) return null
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  g.setIndex(idx)
  vertexNormals(g)
  // A band's edge may run either way along it, so half the bands wind face down:
  // turn every normal up, or the night's light (which lights faces turned toward
  // the tubes) left the floor black along one side of each platform.
  const normal = g.getAttribute('normal')
  for (let i = 0; i < normal.count; i++)
    if (normal.getY(i) < 0) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i))
  g.computeBoundingSphere()
  return g
}

interface Station {
  key: string
  centre: [number, number]
  outlines: PlatformOutline[]
  bridges: BridgeDressing[]
  group: Group | null
  /** Once built, where its station equipment stands (DEV readout). */
  equipment?: { piece: string; x: number; z: number }[]
  /** Once built, every placement, in the order placeKit instanced them. */
  placements?: Placement[]
  /** While its boards are live. */
  live?: LiveStation
  /** Once built, where each of its tube lights hangs (x, y, z in turn). */
  tubes?: Float32Array
  /** Once built, the light all its tubes shed on its platforms at night (tube-light.ts). */
  light?: TubeLightMap | null
  /** Once built, where its people could stand, its platforms' sides, and the Lines' direction beside each (null: both). */
  people?: { spots: PersonSpot[]; sides: PlatformSide[]; up?: (boolean | null)[]; view?: StationPeople }
}

/** A live piece's boards: their atlas, and each instanced mesh's idle material and tiles, put back when it goes idle. */
interface LiveKind {
  piece: string
  atlas: LiveAtlas
  boards: Placement[]
  /** Each board's Lines (indicators and train boards) and platform label (indicators). */
  lines: number[][]
  labels: string[]
  materials: MeshStandardMaterial[]
  swaps: { mesh: InstancedMesh; material: MeshStandardMaterial; tiles: BufferAttribute | InstancedBufferAttribute }[]
}

interface LiveStation {
  kinds: LiveKind[]
  /** The Station's Lines' platform labels, for the entrance's PF column. */
  platformOf: Map<number, string>
  /** What each kind last drew, so a texture is uploaded only when it changes. */
  drawn: Map<string, string>
  minute: number
  /** This minute's trains, and the kinds still to redraw for it: one a frame, so no frame stalls. */
  trains: BoardTrain[]
  dirty: number[]
}

/** Swap a built Station's live boards onto canvases of their own, each board a tile. */
function goLive(st: Station, k: Kitset, data: LiveData): LiveStation {
  const marks = data.marks.filter((m) => m.stationId === st.key)
  const kinds: LiveKind[] = []
  const platformOf = new Map<number, string>()
  for (const [piece, spec] of Object.entries(LIVE_PIECES)) {
    const boards = (st.placements ?? []).filter((p) => p.piece === piece)
    if (!boards.length) continue
    const idle = k.faces[spec.atlas] as Atlas | undefined
    if (!idle) continue
    const atlas = new LiveAtlas(LIVE_TILE_W, Math.round((LIVE_TILE_W * idle.tileH) / idle.tileW), boards.length)
    const shape: Atlas = { tileW: atlas.tileW, tileH: atlas.tileH, cols: atlas.cols, rows: atlas.rows }
    const tiles = new Float32Array(boards.length * 2)
    boards.forEach((_, i) => {
      tiles[2 * i] = i % atlas.cols
      tiles[2 * i + 1] = Math.floor(i / atlas.cols)
    })
    const lines = boards.map((p) => (p.beside ? boardLines(p.beside, marks) : []))
    const labels = boards.map((p) => {
      const t = p.tiles?.[spec.faces[0]]
      return piece.startsWith('indicator') && t !== undefined ? (k.faces.singles[t] ?? '') : ''
    })
    lines.forEach((ls, i) => labels[i] && ls.forEach((l) => platformOf.has(l) || platformOf.set(l, labels[i])))
    const kind: LiveKind = { piece, atlas, boards, lines, labels, materials: [], swaps: [] }
    const made = new Map<string, MeshStandardMaterial>()
    st.group?.traverse((o) => {
      if (!(o instanceof InstancedMesh) || o.count !== boards.length) return
      const src = o.material as MeshStandardMaterial
      if (!spec.faces.includes(src.name)) return
      let m = made.get(src.name)
      if (!m) {
        m = atlasMaterial(src, atlas.texture, shape, spec.glow)
        made.set(src.name, m)
        kind.materials.push(m)
      }
      kind.swaps.push({ mesh: o, material: src, tiles: o.geometry.getAttribute('aTile') as InstancedBufferAttribute })
      o.material = m
      o.geometry.setAttribute('aTile', new InstancedBufferAttribute(tiles, 2))
    })
    kinds.push(kind)
  }
  return { kinds, platformOf, drawn: new Map(), minute: -1, trains: [], dirty: [] }
}

/** Put a Station's boards back on their idle faces. */
function goIdle(live: LiveStation) {
  for (const kind of live.kinds) {
    for (const { mesh, material, tiles } of kind.swaps) {
      mesh.material = material
      mesh.geometry.setAttribute('aTile', tiles)
    }
    for (const m of kind.materials) m.dispose()
    kind.atlas.dispose()
  }
}

/** A board's destination, as its field shows it. */
const upper = (data: LiveData, id: string) => (data.names.get(id) ?? id).toUpperCase()

/** Redraw one of a live Station's kinds of board from this minute's trains, uploading it only when its rows changed. */
function drawLive(live: LiveStation, kind: LiveKind, data: LiveData) {
  const trains = live.trains
  {
    const { atlas, boards } = kind
    // Each board's content first, so an unchanged kind is not redrawn.
    const content = boards.map((_, i): { rows?: string[][]; fields?: BoardField[][] } => {
      if (kind.piece === 'entrance-indicator')
        return { rows: entranceTrains(trains, 3).map((tr) => [live.platformOf.get(tr.lineId) ?? '', tr.time, upper(data, tr.terminusId), tr.type, String(tr.cars)]) }
      const n = kind.piece === 'indicator-2' ? 2 : 1
      if (kind.piece.startsWith('indicator')) return { rows: boardTrains(trains, kind.lines[i], n).map((tr) => [upper(data, tr.terminusId), tr.time, tr.type, String(tr.due)]) }
      const tr: BoardTrain | undefined = boardTrains(trains, kind.lines[i], 1)[0]
      if (!tr) return { fields: [] }
      const halts = tr.halts.map((h) => upper(data, h))
      const fields: BoardField[][] = [
        [
          { text: upper(data, tr.terminusId), at: 0 },
          { text: tr.time, at: 0.44 },
          { text: tr.type, at: 0.62 },
          { text: `${tr.cars} CAR`, at: 0.74 },
        ],
      ]
      for (let r = 0; r < 3; r++) {
        const three = halts.slice(r * 3, r * 3 + 3)
        if (three.length) fields.push(three.map((h, j) => ({ text: h, at: j / 3 })))
      }
      return { fields }
    })
    const sig = JSON.stringify(content)
    if (live.drawn.get(kind.piece) === sig) return
    live.drawn.set(kind.piece, sig)
    content.forEach((c, i) => {
      const [x, y] = atlas.at(i)
      if (kind.piece === 'entrance-indicator') drawEntrance(atlas.ctx, x, y, atlas.tileW, atlas.tileH, c.rows ?? [])
      else if (kind.piece === 'train-board') drawTrainBoard(atlas.ctx, x, y, atlas.tileW, atlas.tileH, c.fields ?? [])
      else drawIndicator(atlas.ctx, x, y, atlas.tileW, atlas.tileH, kind.piece === 'indicator-2' ? 2 : 1, kind.labels[i] || '', c.rows ?? [])
    })
    atlas.texture.needsUpdate = true
  }
}

function buildGroup(s: Station, k: Kitset, rails: RailIndex, heightfield: Heightfield): Group {
  const group = new Group()
  group.name = `platforms:${s.key}`
  const placements: Placement[] = []
  const bands: FloorBand[] = []
  // The bridges first: their stairs keep stretches of the platforms clear.
  const clear = new Map<Pt[], [number, number][]>()
  for (const b of s.bridges) {
    placements.push(...b.placements)
    for (const [ring, c] of b.clear) clear.set(ring, [...(clear.get(ring) ?? []), ...c])
  }
  const shed = SHED_STYLE[s.key]
  const decks = s.bridges.map((b) => b.ends)
  const rings = s.outlines.map((p) => p.ring)
  const people: { spots: PersonSpot[]; sides: PlatformSide[] } = { spots: [], sides: [] }
  for (const [i, p] of s.outlines.entries()) {
    // Under a ridge shed, its bays in place of the platform's own roof.
    const under = shed === 'ridge' && k.kit.shed ? shedReach(rings, i, k.kit.shed, decks) : undefined
    const d = dressPlatform(p.ring, p.stationId, p.ref, k.kit, k.faces, rails, clear.get(p.ring), k.station ?? undefined, under)
    if (!d) continue
    placements.push(...d.placements)
    bands.push(...d.floor)
    // Where its people could stand, clear of what stands on it.
    const standing = d.placements.filter((q) => !OVERHEAD.test(q.piece)).map((q): Pt => [q.x, q.z])
    const pp = platformPeople(p.ring, d.facing, clear.get(p.ring) ?? [], standing, fnv1a(`${s.key}:${i}`))
    const offset = people.sides.length
    people.sides.push(...pp.sides)
    for (const spot of pp.spots) people.spots.push({ ...spot, side: spot.side + offset })
  }
  s.people = people
  // A train shed over the tracks between its platforms, at the Stations that have one.
  if (shed === 'arch' && k.kit.shed) placements.push(...trainSheds(rings, shed, k.kit.shed, k.kit.platform.CANOPY_SHARE, decks))
  const top = (x: number, z: number) => heightfield.railY(x, z) + PLATFORM_H
  for (const o of placeKit(k, placements, top, bands, heightfield.groundY)) group.add(o)
  const equipment = new Set<string>(STATION_PIECES)
  s.equipment = placements.filter((p) => equipment.has(p.piece)).map(({ piece, x, z }) => ({ piece, x, z }))
  s.placements = placements
  // Where each tube hangs, for the night's light map: the roofs' and lamp posts' only. A stall's
  // small tube inside its box glows, but counted as a roof's it lit the stall and the floor
  // round it white.
  const tubes: number[] = []
  const m = new Matrix4()
  const c = new Vector3()
  group.traverse((o) => {
    if (!(o instanceof InstancedMesh) || !k.tubes.includes(o.material as MeshStandardMaterial)) return
    if (equipment.has(o.userData.piece)) return
    o.geometry.computeBoundingBox()
    const centre = o.geometry.boundingBox!.getCenter(new Vector3())
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m)
      c.copy(centre).applyMatrix4(m)
      tubes.push(c.x, c.y, c.z)
    }
  })
  s.tubes = new Float32Array(tubes)
  s.light?.texture.dispose()
  // (The open stretches' lamp posts carry the same tube material, so they light it too.)
  s.light = tubeLightMap(s.tubes)
  return group
}

/** Every placement as instanced meshes, standing on `top`; the floor bands as one ribbon. */
export function placeKit(k: Kitset, placements: Placement[], top: (x: number, z: number) => number, bands: FloorBand[] = [], ground: (x: number, z: number) => number = top): Mesh[] {
  const out: Mesh[] = []
  const byPiece = new Map<string, Placement[]>()
  for (const p of placements) byPiece.set(p.piece, [...(byPiece.get(p.piece) ?? []), p])
  const m = new Matrix4()
  const q = new Quaternion()
  const at = new Vector3()
  const sc = new Vector3()
  for (const [piece, list] of byPiece) {
    for (const part of k.pieces.get(piece) ?? []) {
      const mesh = new InstancedMesh(part.geometry, part.material, list.length)
      mesh.userData.piece = piece
      const tiles = part.face ? new Float32Array(list.length * 2) : null
      const atlas = part.face ? (k.faces[FACE_ATLAS[part.face].atlas] as Atlas) : null
      list.forEach((p, i) => {
        at.set(p.x, p.onGround ? ground(p.x, p.z) : p.ground ? top(p.ground[0], p.ground[1]) : top(p.x, p.z), p.z)
        q.setFromAxisAngle(UP, p.yaw)
        sc.set(p.scaleX, 1, 1)
        m.compose(at, q, sc).multiply(part.own)
        mesh.setMatrixAt(i, m)
        if (part.paint) {
          const other = p.paint?.[part.paint.name]
          mesh.setColorAt(i, (other && k.colors.get(other)) || part.paint.color)
        }
        if (tiles && atlas) {
          const t = p.tiles?.[part.face!] ?? 0
          tiles[2 * i] = t % atlas.cols
          tiles[2 * i + 1] = Math.floor(t / atlas.cols)
        }
      })
      if (tiles) {
        // The tiles differ per group, so a face's mesh carries its own copy.
        mesh.geometry = part.geometry.clone()
        mesh.geometry.setAttribute('aTile', new InstancedBufferAttribute(tiles, 2))
      }
      mesh.computeBoundingSphere()
      out.push(mesh)
    }
  }
  const floor = floorGeometry(bands, top, k.faces.floorEdge.repeat)
  if (floor) out.push(new Mesh(floor, k.floor))
  return out
}

export function PlatformKit({
  platforms,
  bridges = [],
  rails,
  heightfield,
  night,
  live,
}: {
  platforms: PlatformOutline[]
  /** Each Station's foot-over-bridges, placed (fob-layout.ts). */
  bridges?: { line: BridgeLine; dressing: BridgeDressing }[]
  rails: [number, number][][]
  heightfield: Heightfield
  night: number
  /** What the boards near the camera show live (#171); without it every board stays idle. */
  live?: LiveData
}) {
  const camera = useThree((s) => s.camera)
  const root = useMemo(() => new Group(), [])
  const state = useRef<{ kitset: Kitset | null; loading: boolean; index: RailIndex | null; people: PeopleKit | null }>({ kitset: null, loading: false, index: null, people: null })
  const stations = useMemo<Station[]>(() => {
    const by = new Map<string, PlatformOutline[]>()
    for (const p of platforms) {
      const key = p.stationId ?? `@${Math.round(p.ring[0][0] / 1000)},${Math.round(p.ring[0][1] / 1000)}`
      by.set(key, [...(by.get(key) ?? []), p])
    }
    return [...by.entries()].map(([key, outlines]) => {
      const pts = outlines.flatMap((o) => o.ring)
      return {
        key,
        centre: [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length] as [number, number],
        outlines,
        bridges: bridges.filter((b) => b.line.stationId === key).map((b) => b.dressing),
        group: null,
      }
    })
  }, [platforms, bridges])

  useEffect(() => {
    state.current.index = null
    return () => {
      for (const s of stations)
        if (s.group) {
          if (s.live) goIdle(s.live)
          s.live = undefined
          root.remove(s.group)
          s.group.traverse((o) => {
            if (o instanceof InstancedMesh && o.geometry.getAttribute('aTile')) o.geometry.dispose()
            else if (o instanceof Mesh && !(o instanceof InstancedMesh)) o.geometry.dispose()
          })
          s.group = null
          s.light?.texture.dispose()
          s.light = undefined
          s.people?.view?.dispose()
          s.people = undefined
        }
    }
  }, [stations, root])

  useFrame(() => {
    const s = state.current
    const { x, y, z } = camera.position
    const low = y < SHOW_BELOW_M
    let near: Station | null = null
    let nearD = Infinity
    let owed = 0
    for (const st of stations) {
      const d = Math.hypot(st.centre[0] - x, st.centre[1] - z)
      if (st.group) st.group.visible = low && d < NEAR_M
      else if (low && d < NEAR_M) {
        owed++
        if (d < nearD) {
          near = st
          nearD = d
        }
      }
    }
    // For the loading overlay (#225): the Stations near the camera whose platforms are not built yet.
    loading.owe('platforms', owed)
    if (!near) return
    if (!s.kitset) {
      if (!s.loading) {
        s.loading = true
        loadPlatformKit()
          .then((k) => (s.kitset = k))
          .catch((err) => console.error('platform kit failed to load, the platforms stand bare:', err))
        // The people are an extra: without them, the platforms stand empty.
        loadPeopleKit()
          .then((k) => (s.people = k))
          .catch((err) => console.error('the people failed to load, the platforms stand empty:', err))
      }
      return
    }
    s.index ??= new RailIndex(rails)
    near.group = buildGroup(near, s.kitset, s.index, heightfield)
    root.add(near.group)
  })

  // The people: each built Station's within PEOPLE_M, as many on each
  // side as its Line's trains are full (crowding.ts), refreshed every so often.
  const peopleFrame = useRef(0)
  useFrame(() => {
    const kit = state.current.people
    if (!kit || peopleFrame.current++ % 20) return
    const t = simClock.t
    const { x, z } = camera.position
    for (const st of stations) {
      const pp = st.people
      if (!st.group || !pp || !pp.spots.length) continue
      if (!pp.view) {
        pp.view = new StationPeople(kit, pp.spots, (px, pz) => heightfield.railY(px, pz) + PLATFORM_H)
        for (const m of pp.view.meshes) st.group.add(m)
      }
      if (!pp.up && live) {
        const marks = live.marks.filter((m) => m.stationId === st.key)
        pp.up = pp.sides.map((side) => {
          const lines = boardLines(side, marks)
          const up = lines.filter((l) => l % 2 === 1).length
          return up === lines.length && up ? true : up === 0 && lines.length ? false : null
        })
      }
      const near = st.group.visible && Math.hypot(st.centre[0] - x, st.centre[1] - z) < PEOPLE_M
      pp.view.show(
        pp.sides.map((_, i) => {
          if (!near) return 0
          const up = pp.up?.[i] ?? null
          return peopleShare(up === null ? Math.max(crowding(t, 'up'), crowding(t, 'down')) : crowding(t, up ? 'up' : 'down'))
        }),
        x,
        z,
      )
    }
  })

  // The live boards (#171): every clock shows the sim's time; a built Station's
  // indicators, train boards and entrance indicators list its trains while the
  // camera is within LIVE_M, redrawn a sim-minute at a time.
  const clock = useRef<{ atlas: LiveAtlas; shown: string } | null>(null)
  useFrame(() => {
    const k = state.current.kitset
    if (!k) return
    const t = simClock.t
    if (!clock.current) {
      const idle = k.faces.clock as Atlas
      const atlas = new LiveAtlas(idle.tileW, idle.tileH, 1)
      for (const part of k.pieces.get('clock') ?? [])
        if (part.face) {
          part.material.map = atlas.texture
          part.material.emissiveMap = atlas.texture
          part.material.needsUpdate = true
        }
      clock.current = { atlas, shown: '' }
    }
    const time = formatSimTime(t)
    if (clock.current.shown !== time) {
      const { atlas } = clock.current
      drawClock(atlas.ctx, 0, 0, atlas.tileW, atlas.tileH, time)
      atlas.texture.needsUpdate = true
      clock.current.shown = time
    }
    if (!live) return
    const { x, z } = camera.position
    const minute = Math.floor(t / 60)
    for (const st of stations) {
      const near = !!st.group?.visible && live.names.has(st.key) && Math.hypot(st.centre[0] - x, st.centre[1] - z) < LIVE_M
      if (near && !st.live) st.live = goLive(st, k, live)
      else if (!near && st.live) {
        goIdle(st.live)
        st.live = undefined
      }
      if (st.live && st.live.minute !== minute) {
        st.live.minute = minute
        st.live.trains = stationTrains(live.timetables, st.key, t)
        st.live.dirty = st.live.kinds.map((_, i) => i)
      }
      const next = st.live?.dirty.shift()
      if (st.live && next !== undefined) drawLive(st.live, st.live.kinds[next], live)
    }
  })
  useEffect(() => () => clock.current?.atlas.dispose(), [])

  // The roofs' tube lights, on at night: their glow, and their light on the
  // platforms from each Station's light map, the LIT_MAPS nearest Stations shown bound every few frames.
  const frame = useRef(0)
  useFrame(() => {
    const k = state.current.kitset
    if (k) for (const t of [...k.tubes, ...k.fobTubes]) t.emissiveIntensity = night * 2.5
    const on = night > 0.03
    TUBE_UNIFORMS.uFobGlow.value = on ? FOB_GLOW * night : 0
    TUBE_UNIFORMS.uTubeLight.value = on ? TUBE_STRENGTH * night : 0
    TUBE_UNIFORMS.uFarGlow.value = on ? FAR_GLOW * night : 0
    if (!on || frame.current++ % 6) return
    const { x, z } = camera.position
    const shown = stations
      .filter((st) => st.group?.visible && st.light)
      .map((st) => ({ light: st.light!, d: Math.hypot(st.centre[0] - x, st.centre[1] - z) }))
      .sort((p, q) => p.d - q.d)
      .slice(0, LIT_MAPS)
    bindTubeLightMaps(shown.map((s) => s.light))
  })

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { platformKit?: unknown }
    w.platformKit = {
      get built() {
        return stations.filter((s) => s.group).map((s) => s.key)
      },
      get shown() {
        return stations.filter((s) => s.group?.visible).map((s) => s.key)
      },
      /** Each Station's foot-over-bridges: the deck's ends, where their stairs come down and the entrances' booking offices, to aim a camera at. */
      get bridges() {
        return stations.flatMap((s) => s.bridges.map((b) => ({ station: s.key, ends: b.ends, stairs: b.stairs.map((st) => st.foot), escalators: b.escalators.map((st) => st.foot), lifts: b.lifts.map((st) => st.top), ramps: b.ramps.map((st) => st.foot), entrances: b.entrances.map((e) => e.office) })))
      },
      /** Where each built Station's equipment stands (#129): stalls, coolers, bins, shelters, offices, machines, indicators. */
      get equipment() {
        return Object.fromEntries(stations.filter((s) => s.equipment).map((s) => [s.key, s.equipment]))
      },
      /** The Stations whose boards are live (#171). */
      get live() {
        return stations.filter((s) => s.live).map((s) => s.key)
      },
      /** Each live board (#171): where it hangs, which way it faces, the Lines it serves and its platform's label. */
      get boards() {
        return stations.flatMap((s) =>
          (s.live?.kinds ?? []).flatMap((k) => k.boards.map((b, i) => ({ station: s.key, piece: k.piece, x: b.x, z: b.z, yaw: b.yaw, lines: k.lines[i], label: k.labels[i] }))),
        )
      },
      /** What every platform clock shows (#171). */
      get clock() {
        return clock.current?.shown
      },
      /** Each live kind's canvas (#171), to look at what the boards say. */
      get canvases() {
        return stations.flatMap((s) => (s.live?.kinds ?? []).map((k) => ({ station: s.key, piece: k.piece, canvas: k.atlas.canvas })))
      },
      /** Each built Station's people: how many spots, and how many stand now. */
      get people() {
        return Object.fromEntries(
          stations.filter((s) => s.people?.view).map((s) => [s.key, { spots: s.people!.spots.length, shown: s.people!.view!.people, near: s.people!.view!.near, triangles: s.people!.view!.triangles }]),
        )
      },
      get instances() {
        let n = 0
        for (const s of stations) s.group?.traverse((o) => o instanceof InstancedMesh && (n += o.count))
        return n
      },
    }
    return () => {
      delete w.platformKit
    }
  }, [stations])

  return <primitive object={root} />
}
