/**
 * The overhead equipment (#115): masts, cantilevers and portals from our own
 * kit (pnpm bake:ohe), and the wires drawn along every wired rail, all where
 * ohe-layout.ts places them. Built a TILE_M square at a time within NEAR_M
 * of the camera.
 */
import { sceneFlyover } from './scene-flyover'
import { oheWithFlyover } from './ohe-flyover'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Color,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
  Quaternion,
  Vector3,
  MathUtils,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { useFrame, useThree } from '@react-three/fiber'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { network, trackLayout } from '../app-data'
import { loadContextLayer } from './context-layers'
import type { Heightfield } from './heightfield'
import type { Pt } from './lineside-place'
import { byTile, polylinesByTile, useNearTiles } from './near-tiles'
import { overheadWires } from './overhead-wires'
import type { Ohe, OhePlace, OheWire, WireSample, OheAnchor } from './ohe-layout'
import type { Projection } from './projection'
import { corridorLocator, osmRails, type Crossing } from './railway-context'
import type { BridgeDressing } from './fob-layout'
import type { TrainTrack } from './track-geometry'

const base = `${import.meta.env.BASE_URL}models/ohe/`
const PIECES = ['mast', 'mast-i', 'cantilever', 'cantilever-arm', 'cantilever-end', 'steady', 'drop-end', 'portal-bay', 'drop', 'anchor'] as const
type Piece = (typeof PIECES)[number]
const TILE_M = 1000
const NEAR_M = 1500
/**
 * The wires' width on screen, in pixels, whatever the distance: a 12 mm wire
 * is far under a pixel from a few metres off, and drawn true it vanished,
 * where in the reference footage the wires read as a web even far off; grey, as the weathered copper is against the sky and ground both.
 */
const WIRE_PX = 1.4
/**
 * The wires' grey by day, and by night, when only the station lights catch
 * them: a dark weathered grey, nearer the ballast and the ground behind than
 * the sky, so they sit in the scene rather than drawing it over.
 */
const WIRE_DAY = new Color('#55585c')
const WIRE_NIGHT = new Color('#1c1e21')
/**
 * How much the wires show, by the camera's height over the line: near full at
 * the track, where each wire is seen against the sky, fading as it rises,
 * where a dozen of them at a fixed pixel width add up to a pale band over the
 * whole track bed.
 */
const WIRE_OPACITY_NEAR = 0.85
const WIRE_OPACITY_FAR = 0.3
const WIRE_FADE_FROM_M = 40
const WIRE_FADE_TO_M = 400

interface Kit {
  place: OhePlace
  wire: OheWire
  anchor: OheAnchor
  bed: number
  pieces: {
    mast: { height: number }
    'mast-i': { height: number }
    cantilever: { reach: number; start: number }
    'cantilever-arm': { length: number }
    'portal-bay': { bay: number; top: number }
    'drop-end': { top: number }
    drop: { girder: number }
    anchor: { contact_at: number; catenary_at: number; insulator: number }
  }
}
interface Part {
  geometry: BufferGeometry
  material: MeshStandardMaterial
  own: Matrix4
}
interface Loaded {
  kit: Kit
  parts: Map<Piece, Part[]>
  ohe: Ohe
}

function parts(root: Object3D): Part[] {
  root.updateMatrixWorld(true)
  const inv = new Matrix4().copy(root.matrixWorld).invert()
  const out: Part[] = []
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return
    const material = (o.material as MeshStandardMaterial).clone()
    material.metalness = Math.min(material.metalness, 0.15)
    out.push({ geometry: o.geometry, material, own: new Matrix4().copy(inv).multiply(o.matrixWorld) })
  })
  return out
}

/** How far either side of a foot-over-bridge's deck (its ends' chainage) the wires' supports keep clear. */
const BRIDGE_CLEAR_M = 4

async function load(projection: Projection, track: TrainTrack, allRails: Pt[][], platforms: Pt[][], crossings: Crossing[], bridges: BridgeDressing[]): Promise<Loaded> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const [kit, railway, ...scenes] = await Promise.all([
    fetch(`${base}kit.json`).then((r) => r.json() as Promise<Kit>),
    loadContextLayer('railway'),
    ...PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)),
  ])
  await new Promise((r) => setTimeout(r, 0))
  // The Harbour's rails up and over the flyover wired from their raised rail (#205).
  const ohe = oheWithFlyover(
    network,
    trackLayout,
    track,
    {
      place: kit.place,
      wire: kit.wire,
      anchor: kit.anchor,
      rails: osmRails(railway, projection, (p) => p.tunnel !== 'yes'),
      allRails,
      platforms,
      crossings,
      keepOut: keepOutOf(track, bridges),
    },
    sceneFlyover(),
  )
  return { kit, parts: new Map(PIECES.map((p, i) => [p, parts(scenes[i].scene)])), ohe }
}

