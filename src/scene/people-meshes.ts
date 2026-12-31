/**
 * The people on a Station's platforms, drawn: our own figures (pnpm
 * bake:people), one instanced mesh per figure and material, each person's
 * skin and clothes coloured from the kit's palettes by their seed, a little
 * taller or shorter. `show` stands the spots ranked under each side's share
 * (platform-people.ts), so the crowd swells and thins with the day.
 */
import { Color, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, type Object3D, Quaternion, Vector3, type BufferGeometry } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { fnv1a, mix3 } from './hash'
import { withTubeLight } from './tube-light'
import type { PersonSpot } from './platform-people'

const base = `${import.meta.env.BASE_URL}models/people/`

interface KitJson {
  figures: Record<string, { height: number; materials: string[]; palettes: Record<string, string> }>
  palettes: Record<string, string[]>
}
interface Part {
  geometry: BufferGeometry
  material: MeshStandardMaterial
  /** The palette it is coloured from, or none: it keeps its own colour. */
  palette?: Color[]
  /** Its material's hash, so each part picks its own colour from a person's seed. */
  salt: number
  own: Matrix4
}
export interface PeopleKit {
  figures: { near: Part[]; far: Part[] }[]
}

let load: Promise<PeopleKit> | null = null
/** The figures, near and far, loaded once. */
export function loadPeopleKit(): Promise<PeopleKit> {
  load ??= (async () => {
    const kit = (await fetch(`${base}kit.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))) as KitJson
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const names = Object.keys(kit.figures)
    const palettes = Object.fromEntries(Object.entries(kit.palettes).map(([k, v]) => [k, v.map((h) => new Color(`#${h}`))]))
    const parts = async (n: string, file: string): Promise<Part[]> => {
      const root: Object3D = (await loader.loadAsync(`${base}${file}.glb`)).scene
      root.updateMatrixWorld(true)
      const out: Part[] = []
      root.traverse((o) => {
        if (!(o instanceof Mesh)) return
        // Lit by the platform's tube lights at night, as the platform is.
        const material = withTubeLight((o.material as MeshStandardMaterial).clone(), { farGlow: true })
        material.metalness = 0
        const pal = kit.figures[n].palettes[material.name]
        out.push({ geometry: o.geometry, material, palette: pal ? palettes[pal] : undefined, salt: fnv1a(material.name), own: o.matrixWorld.clone() })
      })
      return out
    }
    return { figures: await Promise.all(names.map(async (n) => ({ near: await parts(n, n), far: await parts(n, `${n}-far`) }))) }
  })()
  return load
}

/** People nearer the camera than this are drawn whole, the rest as their far figure. */
const NEAR_M = 35
/** The camera moves this far before who is near is worked out again. */
const MOVE_M = 15

const m4 = new Matrix4()
const pos = new Vector3()
const q = new Quaternion()
const sc = new Vector3()
const UP = new Vector3(0, 1, 0)

interface Drawn {
  mesh: InstancedMesh
  part: Part
}

export class StationPeople {
  readonly meshes: InstancedMesh[] = []
  private byFigure: { spots: PersonSpot[]; near: Drawn[]; far: Drawn[] }[]
  private shown = ''
  /** How many people stand now, how many near, and their triangles. */
  people = 0
  near = 0
  triangles = 0

  constructor(
    kit: PeopleKit,
    spots: PersonSpot[],
    private top: (x: number, z: number) => number,
  ) {
    const n = kit.figures.length
    this.byFigure = kit.figures.map((fig, f) => {
      const mine = spots.filter((s) => s.seed % n === f)
      const make = (part: Part): Drawn => {
        const mesh = new InstancedMesh(part.geometry, part.material, Math.max(1, mine.length))
        mesh.count = 0
        mesh.name = 'platform-people'
        this.meshes.push(mesh)
        return { mesh, part }
      }
      return { spots: mine, near: fig.near.map(make), far: fig.far.map(make) }
    })
  }

  /** Stand the spots ranked under their side's share, whole near the camera; nothing redone while the shares and the camera hold. */
  show(shares: number[], cx: number, cz: number) {
    const key = `${shares.map((s) => s.toFixed(2)).join()}|${Math.round(cx / MOVE_M)},${Math.round(cz / MOVE_M)}`
    if (key === this.shown) return
    this.shown = key
    this.people = 0
    this.near = 0
    this.triangles = 0
    for (const { spots, near, far } of this.byFigure) {
      const on = spots.filter((s) => s.rank < (shares[s.side] ?? 0))
      const close = on.filter((s) => Math.hypot(s.x - cx, s.z - cz) < NEAR_M)
      const away = on.filter((s) => Math.hypot(s.x - cx, s.z - cz) >= NEAR_M)
      this.people += on.length
      this.near += close.length
      this.fill(near, close)
      this.fill(far, away)
    }
  }

  private fill(drawn: Drawn[], spots: PersonSpot[]) {
    for (const { mesh, part } of drawn) {
      spots.forEach((s, i) => {
        const h = 0.94 + 0.12 * mix3(s.seed, 7, 1)
        // The figure faces -x: turn it to face s.face.
        q.setFromAxisAngle(UP, Math.atan2(s.face[1], -s.face[0]))
        m4.compose(pos.set(s.x, this.top(s.x, s.z), s.z), q, sc.set(h, h, h)).multiply(part.own)
        mesh.setMatrixAt(i, m4)
        // Colours follow the spot, not the slot it is drawn in this time.
        if (part.palette) mesh.setColorAt(i, part.palette[Math.floor(mix3(s.seed, part.salt, 3) * part.palette.length)])
      })
      mesh.count = spots.length
      this.triangles += spots.length * ((part.geometry.index?.count ?? part.geometry.getAttribute('position').count) / 3)
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }

  dispose() {
    for (const m of this.meshes) m.dispose()
  }
}
