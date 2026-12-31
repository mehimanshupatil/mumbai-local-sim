/**
 * The lineside signs (#125): kilometre and half-kilometre posts, and the
 * warning boards before each station, from our own kit (pnpm bake:signs),
 * stood where lineside-signs.ts places them. One instanced mesh per piece
 * and material for the whole Route; the posts' plates show their kilometre
 * from the atlas, a tile per instance, and the notice boards their notice
 * from notice.png.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
  Quaternion,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { network, trackLayout } from '../app-data'
import type { Heightfield } from './heightfield'
import { BED_DEPTH_M } from './lineside-place'
import { linesideSigns, type SignPiece, type SignPlace } from './lineside-signs'
import { atlasMaterial } from './PlatformKit'
import type { TrainTrack } from './track-geometry'

const base = `${import.meta.env.BASE_URL}models/signs/`
const PIECES: SignPiece[] = ['km-post', 'half-post', 'warning-board', 'notice-board']

interface Faces {
  tileW: number
  tileH: number
  cols: number
  rows: number
  kms: number
  half: number
  notices: { tileW: number; tileH: number; cols: number; rows: number; count: number }
}
interface SignKit {
  place: { CLEAR: number; WARNING_BEFORE: number; NOTICE_FROM: number; NOTICE_TO: number }
}
interface Part {
  mesh: Mesh
  own: Matrix4
}
interface Kitset {
  kit: SignKit
  faces: Faces
  atlas: Texture
  notices: Texture
  pieces: Map<SignPiece, Part[]>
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
    const [kit, faces, atlas, notices, ...scenes] = await Promise.all([
      fetch(`${base}kit.json`).then((r) => r.json() as Promise<SignKit>),
      fetch(`${base}faces.json`).then((r) => r.json() as Promise<Faces>),
      new TextureLoader().loadAsync(`${base}km.png`),
      new TextureLoader().loadAsync(`${base}notice.png`),
      ...PIECES.map((p) => loader.loadAsync(`${base}${p}.glb`)),
    ])
    for (const t of [atlas, notices]) {
      t.colorSpace = SRGBColorSpace
      // Tiles counted from the top, as glTF UVs are.
      t.flipY = false
      // Read at a glance from the cab, at a slant: keep the figures sharp.
      t.anisotropy = 8
    }
    return { kit, faces, atlas, notices, pieces: new Map(PIECES.map((p, i) => [p, parts(scenes[i].scene)])) }
  })()
  return kitsetLoad
}

function build(ks: Kitset, signs: SignPlace[], heightfield: Heightfield): InstancedMesh[] {
  const out: InstancedMesh[] = []
  const m4 = new Matrix4()
  const pos = new Vector3()
  const q = new Quaternion()
  const one = new Vector3(1, 1, 1)
  const up = new Vector3(0, 1, 0)
  for (const piece of PIECES) {
    const list = signs.filter((s) => s.piece === piece)
    if (!list.length) continue
    for (const part of ks.pieces.get(piece) ?? []) {
      const src = part.mesh.material as MeshStandardMaterial
      const notice = src.name === 'notice'
      const face = src.name === 'face' || notice
      const grid = notice ? ks.faces.notices : ks.faces
      const material = face ? atlasMaterial(src, notice ? ks.notices : ks.atlas, { tileW: grid.tileW, tileH: grid.tileH, cols: grid.cols, rows: grid.rows }, 0) : src
      // The figures and the bands lie millimetres in front of their plate: drawn
      // nearer in depth so the plate never shows through them from afar.
      if (face || src.name === 'paint_black') {
        material.polygonOffset = true
        material.polygonOffsetFactor = -2
        material.polygonOffsetUnits = -2
      }
      const inst = new InstancedMesh(part.mesh.geometry, material, list.length)
      const tiles = face ? new Float32Array(list.length * 2) : null
      list.forEach((s, i) => {
        const y = s.onBed ? heightfield.railY(s.x, s.z) - BED_DEPTH_M : heightfield.groundY(s.x, s.z)
        m4.compose(pos.set(s.x, y, s.z), q.setFromAxisAngle(up, s.heading), one)
        inst.setMatrixAt(i, m4.multiply(part.own))
        if (tiles) {
          tiles[2 * i] = s.tile % grid.cols
          tiles[2 * i + 1] = Math.floor(s.tile / grid.cols)
        }
      })
      if (tiles) inst.geometry = inst.geometry.clone().setAttribute('aTile', new InstancedBufferAttribute(tiles, 2))
      inst.computeBoundingSphere()
      inst.name = `signs:${piece}`
      out.push(inst)
    }
  }
  return out
}

export function LinesideSigns({
  track,
  rails,
  platforms,
  heightfield,
}: {
  track: TrainTrack
  rails: [number, number][][]
  platforms: [number, number][][]
  heightfield: Heightfield
}) {
  const [kitset, setKitset] = useState<Kitset | null>(null)
  useEffect(() => {
    let cancelled = false
    loadKitset()
      .then((ks) => !cancelled && setKitset(ks))
      .catch((e) => console.warn('lineside signs failed to load:', e))
    return () => {
      cancelled = true
    }
  }, [])
  const meshes = useMemo(() => {
    if (!kitset) return []
    const signs = linesideSigns(network, trackLayout, track, {
      clear: kitset.kit.place.CLEAR,
      warningBefore: kitset.kit.place.WARNING_BEFORE,
      halfTile: kitset.faces.half,
      notices: { from: kitset.kit.place.NOTICE_FROM, to: kitset.kit.place.NOTICE_TO, count: kitset.faces.notices.count },
      rails,
      platforms,
    })
    if (import.meta.env.DEV) (window as unknown as { signs?: SignPlace[] }).signs = signs
    const built = build(kitset, signs, heightfield)
    return built
  }, [kitset, track, rails, platforms, heightfield])
  useEffect(() => () => meshes.forEach((m) => m.dispose()), [meshes])
  return (
    <>
      {meshes.map((m) => (
        <primitive key={m.name + m.uuid} object={m} />
      ))}
    </>
  )
}
