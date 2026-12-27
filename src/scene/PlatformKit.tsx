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
import { dressPlatform, RailIndex, type FaceIndex, type FloorBand, type Placement, type PlatformKitInfo, type Pt, type StationKitInfo } from './platform-layout'
import type { BridgeDressing, BridgeLine } from './fob-layout'

const base = `${import.meta.env.BASE_URL}models/platform/`
/** Built and shown within this of the camera, and only below SHOW_BELOW_M. */
const NEAR_M = 1400
const SHOW_BELOW_M = 700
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
] as const
/** The foot-over-bridge kit's pieces (`pnpm bake:fob`), drawn with the platforms they cross. */
const fobBase = `${import.meta.env.BASE_URL}models/fob/`
export const FOB_PIECES = ['fob-span', 'fob-span-truss', 'fob-pier', 'fob-stair'] as const
/** The station equipment kit's pieces (`pnpm bake:station`, #129): stalls, coolers, bins and shelters on the platforms, the entrances' offices, machines and indicators. */
const stationBase = `${import.meta.env.BASE_URL}models/station/`
export const STATION_PIECES = ['booking-office', 'atvm', 'entrance-indicator', 'stall-snack', 'stall-chai', 'stall-juice', 'stall-book', 'osop', 'stall-canteen', 'water-cooler', 'dustbin', 'shelter'] as const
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
const PLATFORM_FACES: Record<string, { atlas: string; glow: number }> = {
  board_face: { atlas: 'board', glow: 0 },
  classic_face: { atlas: 'classic', glow: 0 },
  canopy_face: { atlas: 'canopy', glow: 0 },
  secondary_face: { atlas: 'secondary', glow: 0 },
  roundel_face: { atlas: 'roundel', glow: 0 },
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

const FACE_ATLAS = { ...PLATFORM_FACES, ...STATION_FACES }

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
const PAINTED = new Set(['roof', 'fob_roof', 'st_stall'])

export interface Kitset {
  kit: PlatformKitInfo
  faces: Faces
  pieces: Map<string, Part[]>
  floor: MeshStandardMaterial
  tubes: MeshStandardMaterial[]
  /** Every material's baked colour, by name: what a painted part takes. */
  colors: Map<string, Color>
  /** The station equipment kit's measurements, when it loaded. */
  station: StationKitInfo | null
}

/** A material showing one tile of its atlas per instance (attribute aTile). */
export function atlasMaterial(m: MeshStandardMaterial, tex: Texture, a: Atlas, glow: number): MeshStandardMaterial {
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
  }
  out.customProgramCacheKey = () => `atlas-${a.cols}x${a.rows}`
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
        if (face) material = atlasMaterial(src, tex.get(face.atlas)!, faces[face.atlas] as Atlas, face.glow)
        else {
          material = src.clone()
          // No environment map to shine with: dull the steel.
          material.metalness = Math.min(material.metalness, 0.35)
          if (src.name === 'tube') {
            material.emissive = new Color('#f4f8ff')
            material.emissiveIntensity = 0
            tubes.push(material)
          }
        }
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
  const floor = new MeshStandardMaterial({
    map: floorTex,
    roughness: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: DoubleSide,
  })
  return {
    kit,
    faces,
    pieces,
    floor,
    tubes,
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
  g.computeVertexNormals()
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
  for (const p of s.outlines) {
    const d = dressPlatform(p.ring, p.stationId, p.ref, k.kit, k.faces, rails, clear.get(p.ring), k.station ?? undefined)
    if (!d) continue
    placements.push(...d.placements)
    bands.push(...d.floor)
  }
  const top = (x: number, z: number) => heightfield.railY(x, z) + PLATFORM_H
  for (const o of placeKit(k, placements, top, bands)) group.add(o)
  const equipment = new Set<string>(STATION_PIECES)
  s.equipment = placements.filter((p) => equipment.has(p.piece)).map(({ piece, x, z }) => ({ piece, x, z }))
  return group
}

/** Every placement as instanced meshes, standing on `top`; the floor bands as one ribbon. */
export function placeKit(k: Kitset, placements: Placement[], top: (x: number, z: number) => number, bands: FloorBand[] = []): Mesh[] {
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
      const tiles = part.face ? new Float32Array(list.length * 2) : null
      const atlas = part.face ? (k.faces[FACE_ATLAS[part.face].atlas] as Atlas) : null
      list.forEach((p, i) => {
        at.set(p.x, p.ground ? top(p.ground[0], p.ground[1]) : top(p.x, p.z), p.z)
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
}: {
  platforms: PlatformOutline[]
  /** Each Station's foot-over-bridges, placed (fob-layout.ts). */
  bridges?: { line: BridgeLine; dressing: BridgeDressing }[]
  rails: [number, number][][]
  heightfield: Heightfield
  night: number
}) {
  const camera = useThree((s) => s.camera)
  const root = useMemo(() => new Group(), [])
  const state = useRef<{ kitset: Kitset | null; loading: boolean; index: RailIndex | null }>({ kitset: null, loading: false, index: null })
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
          root.remove(s.group)
          s.group.traverse((o) => {
            if (o instanceof InstancedMesh && o.geometry.getAttribute('aTile')) o.geometry.dispose()
            else if (o instanceof Mesh && !(o instanceof InstancedMesh)) o.geometry.dispose()
          })
          s.group = null
        }
    }
  }, [stations, root])

  useFrame(() => {
    const s = state.current
    const { x, y, z } = camera.position
    const low = y < SHOW_BELOW_M
    let near: Station | null = null
    let nearD = Infinity
    for (const st of stations) {
      const d = Math.hypot(st.centre[0] - x, st.centre[1] - z)
      if (st.group) st.group.visible = low && d < NEAR_M
      else if (low && d < NEAR_M && d < nearD) {
        near = st
        nearD = d
      }
    }
    if (!near) return
    if (!s.kitset) {
      if (!s.loading) {
        s.loading = true
        loadPlatformKit()
          .then((k) => (s.kitset = k))
          .catch((err) => console.error('platform kit failed to load, the platforms stand bare:', err))
      }
      return
    }
    s.index ??= new RailIndex(rails)
    near.group = buildGroup(near, s.kitset, s.index, heightfield)
    root.add(near.group)
  })

  // The roofs' tube lights, on at night.
  useFrame(() => {
    const k = state.current.kitset
    if (k) for (const t of k.tubes) t.emissiveIntensity = night * 2.5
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
        return stations.flatMap((s) => s.bridges.map((b) => ({ station: s.key, ends: b.ends, stairs: b.stairs.map((st) => st.foot), entrances: b.entrances.map((e) => e.office) })))
      },
      /** Where each built Station's equipment stands (#129): stalls, coolers, bins, shelters, offices, machines, indicators. */
      get equipment() {
        return Object.fromEntries(stations.filter((s) => s.equipment).map((s) => [s.key, s.equipment]))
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
