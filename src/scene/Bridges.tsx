import { useEffect, useMemo, useState } from 'react'
import { Euler, Group, InstancedMesh, Matrix4, Mesh, Object3D, Quaternion, Vector3, MathUtils } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { SEA_LEVEL_Y } from './config'
import type { Heightfield } from './heightfield'
import type { Crossing } from './railway-context'
import { bridgeKind, MAX_SPAN_M, planBridge, planViaduct, type SpanKind } from './bridge-layout'
import { sceneFlyover } from './scene-flyover'
import { FLYOVER_BALLAST_M } from './flyover-lift'
import { harbourLateral } from '../data/harbour-flyover'
import { trackLayout } from '../app-data'
import { WESTERN_LINES } from '../sim/types'

/** A flyover pier stands at least this far beyond the outermost Western track: its masts and cess. */
const FLYOVER_PIER_CLEAR_M = 4
/** The flyover's deck beyond its two tracks' centres: kerbs and railings, no cess (it runs close beside the Western tracks). */
const FLYOVER_DECK_MARGIN_M = 4
import { setBridgeZones, type BridgeZone } from './bridge-zones'

/*
 * The railway's bridges (#122): OSM's rail bridges (railway-context.ts, #51), from our
 * own bridge kit (`pnpm bake:bridges`). Each is built as its kind (bridge-layout.ts):
 * precast slabs, plate girders, a river's old and new girder bridges, or a creek's
 * concrete deck, cut into equal spans along OSM's bridge ways, each span stretched
 * between its two joints, a pier under each joint down to the water or the ground, an
 * abutment at each end. The rail rides its embanked height (`railY`) regardless; over
 * open-deck girders the near track leaves out its ballast and concrete sleepers
 * (bridge-zones.ts), the girders' own steel sleepers lying on them; the decks carry
 * the ballast.
 */

const base = `${import.meta.env.BASE_URL}models/bridges/`
const PIECES = ['span', 'pier-cap', 'pier', 'abutment', 'creek-span', 'flyover-span', 'creek-cap', 'creek-column', 'creek-drum', 'slab-span', 'slab-cap', 'slab-pier', 'stone-pier', 'truss-bay'] as const
type Piece = (typeof PIECES)[number]
interface BridgeKit {
  pieces: {
    span: { length: number }
    'pier-cap': { bottom: number; seat: number }
    abutment: { width: number }
    'creek-span': { length: number; width: number }
    'flyover-span': { length: number; width: number }
    'creek-cap': { bottom: number }
    'creek-drum': { above: number }
    'slab-span': { length: number; width: number }
    'slab-cap': { bottom: number }
    'truss-bay': { length: number; width: number }
  }
}
interface Part {
  mesh: Mesh
  own: Matrix4
}
interface Kitset {
  kit: BridgeKit
  pieces: Map<Piece, Part[]>
}

/** Rail top above the rail foot (the kit's z 0): the track kit's rail, public/models/track/kit.json. */
const RAIL_H_M = 0.3877 - 0.2157
/** How far a pier or abutment reaches below the water or ground it stands in. */
const SUNK_M = 1.0
/** Shortest a pier or abutment is drawn, where the deck nearly touches the ground. */
const MIN_BODY_M = 0.5
/** Half the width of the deck a Track's bridge covers, for the near track's ballast. */
const DECK_HALF_M = 2.4

function parts(root: Object3D): Part[] {
  root.updateMatrixWorld(true)
  const inv = new Matrix4().copy(root.matrixWorld).invert()
  const out: Part[] = []
  root.traverse((o) => {
    if (o instanceof Mesh) out.push({ mesh: o, own: new Matrix4().copy(inv).multiply(o.matrixWorld) })
  })
  return out
}

let kitsetLoad: Promise<Kitset> | null = null
function loadKitset(): Promise<Kitset> {
  kitsetLoad ??= (async () => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const [kit, ...scenes] = await Promise.all([
      fetch(`${base}kit.json`).then((r) => r.json() as Promise<BridgeKit>),
      ...PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)),
    ])
    return { kit, pieces: new Map(PIECES.map((p, i) => [p, parts(scenes[i].scene)])) }
  })()
  return kitsetLoad
}

