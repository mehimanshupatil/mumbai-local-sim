import { BufferAttribute, type BufferGeometry } from 'three'

/**
 * `geometry.computeVertexNormals()`, the same arithmetic in the same order,
 * rounded to float32 at the same steps, so the normals are the same to the bit
 * (vertex-normals.test.ts), without three's vector per vertex read and written
 * back through the attribute: on the big meshes built at load (the terrain, the
 * mangroves' canopy, the platforms) that bookkeeping was most of the cost. A
 * geometry whose positions are not a plain float32 attribute goes to three's.
 */
export function vertexNormals(geometry: BufferGeometry): void {
  const position = geometry.getAttribute('position')
  const index = geometry.index
  if (!(position instanceof BufferAttribute) || !(position.array instanceof Float32Array) || position.itemSize !== 3 || position.normalized) {
    geometry.computeVertexNormals()
    return
  }
  const p = position.array
  let normal = geometry.getAttribute('normal')
  if (!(normal instanceof BufferAttribute) || normal.count !== position.count || !(normal.array instanceof Float32Array) || normal.itemSize !== 3 || normal.normalized) {
    normal = new BufferAttribute(new Float32Array(position.count * 3), 3)
    geometry.setAttribute('normal', normal)
  } else (normal.array as Float32Array).fill(0)
  const n = normal.array as Float32Array
  const count = index ? index.count : position.count
  const idx = index?.array
  for (let i = 0; i < count; i += 3) {
    const a = idx ? idx[i] : i
    const b = idx ? idx[i + 1] : i + 1
    const c = idx ? idx[i + 2] : i + 2
    const bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2]
    // cb = C − B, ab = A − B, cb × ab, as Vector3.crossVectors.
    const cx = p[c * 3] - bx, cy = p[c * 3 + 1] - by, cz = p[c * 3 + 2] - bz
    const ax = p[a * 3] - bx, ay = p[a * 3 + 1] - by, az = p[a * 3 + 2] - bz
    const x = cy * az - cz * ay
    const y = cz * ax - cx * az
    const z = cx * ay - cy * ax
    if (idx) {
      // Each corner's sum read, added to and stored back (float32) in turn, as three does.
      n[a * 3] += x; n[a * 3 + 1] += y; n[a * 3 + 2] += z
      n[b * 3] += x; n[b * 3 + 1] += y; n[b * 3 + 2] += z
      n[c * 3] += x; n[c * 3 + 1] += y; n[c * 3 + 2] += z
    } else {
      n[a * 3] = x; n[a * 3 + 1] = y; n[a * 3 + 2] = z
      n[b * 3] = x; n[b * 3 + 1] = y; n[b * 3 + 2] = z
      n[c * 3] = x; n[c * 3 + 1] = y; n[c * 3 + 2] = z
    }
  }
  // normalizeNormals: each divided by its length (or 1), as a multiply by the inverse.
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i], y = n[i + 1], z = n[i + 2]
    const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
    n[i] = x * s; n[i + 1] = y * s; n[i + 2] = z * s
  }
  normal.needsUpdate = true
}
