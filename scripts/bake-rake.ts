/**
 * Bake the authored Rake (data/rake-source/, three.js Object3D.toJSON as
 * supplied; on the maintainer's machine only, never committed: the author
 * sells the originals) into public/models/rake.glb, a derived, lower-detail
 * version (`scripts/lib/derive.ts`): one named mesh per part, each in its own local
 * frame, ready for Fleet to instance (ADR 0004).
 *
 * The supplied files are a whole 12-car Rake placed on a curve somewhere in the
 * friend's world, Z-up, unlit (vertex colours, no normals), with the shadow on
 * a hidden layer and 15 cm under the ground. The bake:
 *   - takes one of each part (front cab, coach, rear cab, pantograph) in the
 *     frame of the vehicle it belongs to, dropping the world placement;
 *   - turns Z-up/+Y-forward into the scene's Y-up/+Z-forward, rail level at y 0;
 *   - repaints, welds and simplifies each body part (`derive`), so what
 *     ships is not the friend's model;
 *   - computes normals, so the sim's sun and night light the Rake;
 *   - gathers the front cab's lamp and board glows into `light_glow`;
 *   - rebuilds the shadow as one per-coach quad on the rail plane;
 *   - tags the side-window glass (`_WINDOW`), which the supplied colours paint
 *     always-lit, so the sim can darken it by day and light it by night;
 *   - adds tail lamps and a destination board on the cab face, placed off the
 *     supplied lamp glows.
 *
 * Parts: cab_front, coach, cab_rear, pantograph (coach frame), light_glow,
 * tail_lamps and destination_board (cab frame),
 * (cab_front frame), coach_shadow. Coach pitch is COACH_PITCH_M in the GLB's
 * extras, read from the supplied spacing.
 *
 * Deterministic: the same inputs bake the same bytes. `--check` re-bakes in
 * memory and fails if the committed GLB differs.
 *
 * Usage: pnpm bake:rake [--check] [--source <dir>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO, type Material } from '@gltf-transform/core'
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three'
import { derive, unwelded } from './lib/derive'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourceArg = process.argv.indexOf('--source')
const SRC = sourceArg > 0 ? resolve(process.argv[sourceArg + 1]) : join(ROOT, 'data', 'rake-source')
const OUT = join(ROOT, 'public', 'models', 'rake.glb')
const CHECK = process.argv.includes('--check')

/** The shadow sits this far above the rail plane, clear of the track ribbon. */
const SHADOW_LIFT_M = 0.2
/**
 * Window glass, in scene axes: the side faces (|x| past this), between sill and
 * head, painted a warm colour (the supplied lit-window orange and amber).
 */
const WINDOW_SIDE_X = 1.6
const WINDOW_SILL_Y = 2.1
const WINDOW_HEAD_Y = 3.2
/** Lamp and board faces stand this far proud of the cab face, clear of it. */
const FACE_PROUD_M = 0.03
const TAIL_LAMP_M = 0.32
/** The LED destination board: under the top headlamp, across the cab face. */
const BOARD_W_M = 1.4
const BOARD_H_M = 0.3
const BOARD_BELOW_HEADLAMP_M = 0.4

/** 1 on every vertex of side-window glass, 0 elsewhere. */
function tagWindows(g: BufferGeometry): BufferGeometry {
  const p = g.getAttribute('position')
  const c = g.getAttribute('color')
  const tag = new Float32Array(p.count)
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i)
    const r = c.getX(i)
    const warm = r >= 0.5 && c.getZ(i) <= 0.6 * r
    tag[i] = Math.abs(p.getX(i)) >= WINDOW_SIDE_X && y >= WINDOW_SILL_Y && y <= WINDOW_HEAD_Y && warm ? 1 : 0
  }
  g.setAttribute('window', new BufferAttribute(tag, 1))
  return g
}

/** A w x h quad facing +Z (out of a cab's face), centred at (x, y, z). */
function quad(x: number, y: number, z: number, w: number, h: number): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([x - w / 2, y + h / 2, z, x + w / 2, y + h / 2, z, x - w / 2, y - h / 2, z, x + w / 2, y - h / 2, z]), 3),
  )
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]), 2))
  g.setIndex([0, 2, 1, 2, 3, 1])
  return g
}

interface JsonGeometry {
  uuid: string
  type: string
  data?: { attributes: Record<string, { array: number[]; itemSize: number }>; index?: { array: number[] } }
  width?: number
  height?: number
}
interface JsonObject {
  type: string
  geometry?: string
  material?: string
  matrix: number[]
  children?: JsonObject[]
}
interface JsonScene {
  geometries: JsonGeometry[]
  materials: { uuid: string; color?: number; opacity?: number }[]
  images: { uuid: string; url: string }[]
  object: JsonObject
}