/** One piece where it stands: at (x, y, z), its +y along heading, stretched along, down and across. */
interface Placed {
  x: number
  y: number
  z: number
  heading: number
  along: number
  down: number
  across?: number
  /** Tilted along its heading, its far end up (a ramp's girder). */
  pitch?: number
}

/** Ways closer than this at mid-crossing share one creek deck: Vasai's pairs, each pair ~25 m from the next. */
const SAME_DECK_M = 7
/** A creek deck's width beyond its outer tracks' centres: the ballast, a walkway, kerb and railing each side (cab ride over Vasai creek). */
const CREEK_DECK_MARGIN_M = 9
/** A slab deck's width beyond its outer tracks' centres: the ballast shoulders (3 m each side) and walls. */
const SLAB_DECK_MARGIN_M = 6.6

type P = [number, number]
/** A polyline measured along: the point and heading at s metres from its start. */
function measured(pts: P[]) {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const length = cum[cum.length - 1]
  const at = (s: number): P => {
    const c = MathUtils.clamp(s, 0, length)
    let i = 1
    while (i < cum.length - 1 && cum[i] < c) i++
    const t = (c - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]
  }
  return { length, at }
}

type Line = ReturnType<typeof measured>
/**
 * The crossing's ways in groups side by side (closer than SAME_DECK_M at mid-crossing),
 * each with a line down its middle (the group's longest way, shifted there), how far apart
 * its outer tracks are, and its middle.
 */
function decks(ways: P[][]): { ways: number[]; line: Line; spread: number; mid: P }[] {
  const lines = ways.map((w) => measured(w))
  const mids = lines.map((m) => m.at(m.length / 2))
  const seen = new Set<number>()
  const out: { ways: number[]; line: Line; spread: number; mid: P }[] = []
  for (let i = 0; i < ways.length; i++) {
    if (seen.has(i)) continue
    const group = ways.map((_, j) => j).filter((j) => !seen.has(j) && Math.hypot(mids[j][0] - mids[i][0], mids[j][1] - mids[i][1]) < SAME_DECK_M)
    group.forEach((j) => seen.add(j))
    const base = group.reduce((a, j) => (lines[j].length > lines[a].length ? j : a), group[0])
    const mid: P = [group.reduce((t, j) => t + mids[j][0], 0) / group.length, group.reduce((t, j) => t + mids[j][1], 0) / group.length]
    const cx = mid[0] - mids[base][0]
    const cz = mid[1] - mids[base][1]
    const spread = Math.max(0, ...group.map((j) => Math.hypot(mids[j][0] - mid[0], mids[j][1] - mid[1]) * 2))
    out.push({ ways: group, line: measured(ways[base].map(([x, z]) => [x + cx, z + cz] as P)), spread, mid })
  }
  return out
}