/** The chainage each bridge's deck covers, from its two ends, widened by BRIDGE_CLEAR_M. */
function keepOutOf(track: TrainTrack, bridges: BridgeDressing[]): { fromM: number; toM: number }[] {
  const locate = corridorLocator(track)
  const out: { fromM: number; toM: number }[] = []
  for (const b of bridges) {
    const cs = b.ends.flatMap(([x, z]) => locate(x, z)?.chainageM ?? [])
    if (cs.length) out.push({ fromM: Math.min(...cs) - BRIDGE_CLEAR_M, toM: Math.max(...cs) + BRIDGE_CLEAR_M })
  }
  return out.sort((a, b) => a.fromM - b.fromM)
}

const m4 = new Matrix4()
const pos = new Vector3()
const q = new Quaternion()
const scl = new Vector3()
const UP = new Vector3(0, 1, 0)
/** A piece's matrix: its local +x turned to `dir`, standing at (x, y, z), scaled. */
function pose(x: number, y: number, z: number, dir: Pt, sx = 1, sy = 1): Matrix4 {
  return m4.compose(pos.set(x, y, z), q.setFromAxisAngle(UP, Math.atan2(-dir[1], dir[0])), scl.set(sx, sy, 1)).clone()
}

function instanced(ld: Loaded, piece: Piece, matrices: Matrix4[]): InstancedMesh[] {
  if (!matrices.length) return []
  return (ld.parts.get(piece) ?? []).map((part) => {
    const inst = new InstancedMesh(part.geometry, part.material, matrices.length)
    matrices.forEach((m, i) => inst.setMatrixAt(i, m4.multiplyMatrices(m, part.own)))
    inst.computeBoundingSphere()
    inst.name = `ohe:${piece}`
    return inst
  })
}

interface TileItems {
  masts: Ohe['masts']
  cantilevers: Ohe['cantilevers']
  portals: Ohe['portals']
  wires: WireSample[][]
  anchors: Ohe['anchors']
}

