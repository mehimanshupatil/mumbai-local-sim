/**
 * The car sheds (#128): our own kit (pnpm bake:carshed) laid out by
 * car-sheds.ts on each shed's OSM building (TrackLayout.sheds, which the city
 * leaves out): the floor, roof spans on their columns, walls, a pit under each
 * road, the washing plant and the office. The Rakes parked there are Fleet's,
 * on the yard's stabling roads, the shed's own first.
 */
import { useEffect, useMemo, useState } from 'react'
import { InstancedMesh, Matrix4, Mesh, type Object3D, Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { trackLayout } from '../app-data'
import { carShedSite, fitPlane, type CarShedKitInfo, type CarShedPieceName, type CarShedSite } from './car-sheds'
import type { Heightfield } from './heightfield'
import type { Pt } from './platform-layout'
import type { Projection } from './projection'

const base = `${import.meta.env.BASE_URL}models/carshed/`
const PIECES: CarShedPieceName[] = ['shed-roof', 'shed-truss', 'shed-column', 'shed-wall', 'shed-floor', 'shed-pit', 'shed-rails', 'wash-plant', 'yard-office']
const UP = new Vector3(0, 1, 0)
const ALONG = new Vector3(0, 0, 1)
const ACROSS = new Vector3(1, 0, 0)

interface Part {
  mesh: Mesh
  own: Matrix4
}
interface Kitset {
  kit: CarShedKitInfo
  pieces: Map<string, Part[]>
}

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
      fetch(`${base}kit.json`).then((r) => (r.ok ? (r.json() as Promise<CarShedKitInfo>) : Promise.reject(new Error(`HTTP ${r.status}`)))),
      ...PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)),
    ])
    return { kit, pieces: new Map(PIECES.map((p, i) => [p, parts(scenes[i].scene)])) }
  })()
  kitsetLoad.catch(() => (kitsetLoad = null))
  return kitsetLoad
}

function build(ks: Kitset, sites: CarShedSite[], heightfield: Heightfield): InstancedMesh[] {
  const m4 = new Matrix4()
  const pos = new Vector3()
  const q = new Quaternion()
  const sc = new Vector3()
  const lean = new Quaternion()
  const drop = ks.kit.railHeight
  // Each shed's roof plane, over the rail foot.
  const planes = sites.map((s) => fitPlane(s.frame, heightfield.railY))
  const eaves = ks.kit.bay.eaves
  const meshes: InstancedMesh[] = []
  for (const piece of PIECES) {
    const list = sites.flatMap((s, i) => s.pieces.filter((p) => p.piece === piece).map((p) => ({ p, plane: planes[i], axis: s.frame.axis })))
    if (!list.length) continue
    for (const part of ks.pieces.get(piece) ?? []) {
      const inst = new InstancedMesh(part.mesh.geometry, part.mesh.material, list.length)
      list.forEach(({ p, plane, axis }, i) => {
        const [rx, rz] = p.ref ?? [p.x, p.z]
        const y =
          p.level === 'rail' ? heightfield.railY(rx, rz) - drop : p.level === 'roof' ? plane.at([p.x, p.z]) - drop : heightfield.groundY(p.x, p.z)
        q.setFromAxisAngle(UP, p.yaw)
        if (p.level === 'roof') {
          // Lean with the plane: its own along (−z) rising at b along the shed's axis, its +x at c across it (both flip on a piece turned round).
          const sense = Math.sign(-Math.sin(p.yaw) * axis[0] - Math.cos(p.yaw) * axis[1]) || 1
          q.multiply(lean.setFromAxisAngle(ACROSS, Math.atan(plane.b * sense)))
          q.multiply(lean.setFromAxisAngle(ALONG, Math.atan(plane.c * sense)))
        }
        if (p.tilt) {
          // Lean about its own along axis, its +x side rising as the rails do across the shed.
          const [a, b] = p.tilt
          const rise = heightfield.railY(b[0], b[1]) - heightfield.railY(a[0], a[1])
          q.multiply(lean.setFromAxisAngle(ALONG, Math.atan2(rise, Math.hypot(b[0] - a[0], b[1] - a[1]))))
        }
        // Stretched up from where it stands to the roof plane.
        const up = p.reach ? (plane.at([p.x, p.z]) - drop + eaves - y) / eaves : 1
        m4.compose(pos.set(p.x, y, p.z), q, sc.set(p.sx, up, p.sy))
        inst.setMatrixAt(i, m4.multiply(part.own))
      })
      inst.computeBoundingSphere()
      inst.name = `carshed:${piece}`
      meshes.push(inst)
    }
  }
  return meshes
}

export function CarSheds({ rails, heightfield, projection }: { rails: [number, number][][]; heightfield: Heightfield; projection: Projection }) {
  const [kitset, setKitset] = useState<Kitset | null>(null)
  useEffect(() => {
    let cancelled = false
    loadKitset()
      .then((ks) => !cancelled && setKitset(ks))
      .catch((e) => console.warn('car shed kit failed to load, the parked rakes stand in the open:', e))
    return () => {
      cancelled = true
    }
  }, [])

  const sites = useMemo(() => {
    if (!kitset) return []
    return Object.entries(trackLayout.sheds ?? {}).map(([yardId, s]) =>
      carShedSite(
        yardId,
        s.ring.map((p) => projection.toScene(p)),
        (trackLayout.yards[yardId] ?? []).map((r) => r.map((p) => projection.toScene(p))),
        s.inShed,
        s.own,
        rails as Pt[][],
        kitset.kit,
      ),
    )
  }, [kitset, rails, projection])

  const meshes = useMemo(() => (kitset && sites.length ? build(kitset, sites, heightfield) : []), [kitset, sites, heightfield])
  useEffect(() => () => meshes.forEach((m) => m.dispose()), [meshes])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { carSheds?: unknown }
    w.carSheds = {
      /** Each shed: its yard, its middle to aim a camera at, its size and how many of each piece. */
      sites: sites.map((s) => ({
        yardId: s.yardId,
        x: s.frame.centre[0],
        z: s.frame.centre[1],
        length: s.frame.length,
        width: s.frame.width,
        heights: (vs: number[]) => {
          const { centre: c, axis, length } = s.frame
          const out: number[][] = []
          for (let u = -length / 2; u <= length / 2; u += 16) out.push(vs.map((v) => +heightfield.railY(c[0] + axis[0] * u - axis[1] * v, c[1] + axis[1] * u + axis[0] * v).toFixed(2)))
          return out
        },
        pieces: s.pieces.reduce<Record<string, number>>((n, p) => ((n[p.piece] = (n[p.piece] ?? 0) + 1), n), {}),
      })),
    }
  }, [sites, heightfield])

  return (
    <group name="car-sheds">
      {meshes.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </group>
  )
}