export function Bridges({
  heightfield,
  crossings,
}: {
  heightfield: Heightfield
  /** OSM's rail bridges along the line, each with its tracks' own ways; none until they have loaded. */
  crossings: Crossing[]
}) {
  const [kitset, setKitset] = useState<Kitset | null>(null)
  useEffect(() => {
    loadKitset()
      .then(setKitset)
      .catch((err) => console.error('bridge kit failed to load:', err))
  }, [])

  const placed = useMemo(() => {
    if (!kitset) return null
    const K = kitset.kit.pieces
    const out = Object.fromEntries(PIECES.map((p) => [p, [] as Placed[]])) as Record<Piece, Placed[]>
    const zones: BridgeZone[] = []
    const heading = (a: P, b: P) => Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]))
    const foot = (x: number, z: number) => heightfield.railY(x, z) - RAIL_H_M
    const floor = (x: number, z: number) => Math.min(heightfield.sceneY(x, z), SEA_LEVEL_Y) - SUNK_M
    // An abutment at each end of a run, its face toward the span; `across` stretches it to the deck.
    const abutments = (line: Line, across: number) => {
      for (const [s, toward] of [
        [0, 1],
        [line.length, line.length - 1],
      ] as const) {
        const [x, z] = line.at(s)
        const top = foot(x, z) - 0.02
        out.abutment.push({ x, y: top, z, heading: heading([x, z], line.at(toward)), along: 1, down: Math.max(MIN_BODY_M, top - floor(x, z)), across })
      }
    }
    // Each span of a run, from joint to joint, at the rail foot over its middle.
    const spans = (line: Line, kind: SpanKind, piece: Piece, length: number, extra: Partial<Placed> = {}) => {
      const plan = planBridge(0, line.length, kind)
      for (const s of plan.spans) {
        const a = line.at(s.fromM)
        const b = line.at(s.toM)
        const y = foot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        out[piece].push({ x: a[0], y, z: a[1], heading: heading(a, b), along: Math.hypot(b[0] - a[0], b[1] - a[1]) / length, down: 1, ...extra })
      }
      return plan
    }
    const joint = (line: Line, m: number) => {
      const [x, z] = line.at(m)
      return { x, z, y: foot(x, z), heading: heading(line.at(m - 1), line.at(m + 1)) }
    }
    const fly = sceneFlyover()
    const f = fly.flyover
    for (const c of crossings) {
      // The Harbour's own ways over the flyover are the viaduct, built below.
      if (f && c.harbour && c.toM > f.riseFromM && c.fromM < f.landM) continue
      const kind = bridgeKind(c.name, c.toM - c.fromM)
      if (kind === 'creek' || kind === 'slab') {
        // One deck across each group of tracks side by side: a creek's on drum piers
        // (Vasai creek), a short bridge's of precast slabs on wall piers.
        for (const d of decks(c.ways)) {
          if (kind === 'creek') {
            const across = (d.spread + CREEK_DECK_MARGIN_M) / K['creek-span'].width
            const plan = spans(d.line, kind, 'creek-span', K['creek-span'].length, { across })
            for (const m of plan.piers) {
              const j = joint(d.line, m)
              out['creek-cap'].push({ ...j, along: 1, down: 1, across })
              const base = Math.max(heightfield.sceneY(j.x, j.z), SEA_LEVEL_Y)
              out['creek-drum'].push({ ...j, y: base, along: 1, down: 1 })
              const top = j.y + K['creek-cap'].bottom
              out['creek-column'].push({ ...j, y: top, along: 1, down: Math.max(MIN_BODY_M, top - (base + K['creek-drum'].above)) })
            }
            abutments(d.line, (d.spread + CREEK_DECK_MARGIN_M) / K.abutment.width)
          } else {
            const across = (d.spread + SLAB_DECK_MARGIN_M) / K['slab-span'].width
            const plan = spans(d.line, kind, 'slab-span', K['slab-span'].length, { across })
            for (const m of plan.piers) {
              const j = joint(d.line, m)
              out['slab-cap'].push({ ...j, along: 1, down: 1, across })
              const top = j.y + K['slab-cap'].bottom
              out['slab-pier'].push({ ...j, y: top, along: 1, down: Math.max(MIN_BODY_M, top - floor(j.x, j.z)), across })
            }
            abutments(d.line, (d.spread + SLAB_DECK_MARGIN_M) / K.abutment.width)
          }
        }
        continue
      }
      // Open-deck plate girders under each track's own way: Mahim's, or on a river the
      // longer, deeper girders of an old bridge on masonry piers beside a new one on
      // concrete (Vaitarna). Which of the two is the old one OSM does not say: the
      // western, a guess.
      const groups = decks(c.ways)
      const oldWays = kind === 'river' && groups.length > 1 ? groups.reduce((a, g) => (g.mid[0] < a.mid[0] ? g : a)).ways : []
      c.ways.forEach((way, w) => {
        const line = measured(way)
        const plan = planBridge(0, line.length, kind)
        const deep = Math.max(1, line.length / plan.spans.length / K.span.length)
        spans(line, kind, 'span', K.span.length, { down: deep })
        for (const s of plan.spans) zones.push({ a: line.at(s.fromM), b: line.at(s.toM), half: DECK_HALF_M })
        const seatDrop = K['pier-cap'].seat * (deep - 1)
        for (const m of plan.piers) {
          const j = joint(line, m)
          out['pier-cap'].push({ ...j, y: j.y + seatDrop, along: 1, down: 1 })
          const top = j.y + seatDrop + K['pier-cap'].bottom
          out[oldWays.includes(w) ? 'stone-pier' : 'pier'].push({ ...j, y: top, along: 1, down: Math.max(MIN_BODY_M, top - floor(j.x, j.z)) })
        }
        abutments(line, 1)
      })
    }
    // The Harbour flyover (#205), as the cab ride shows it between Bandra and Khar Road:
    // one concrete deck carrying both Harbour tracks (the creek kind's, white railings),
    // along the middle of their lifted paths, pitched with the ramps, on capped columns
    // clear of the Western tracks and masts; the long span over the Western line a
    // steel through truss, a bay at a time.
    if (f && fly.paths.length === 2) {
      const western = trackLayout.lines.slice(0, WESTERN_LINES)
      const [pa, pb] = fly.paths
      /** A Harbour path at chainage m: where its rail foot is, and its point. */
      const on = (points: typeof pa.points, m: number) => {
        let i = 1
        while (i < points.length - 1 && points[i].m < m) i++
        const a = points[i - 1]
        const b = points[i]
        const t = MathUtils.clamp((m - a.m) / (b.m - a.m || 1), 0, 1)
        const x = a.x + (b.x - a.x) * t
        const z = a.z + (b.z - a.z) * t
        return { x, z, y: heightfield.railY(x, z) + a.lift + (b.lift - a.lift) * t - RAIL_H_M }
      }
      /** The deck at m: midway between the two tracks, and how far apart they are. */
      const at = (m: number) => {
        const a = on(pa.points, m)
        const b = on(pb.points, m)
        return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.z - b.z) }
      }
      const up = (pts: typeof pa.points) => pts.filter((q) => q.lift > FLYOVER_BALLAST_M)
      const from = Math.max(up(pa.points)[0]?.m ?? Infinity, up(pb.points)[0]?.m ?? Infinity)
      const to = Math.min(up(pa.points).at(-1)?.m ?? -Infinity, up(pb.points).at(-1)?.m ?? -Infinity)
      const blocked = (m: number) => {
        const k = Math.round(m / trackLayout.stepM)
        const ws = western.map((w) => w[k])
        // The column stands under the deck's middle.
        const h = (harbourLateral(trackLayout, pa.lineId, m) + harbourLateral(trackLayout, pb.lineId, m)) / 2
        return h > Math.min(...ws) - FLYOVER_PIER_CLEAR_M && h < Math.max(...ws) + FLYOVER_PIER_CLEAR_M
      }
      const plan = from < to ? planViaduct(from, to, 'flyover', blocked) : { spans: [], piers: [], abutments: [] as number[] }
      const across = (m: number) => (at(m).spread + FLYOVER_DECK_MARGIN_M) / K['flyover-span'].width
      for (const sp of plan.spans) {
        const len = sp.toM - sp.fromM
        // A span longer than the viaduct's is the one over the Western line: the truss.
        const truss = len > MAX_SPAN_M.flyover + 1
        const n = truss ? Math.max(1, Math.round(len / K['truss-bay'].length)) : 1
        const a0 = at(sp.fromM)
        const b0 = at(sp.toM)
        const wide = across((sp.fromM + sp.toM) / 2)
        for (let k = 0; k < n; k++) {
          // Bays along the straight chord between the span's two joints.
          const lerp = (t: number) => ({ x: a0.x + (b0.x - a0.x) * t, y: a0.y + (b0.y - a0.y) * t, z: a0.z + (b0.z - a0.z) * t })
          const a = lerp(k / n)
          const b = lerp((k + 1) / n)
          const flat = Math.hypot(b.x - a.x, b.z - a.z)
          out[truss ? 'truss-bay' : 'flyover-span'].push({
            x: a.x, y: a.y, z: a.z,
            heading: heading([a.x, a.z], [b.x, b.z]),
            pitch: Math.atan2(b.y - a.y, flat),
            along: Math.hypot(flat, b.y - a.y) / (truss ? K['truss-bay'].length : K['flyover-span'].length),
            down: 1,
            across: truss ? ((a0.spread + b0.spread) / 2 + FLYOVER_DECK_MARGIN_M) / K['truss-bay'].width : wide,
          })
        }
      }
      for (const m of plan.piers) {
        const j = at(m)
        const n = at(m + 1)
        const hd = heading([j.x, j.z], [n.x, n.z])
        out['creek-cap'].push({ x: j.x, y: j.y, z: j.z, heading: hd, along: 1, down: 1, across: across(m) })
        const top = j.y + K['creek-cap'].bottom
        out['creek-column'].push({ x: j.x, y: top, z: j.z, heading: hd, along: 1, down: Math.max(MIN_BODY_M, top - floor(j.x, j.z)) })
      }
      for (const [m, toward] of [[plan.abutments[0], 1], [plan.abutments[1], -1]] as const) {
        if (m === undefined) continue
        const j = at(m)
        const n = at(m + toward)
        const top = j.y - 0.02
        out.abutment.push({ x: j.x, y: top, z: j.z, heading: heading([j.x, j.z], [n.x, n.z]), along: 1, down: Math.max(MIN_BODY_M, top - floor(j.x, j.z)), across: (j.spread + FLYOVER_DECK_MARGIN_M) / K.abutment.width })
      }
    }
    return { out, zones }
  }, [kitset, crossings, heightfield])

  useEffect(() => {
    setBridgeZones(placed?.zones ?? [])
  }, [placed])
  useEffect(() => {
    if (!import.meta.env.DEV) return
    // Dev affordance, like window.simClock: each bridge, its kind and where it is, to aim a camera at.
    ;(window as unknown as { bridges: unknown }).bridges = crossings.map((c) => {
      const w = measured(c.ways[0])
      const [x, z] = w.at(w.length / 2)
      return { id: c.id, name: c.name, lengthM: Math.round(c.toM - c.fromM), kind: bridgeKind(c.name, c.toM - c.fromM), ways: c.ways.length, harbour: !!c.harbour, x, z }
    })
  }, [crossings])
  useEffect(() => {
    if (!import.meta.env.DEV || !placed) return
    // Dev affordance: every placed piece within r of (x, z), to tell one bridge's pieces from another's.
    ;(window as unknown as { bridgePieces: unknown }).bridgePieces = (x: number, z: number, r = 30) =>
      Object.entries(placed.out).flatMap(([piece, list]) =>
        list.filter((p) => Math.hypot(p.x - x, p.z - z) < r).map((p) => ({ piece, x: Math.round(p.x), y: +p.y.toFixed(2), z: Math.round(p.z), along: +p.along.toFixed(2), down: +p.down.toFixed(2) })),
      )
  }, [placed])

  const group = useMemo(() => {
    const g = new Group()
    g.name = 'bridges'
    if (!kitset || !placed) return g
    const m4 = new Matrix4()
    const pos = new Vector3()
    const q = new Quaternion()
    const scale = new Vector3()
    const up = new Vector3(0, 1, 0)
    const euler = new Euler()
    for (const piece of PIECES) {
      const list = placed.out[piece]
      if (!list.length) continue
      for (const part of kitset.pieces.get(piece) ?? []) {
        const inst = new InstancedMesh(part.mesh.geometry, part.mesh.material, list.length)
        list.forEach((p, i) => {
          // Blender's y (along) is three's -z, its z (up) three's y.
          if (p.pitch) q.setFromEuler(euler.set(p.pitch, p.heading, 0, 'YXZ'))
          else q.setFromAxisAngle(up, p.heading)
          m4.compose(pos.set(p.x, p.y, p.z), q, scale.set(p.across ?? 1, p.down, p.along))
          inst.setMatrixAt(i, m4.multiply(part.own))
        })
        inst.computeBoundingSphere()
        inst.name = `bridges:${piece}`
        g.add(inst)
      }
    }
    return g
  }, [kitset, placed])
  useEffect(() => () => group.children.forEach((c) => (c as InstancedMesh).dispose()), [group])

  return <primitive object={group} />
}