function buildTile(ld: Loaded, t: TileItems, hf: Heightfield, wireMaterial: LineMaterial): Group {
  const g = new Group()
  const { kit } = ld
  // Each piece is set from its track's rail, raised by its lift where a flyover's deck carries it.
  const bed = (p: Pt, lift = 0) => hf.railY(p[0], p[1]) + lift - kit.bed
  const H = kit.pieces.mast.height
  // Masts reach from their foot to their track's bed level plus a mast's height; on a deck, from the deck.
  const mastPose = (m: Ohe['masts'][number]) => {
    const foot = m.onBed || m.lift ? hf.railY(m.x, m.z) + (m.lift ?? 0) - kit.bed : hf.groundY(m.x, m.z)
    const sy = Math.max(1, (bed(m.ref, m.lift) + H - foot) / H)
    return { foot, sy, matrix: pose(m.x, foot, m.z, m.away, 1, sy) }
  }
  /** The span from a to b in bays of the girder, each stretched a little to fit. */
  const bays = (p: Ohe['portals'][number]) => {
    const d: Pt = [p.b[0] - p.a[0], p.b[1] - p.a[1]]
    const l = Math.hypot(d[0], d[1]) || 1
    const dir: Pt = [d[0] / l, d[1] / l]
    const bay = kit.pieces['portal-bay'].bay
    const n = Math.max(1, Math.round(l / bay))
    return Array.from({ length: n }, (_, k) => pose(p.a[0] + d[0] * (k / n), bed(p.ref, p.lift), p.a[1] + d[1] * (k / n), dir, l / n / bay))
  }
  const pieces = [
    ...instanced(ld, 'mast', t.masts.filter((m) => m.kind !== 'i').map((m) => mastPose(m).matrix)),
    ...instanced(ld, 'mast-i', t.masts.filter((m) => m.kind === 'i').map((m) => mastPose(m).matrix)),
    // The arm's mast end and track end keep their size; only its tubes stretch between.
    ...instanced(ld, 'cantilever', t.cantilevers.map((c) => pose(c.x, bed(c.ref, c.lift), c.z, c.away))),
    ...instanced(
      ld,
      'cantilever-arm',
      t.cantilevers.map((c) => {
        const st = kit.pieces.cantilever.start
        return pose(c.x - c.away[0] * st, bed(c.ref, c.lift), c.z - c.away[1] * st, c.away, Math.max(0.1, (c.reach - st) / kit.pieces['cantilever-arm'].length))
      }),
    ),
    ...instanced(ld, 'cantilever-end', t.cantilevers.map((c) => pose(c.x - c.away[0] * c.reach, bed(c.ref, c.lift), c.z - c.away[1] * c.reach, c.away))),
    // The steady arm, at the contact wire's own point and height at this support.
    ...instanced(ld, 'steady', [
      ...t.cantilevers.map((c) => pose(c.contact[0], bed(c.contact, c.lift), c.contact[1], c.away)),
      ...t.portals.flatMap((p) => {
        const d: Pt = [p.b[0] - p.a[0], p.b[1] - p.a[1]]
        const l = Math.hypot(d[0], d[1]) || 1
        return p.contacts.map((q) => pose(q[0], bed(q, p.lift), q[1], [d[0] / l, d[1] / l]))
      }),
    ]),
    ...instanced(ld, 'portal-bay', t.portals.flatMap(bays)),
    // Each drop hangs at its own track's height; its tube reaches up to the girder.
    ...instanced(
      ld,
      'drop-end',
      t.portals.flatMap((p) => {
        const d: Pt = [p.b[0] - p.a[0], p.b[1] - p.a[1]]
        const l = Math.hypot(d[0], d[1]) || 1
        return p.drops.map((at) => pose(at[0], bed(at, p.lift), at[1], [d[0] / l, d[1] / l]))
      }),
    ),
    ...instanced(
      ld,
      'drop',
      t.portals.flatMap((p) => {
        const d: Pt = [p.b[0] - p.a[0], p.b[1] - p.a[1]]
        const l = Math.hypot(d[0], d[1]) || 1
        const girder = bed(p.ref, p.lift) + kit.pieces.drop.girder
        return p.drops.map((at) => {
          const y = bed(at, p.lift) + kit.pieces['drop-end'].top
          return pose(at[0], y, at[1], [d[0] / l, d[1] / l], 1, Math.max(0.05, girder - y))
        })
      }),
    ),
  ]
  // Anchor masts, set like any mast: from the foot to the track's bed plus a mast's height.
  const A = kit.pieces.anchor
  const anchorSpots = t.anchors.map((a) => {
    const foot = a.onBed || a.lift ? hf.railY(a.x, a.z) + (a.lift ?? 0) - kit.bed : hf.groundY(a.x, a.z)
    return { a, foot, sy: Math.max(1, (bed(a.ref, a.lift) + H - foot) / H) }
  })
  pieces.push(...instanced(ld, 'anchor', anchorSpots.map(({ a, foot, sy }) => pose(a.x, foot, a.z, a.away, 1, sy))))
  // A tile with only wires in it has no pieces, and add() wants at least one.
  if (pieces.length) g.add(...pieces)
  // Wires: the contact wire, the catenary above it, and a dropper between.
  const v: number[] = []
  const W = kit.wire
  for (const run of t.wires) {
    const ys = run.map((s) => ({
      contact: hf.railY(s.contact[0], s.contact[1]) + (s.lift ?? 0) + W.CONTACT,
      cat: hf.railY(s.cat[0], s.cat[1]) + (s.lift ?? 0) + W.CATENARY - s.sag,
    }))
    for (let i = 0; i < run.length; i++) {
      const s = run[i]
      if (i > 0) {
        const p = run[i - 1]
        v.push(p.contact[0], ys[i - 1].contact, p.contact[1], s.contact[0], ys[i].contact, s.contact[1])
        v.push(p.cat[0], ys[i - 1].cat, p.cat[1], s.cat[0], ys[i].cat, s.cat[1])
      }
      if (!s.support) v.push(s.cat[0], ys[i].cat, s.cat[1], s.contact[0], ys[i].contact, s.contact[1])
    }
  }
  // At an anchor, the contact wire and the catenary run on down to the mast's insulators.
  for (const { a, foot, sy } of anchorSpots) {
    const ix = a.x - a.away[0] * A.insulator
    const iz = a.z - a.away[1] * A.insulator
    const base = foot + kit.bed * sy
    const lift = a.lift ?? 0
    v.push(a.contact[0], hf.railY(a.contact[0], a.contact[1]) + lift + W.CONTACT, a.contact[1], ix, base + A.contact_at * sy, iz)
    v.push(a.cat[0], hf.railY(a.cat[0], a.cat[1]) + lift + W.CATENARY, a.cat[1], ix, base + A.catenary_at * sy, iz)
  }
  if (v.length) {
    const geo = new LineSegmentsGeometry().setPositions(v)
    const lines = new LineSegments2(geo, wireMaterial)
    lines.name = 'ohe:wires'
    g.add(lines)
  }
  return g
}