/** Source Z-up, +Y forward → scene Y-up, +Z forward: (x, y, z) → (-x, z, y), a proper rotation. */
const TO_SCENE = new Matrix4().set(-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1)

function geometryOf(scene: JsonScene, uuid: string): BufferGeometry {
  const json = scene.geometries.find((g) => g.uuid === uuid)
  if (!json) throw new Error(`geometry ${uuid} missing`)
  const g = new BufferGeometry()
  if (json.type === 'PlaneGeometry') {
    // A 1x1-unit (width x height) plane in its own XY, facing +Z, as three builds it.
    const w = (json.width ?? 1) / 2
    const h = (json.height ?? 1) / 2
    g.setAttribute('position', new BufferAttribute(new Float32Array([-w, h, 0, w, h, 0, -w, -h, 0, w, -h, 0]), 3))
    g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]), 2))
    g.setIndex([0, 2, 1, 2, 3, 1])
    return g
  }
  const { attributes, index } = json.data!
  for (const [name, a] of Object.entries(attributes)) {
    g.setAttribute(name, new BufferAttribute(new Float32Array(a.array), a.itemSize))
  }
  if (index) g.setIndex(index.array)
  return g
}

/** A part in scene orientation, its own frame: `local` places it within its parent vehicle. */
function part(scene: JsonScene, uuid: string, local = new Matrix4()): BufferGeometry {
  const g = geometryOf(scene, uuid)
  g.applyMatrix4(local)
  g.applyMatrix4(TO_SCENE)
  return g
}

