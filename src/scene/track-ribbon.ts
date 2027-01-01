import { BufferAttribute, BufferGeometry } from 'three'
import { vertexNormals } from './vertex-normals'

/** Track ribbons float just above the rail formation to avoid z-fighting. */
export const TRACK_LIFT = 0.12
/** A single track's visible width: a broad-gauge sleeper (~2.75 m) and a
 * little ballast, sized so the texture's rails (23% and 77% across) sit at
 * broad gauge, 1,676 mm apart. */
export const TRACK_WIDTH_SCENE_M = 3.1
/** Length of track covered by one texture tile: 4 sleepers at the real
 * ~0.6 m spacing (see track-texture.ts). */
const TRACK_TILE_LENGTH_SCENE_M = 2.4

/**
 * A single running track as a textured ribbon (ballast+sleeper+rail, see
 * track-texture.ts) instead of a flat-colored line — width in scene metres,
 * UV.v scaled by along-track distance so the texture tiles realistically
 * regardless of a track's total length.
 */
export function trackRibbonGeometry(
  points: [number, number, number][],
  widthScene: number = TRACK_WIDTH_SCENE_M,
): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const half = widthScene / 2
  let dist = 0
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i]
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(points.length - 1, i + 1)]
    const dx = next[0] - prev[0]
    const dz = next[2] - prev[2]
    const len = Math.hypot(dx, dz) || 1
    const nx = -dz / len
    const nz = dx / len
    if (i > 0) {
      const [px, , pz] = points[i - 1]
      dist += Math.hypot(x - px, z - pz)
    }
    const v = dist / TRACK_TILE_LENGTH_SCENE_M
    positions.push(x + nx * half, y, z + nz * half, x - nx * half, y, z - nz * half)
    uvs.push(1, v, 0, v)
    if (i > 0) {
      const a = (i - 1) * 2
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geo.setIndex(indices)
  vertexNormals(geo)
  return geo
}