const NO_BRIDGES: BridgeDressing[] = []

export function Overhead({
  track,
  rails,
  platforms,
  crossings,
  bridges = NO_BRIDGES,
  heightfield,
  projection,
  night,
}: {
  track: TrainTrack
  rails: Pt[][]
  platforms: Pt[][]
  crossings: Crossing[]
  /** The foot-over-bridges' decks, which no support stands under. */
  bridges?: BridgeDressing[]
  heightfield: Heightfield
  projection: Projection
  /** 0 by day … 1 by night (daylight.ts): how dark the wires are. */
  night: number
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    let cancelled = false
    load(projection, track, rails, platforms, crossings, bridges)
      .then((l) => !cancelled && setLoaded(l))
      .catch((e) => console.warn('overhead equipment failed to load:', e))
    return () => {
      cancelled = true
    }
  }, [projection, track, rails, platforms, crossings, bridges])

  const root = useMemo(() => new Group(), [])
  const wireMaterial = useMemo(
    () => new LineMaterial({ color: WIRE_DAY, linewidth: WIRE_PX, worldUnits: false, transparent: true, opacity: WIRE_OPACITY_NEAR, depthWrite: false }),
    [],
  )
  const camera = useThree((s) => s.camera)
  useFrame(() => {
    const { x, y, z } = camera.position
    const h = (y - heightfield.railY(x, z) - WIRE_FADE_FROM_M) / (WIRE_FADE_TO_M - WIRE_FADE_FROM_M)
    const f = MathUtils.clamp(h, 0, 1)
    wireMaterial.opacity = WIRE_OPACITY_NEAR + (WIRE_OPACITY_FAR - WIRE_OPACITY_NEAR) * f * f * (3 - 2 * f)
  })
  // The wires are drawn unlit, a fixed width on screen: darken them with the night,
  // or they hang pale against the night sky as if lit.
  useEffect(() => {
    wireMaterial.color.copy(WIRE_DAY).lerp(WIRE_NIGHT, night)
  }, [wireMaterial, night])
  const tiles = useMemo(() => {
    if (!loaded) return null
    const { ohe } = loaded
    const masts = byTile(ohe.masts, (m) => [m.x, m.z], TILE_M)
    const cantilevers = byTile(ohe.cantilevers, (c) => [c.x, c.z], TILE_M)
    const portals = byTile(ohe.portals, (p) => p.a, TILE_M)
    const anchors = byTile(ohe.anchors, (a) => [a.x, a.z], TILE_M)
    const wires = polylinesByTile(ohe.wires, (s) => s.cat, TILE_M)
    return { masts, cantilevers, portals, wires, anchors, keys: new Set([...masts.keys(), ...portals.keys(), ...wires.keys(), ...anchors.keys()]) }
  }, [loaded])
  const build = useCallback(
    (k: string) => {
      if (!loaded || !tiles) return new Group()
      const g = buildTile(
        loaded,
        { masts: tiles.masts.get(k) ?? [], cantilevers: tiles.cantilevers.get(k) ?? [], portals: tiles.portals.get(k) ?? [], wires: tiles.wires.get(k) ?? [], anchors: tiles.anchors.get(k) ?? [] },
        heightfield,
        wireMaterial,
      )
      g.name = `ohe:${k}`
      return g
    },
    [loaded, tiles, heightfield, wireMaterial],
  )
  const built = useNearTiles(root, tiles?.keys ?? null, build, TILE_M, NEAR_M, 'overhead')
  // Handed on for the birds on the wires.
  useEffect(() => {
    if (!loaded) return
    const W = loaded.kit.wire
    overheadWires.runs = loaded.ohe.wires
    overheadWires.catenaryY = (x, z, sag) => heightfield.railY(x, z) + W.CATENARY - sag
  }, [loaded, heightfield])
  useEffect(() => {
    if (!loaded || !import.meta.env.DEV) return
    const { ohe } = loaded
    ;(window as unknown as { ohe?: unknown }).ohe = {
      masts: ohe.masts,
      anchors: ohe.anchors,
      portals: ohe.portals,
      cuts: ohe.cuts,
      supported: ohe.supported,
      wires: ohe.wires.length,
      get built() {
        return [...built.current.keys()]
      },
    }
  }, [loaded, built])
  return <primitive object={root} />
}