/** `part`, derived: repainted, welded, simplified, then flat again for flat shading. */
async function derivedPart(scene: JsonScene, uuid: string, local = new Matrix4()): Promise<BufferGeometry> {
  const g = part(scene, uuid, local)
  const position = g.getAttribute('position').array
  const index = g.getIndex()?.array ?? Uint32Array.from({ length: position.length / 3 }, (_, i) => i)
  const d = unwelded(await derive({ position, color: g.getAttribute('color').array, index }))
  const out = new BufferGeometry()
  out.setAttribute('position', new BufferAttribute(d.position, 3))
  out.setAttribute('color', new BufferAttribute(d.color, 3))
  out.setIndex(new BufferAttribute(d.index, 1))
  return out
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  for (const p of parts) {
    const base = positions.length / 3
    positions.push(...(p.getAttribute('position').array as Float32Array))
    uvs.push(...(p.getAttribute('uv').array as Float32Array))
    index.push(...(p.getIndex()!.array as ArrayLike<number> as number[]).map((i) => i + base))
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  g.setIndex(index)
  return g
}

export async function bake(): Promise<Uint8Array> {
  const scene = JSON.parse(readFileSync(join(SRC, 'local.json'), 'utf8')) as JsonScene
  const shadowScene = JSON.parse(readFileSync(join(SRC, 'coach-shadow.json'), 'utf8')) as JsonScene
  const vehicles = scene.object.children ?? []
  const front = vehicles[0]
  const rear = vehicles[vehicles.length - 1]
  const coach = vehicles[1]
  const pantograph = vehicles.find((v) => v.children?.length && v !== front)?.children?.[0]
  if (vehicles.length !== 12 || !front.geometry || !rear.geometry || !coach.geometry || !pantograph?.geometry) {
    throw new Error('local.json is not the 12-car Rake this bake was written for')
  }

  // Coach pitch: centre to centre of two neighbours, read off the supplied placement.
  const at = (o: JsonObject) => new Vector3(o.matrix[12], o.matrix[13], o.matrix[14])
  const pitch = at(vehicles[1]).distanceTo(at(vehicles[2]))

  const glows = merged((front.children ?? []).map((c) => part(scene, c.geometry!, new Matrix4().fromArray(c.matrix))))

  // The supplied glows mark where the cab's lamps are: a headlamp top centre,
  // two lamps low at the corners. Tail lamps go on the low pair, the board
  // under the headlamp. Positions in scene axes: (x, y, z) -> (-x, z, y).
  const lamps = (front.children ?? []).map((c) => new Vector3(-c.matrix[12], c.matrix[14], c.matrix[13]))
  const headlamp = lamps.reduce((a, b) => (b.y > a.y ? b : a))
  const lowLamps = lamps.filter((l) => l !== headlamp)
  if (lowLamps.length !== 2) throw new Error('expected a headlamp and two low lamps on the front cab')
  const tailLamps = merged(lowLamps.map((l) => quad(l.x, l.y, l.z + FACE_PROUD_M, TAIL_LAMP_M, TAIL_LAMP_M)))
  const board = quad(0, headlamp.y - BOARD_BELOW_HEADLAMP_M, headlamp.z + FACE_PROUD_M, BOARD_W_M, BOARD_H_M)

  const shadowJson = shadowScene.geometries[0]
  const sw = (shadowJson.width ?? 0) / 2
  const sl = (shadowJson.height ?? 0) / 2
  const shadow = new BufferGeometry()
  shadow.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-sw, SHADOW_LIFT_M, -sl, sw, SHADOW_LIFT_M, -sl, -sw, SHADOW_LIFT_M, sl, sw, SHADOW_LIFT_M, sl]), 3),
  )
  shadow.setIndex([0, 2, 1, 2, 3, 1])

  const doc = new Document()
  doc.getRoot().getAsset().generator = 'mumbai-local-sim bake:rake'
  const buffer = doc.createBuffer()
  const root = doc.createScene('rake')
  doc.getRoot().setDefaultScene(root)
  root.setExtras({ coachPitchM: Math.round(pitch * 1000) / 1000 })

  const body = doc.createMaterial('body').setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.75).setMetallicFactor(0).setDoubleSided(true)
  const image = scene.images[0].url
  const glowTexture = doc
    .createTexture('glow')
    .setMimeType('image/png')
    .setImage(new Uint8Array(Buffer.from(image.slice(image.indexOf(',') + 1), 'base64')))
  const glow = doc
    .createMaterial('glow')
    .setBaseColorFactor([1, 1, 1, 1])
    .setBaseColorTexture(glowTexture)
    .setEmissiveFactor([1, 1, 1])
    .setEmissiveTexture(glowTexture)
    .setAlphaMode('BLEND')
    .setDoubleSided(true)
  const shadowColor = shadowScene.materials[0].color ?? 0
  const shadowMaterial = doc
    .createMaterial('shadow')
    .setBaseColorFactor([
      ((shadowColor >> 16) & 255) / 255,
      ((shadowColor >> 8) & 255) / 255,
      (shadowColor & 255) / 255,
      shadowScene.materials[0].opacity ?? 0.4,
    ])
    .setRoughnessFactor(1)
    .setMetallicFactor(0)
    .setAlphaMode('BLEND')

  const add = (name: string, g: BufferGeometry, material: Material, normals: boolean) => {
    if (normals) g.computeVertexNormals()
    const prim = doc.createPrimitive().setMaterial(material)
    for (const [attr, gltf] of [
      ['position', 'POSITION'],
      ['normal', 'NORMAL'],
      ['color', 'COLOR_0'],
      ['uv', 'TEXCOORD_0'],
      ['window', '_WINDOW'],
    ] as const) {
      const a = g.getAttribute(attr)
      if (!a) continue
      const type = a.itemSize === 1 ? 'SCALAR' : a.itemSize === 2 ? 'VEC2' : 'VEC3'
      prim.setAttribute(gltf, doc.createAccessor().setType(type).setArray(new Float32Array(a.array)).setBuffer(buffer))
    }
    const index = g.getIndex()!.array
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(index)).setBuffer(buffer))
    root.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)))
  }
  add('cab_front', tagWindows(await derivedPart(scene, front.geometry)), body, true)
  add('coach', tagWindows(await derivedPart(scene, coach.geometry)), body, true)
  add('cab_rear', tagWindows(await derivedPart(scene, rear.geometry)), body, true)
  add('pantograph', await derivedPart(scene, pantograph.geometry, new Matrix4().fromArray(pantograph.matrix)), body, true)
  add('light_glow', glows, glow, false)
  add('coach_shadow', shadow, shadowMaterial, false)
  add('tail_lamps', tailLamps, glow, false)
  add('destination_board', board, glow, false)

  return new NodeIO().writeBinary(doc)
}

async function main() {
  const bytes = await bake()
  if (CHECK) {
    if (!existsSync(OUT) || !Buffer.from(bytes).equals(readFileSync(OUT))) {
      console.error('public/models/rake.glb is stale. Run pnpm bake:rake.')
      process.exit(1)
    }
    console.log('public/models/rake.glb matches a fresh bake')
    return
  }
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, bytes)
  console.log(`wrote public/models/rake.glb: ${(bytes.length / 1048576).toFixed(2)} MB`)
}

// Only when run as a script: the test imports bake() to compare the committed
// GLB with a fresh one, and must not write one.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
