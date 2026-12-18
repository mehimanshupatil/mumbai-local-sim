/**
 * What the sim ships is derived from the friend's models, never the models
 * themselves: he sells the originals, and asked that the copies here not
 * stand in for them. The originals stay on the maintainer's machine, out of
 * git (data/rake-source/, data/station-source/); every bake passes its
 * meshes through `derive`, which:
 *   - repaints each mesh in a palette of PALETTE_SIZE colours of its own
 *     (k-means over its colours, in sRGB), dropping the friend's shading
 *     while keeping each hue (posterizing per channel shifted them: the
 *     maroon went purple);
 *   - welds the mesh, then simplifies it to about SIMPLIFY_RATIO of its
 *     triangles with meshoptimizer, within SIMPLIFY_ERROR of its size, so
 *     fine detail rounds off while the silhouette holds.
 * The result reads the same from the sim's camera distances and is plainly
 * a lower-detail version.
 */
import { MeshoptSimplifier } from 'meshoptimizer'

export const PALETTE_SIZE = 16
const KMEANS_ROUNDS = 12
export const SIMPLIFY_RATIO = 0.5
/** Relative to the mesh's extent. */
export const SIMPLIFY_ERROR = 0.01

export interface MeshData {
  position: ArrayLike<number>
  color: ArrayLike<number>
  index: ArrayLike<number>
}
export interface DerivedMesh {
  position: Float32Array
  color: Float32Array
  index: Uint32Array
}

const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
const toLinear = (s: number) => (s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4))

type Rgb = [number, number, number]
/** Linear colour to sRGB; glow (over 1) stays linear, so it clusters apart. */
const srgbOf = (c: Rgb): Rgb => c.map((x) => (x > 1 ? x : toSrgb(Math.max(0, x)))) as Rgb
const linearOf = (c: Rgb): Rgb => c.map((x) => (x > 1 ? x : toLinear(x))) as Rgb
const dist2 = (a: Rgb, b: Rgb) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/**
 * A palette for a mesh's colours, and each colour's place in it: k-means in
 * sRGB, weighted by how many vertices carry a colour, seeded farthest-first
 * from the commonest colour so it is deterministic.
 */
export function palette(colours: ArrayLike<number>, k = PALETTE_SIZE): (c: Rgb) => Rgb {
  const counts = new Map<string, { c: Rgb; n: number }>()
  for (let i = 0; i < colours.length; i += 3) {
    const c = srgbOf([colours[i], colours[i + 1], colours[i + 2]])
    const key = c.map((x) => x.toFixed(4)).join(',')
    const e = counts.get(key)
    if (e) e.n++
    else counts.set(key, { c, n: 1 })
  }
  const items = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)).map(([, e]) => e)
  const centres: Rgb[] = [items[0].c]
  while (centres.length < Math.min(k, items.length)) {
    let best = items[0]
    let bestD = -1
    for (const it of items) {
      const d = Math.min(...centres.map((c) => dist2(c, it.c)))
      if (d > bestD) {
        bestD = d
        best = it
      }
    }
    centres.push(best.c)
  }
  const nearest = (c: Rgb) => {
    let bi = 0
    for (let i = 1; i < centres.length; i++) if (dist2(c, centres[i]) < dist2(c, centres[bi])) bi = i
    return bi
  }
  for (let round = 0; round < KMEANS_ROUNDS; round++) {
    const sum = centres.map(() => [0, 0, 0, 0])
    for (const it of items) {
      const s = sum[nearest(it.c)]
      s[0] += it.c[0] * it.n
      s[1] += it.c[1] * it.n
      s[2] += it.c[2] * it.n
      s[3] += it.n
    }
    sum.forEach((s, i) => {
      if (s[3]) centres[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]
    })
  }
  const rounded = centres.map((c) => linearOf(c.map((x) => Math.round(x * 1000) / 1000) as Rgb))
  return (c) => rounded[nearest(srgbOf(c))]
}

/** Repaint, weld and simplify a mesh. Deterministic. */
export async function derive(mesh: MeshData, ratio = SIMPLIFY_RATIO): Promise<DerivedMesh> {
  await MeshoptSimplifier.ready
  // Weld: one vertex per distinct position and (repainted) colour.
  const paint = palette(mesh.color)
  const keyOf = new Map<string, number>()
  const pos: number[] = []
  const col: number[] = []
  const remap = new Uint32Array(mesh.position.length / 3)
  for (let v = 0; v < remap.length; v++) {
    const p = [mesh.position[3 * v], mesh.position[3 * v + 1], mesh.position[3 * v + 2]]
    const c = paint([mesh.color[3 * v], mesh.color[3 * v + 1], mesh.color[3 * v + 2]])
    const key = `${p.map((x) => Math.round(x * 1e4)).join(',')}|${c.map((x) => Math.round(x * 1e4)).join(',')}`
    let i = keyOf.get(key)
    if (i == null) {
      i = pos.length / 3
      keyOf.set(key, i)
      pos.push(...p)
      col.push(...c)
    }
    remap[v] = i
  }
  const welded = Uint32Array.from(mesh.index, (v) => remap[v])
  const positions = new Float32Array(pos)
  const colours = new Float32Array(col)
  const target = Math.floor((welded.length / 3) * ratio) * 3
  // Colour seams count as much as shape, so the livery's edges stay put.
  const [simplified] = MeshoptSimplifier.simplifyWithAttributes(
    welded,
    positions,
    3,
    colours,
    3,
    [1, 1, 1],
    null,
    target,
    SIMPLIFY_ERROR,
  )
  // Keep only the vertices still used, in first-use order.
  const used = new Map<number, number>()
  const outPos: number[] = []
  const outCol: number[] = []
  const index = new Uint32Array(simplified.length)
  simplified.forEach((v, k) => {
    let i = used.get(v)
    if (i == null) {
      i = outPos.length / 3
      used.set(v, i)
      outPos.push(positions[3 * v], positions[3 * v + 1], positions[3 * v + 2])
      outCol.push(colours[3 * v], colours[3 * v + 1], colours[3 * v + 2])
    }
    index[k] = i
  })
  return { position: new Float32Array(outPos), color: new Float32Array(outCol), index }
}

/** Flat-shaded form of an indexed mesh: three vertices per triangle, index 0..n. */
export function unwelded(m: DerivedMesh): DerivedMesh {
  const n = m.index.length
  const position = new Float32Array(3 * n)
  const color = new Float32Array(3 * n)
  for (let k = 0; k < n; k++) {
    const v = m.index[k]
    position.set(m.position.subarray(3 * v, 3 * v + 3), 3 * k)
    color.set(m.color.subarray(3 * v, 3 * v + 3), 3 * k)
  }
  return { position, color, index: Uint32Array.from({ length: n }, (_, k) => k) }
}
