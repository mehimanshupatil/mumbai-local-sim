/**
 * The mangrove canopy's grain (#197), drawn once at load: a tile of tree crowns
 * seen from above, CANOPY_TILE_M across and repeating, as a shade map (each
 * crown a dome, light on top and dark in the gaps, a little lighter or yellower
 * than the next) and a normal map of the same domes. Sampled once a pixel by a
 * plain MeshStandardMaterial, where working the crowns out in the shader cost
 * the frame its budget at full resolution; the mipmaps fade it to its mean far off.
 */
import { DataTexture, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, UnsignedByteType, MathUtils } from 'three'

/** The tile's size in metres, its pixels, and how many crowns of each size across it. */
export const CANOPY_TILE_M = 36
const PX = 256
const BIG = 8
const SMALL = 16
const GRAIN = 72

function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35) ^ Math.imul(c + 1, 0x27d4eb2f)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  return (h >>> 0) / 4294967296
}

/** Crowns on an n × n grid wrapping round the tile: the dome's height (0 in the gaps, 1 on top) and the crown's own shade. */
function crowns(u: number, v: number, n: number, seed: number): [number, number] {
  const fx = u * n
  const fy = v * n
  const ix = Math.floor(fx)
  const iy = Math.floor(fy)
  let d = 8
  let own = 0.5
  for (let y = -1; y <= 1; y++)
    for (let x = -1; x <= 1; x++) {
      const cx = (((ix + x) % n) + n) % n
      const cy = (((iy + y) % n) + n) % n
      const px = ix + x + 0.1 + 0.8 * hash(cx, cy, seed)
      const py = iy + y + 0.1 + 0.8 * hash(cx, cy, seed + 1)
      const e = ((px - fx) ** 2 + (py - fy) ** 2) * (0.6 + 0.8 * hash(cx, cy, seed + 2))
      if (e < d) {
        d = e
        own = hash(cx, cy, seed + 3)
      }
    }
  return [MathUtils.clamp(1 - d * 1.5, 0, 1), own]
}

/** Smooth noise on an n × n grid wrapping round the tile. */
function grain(u: number, v: number, n: number): number {
  const fx = u * n
  const fy = v * n
  const ix = Math.floor(fx)
  const iy = Math.floor(fy)
  const tx = fx - ix
  const ty = fy - iy
  const sx = tx * tx * (3 - 2 * tx)
  const sy = ty * ty * (3 - 2 * ty)
  const h = (x: number, y: number) => hash(((x % n) + n) % n, ((y % n) + n) % n, 9)
  const a = h(ix, iy)
  const b = h(ix + 1, iy)
  const c = h(ix, iy + 1)
  const e = h(ix + 1, iy + 1)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + e) * sx * sy
}

export interface CanopyTextures {
  /** Multiplies the canopy's colour; its mean is `mean`. */
  shade: DataTexture
  mean: number
  normal: DataTexture
}

/** How tall the domes stand for the normal map, metres. */
const DOME_M = 1.2

export function canopyTextures(): CanopyTextures {
  const height = new Float32Array(PX * PX)
  const shade = new Uint8Array(PX * PX * 4)
  let sum = 0
  // The shade map holds the multiplier scaled by SCALE, to fit under 1.
  const SCALE = 0.6
  for (let j = 0; j < PX; j++)
    for (let i = 0; i < PX; i++) {
      const u = (i + 0.5) / PX
      const v = (j + 0.5) / PX
      const [bh, bo] = crowns(u, v, BIG, 1)
      const [sh, so] = crowns(u, v, SMALL, 5)
      const dome = Math.max(Math.sqrt(bh), Math.sqrt(sh) * 0.8)
      const n = dome * 0.75 + grain(u, v, GRAIN) * 0.25
      const own = bh > sh ? bo : so
      height[j * PX + i] = n
      // Gaps in their shade, the tops catching the light; each crown a little lighter or yellower.
      const f = 0.45 + 0.85 * n
      const tint = [0.85 + 0.3 * own, 0.92 + 0.18 * own, 0.85 + 0.05 * own]
      const k = (j * PX + i) * 4
      for (let c = 0; c < 3; c++) shade[k + c] = Math.min(255, Math.round(f * tint[c] * SCALE * 255))
      shade[k + 3] = 255
      sum += f * (tint[0] + tint[1] + tint[2]) / 3
    }
  const normal = new Uint8Array(PX * PX * 4)
  const m = CANOPY_TILE_M / PX
  for (let j = 0; j < PX; j++)
    for (let i = 0; i < PX; i++) {
      const at = (x: number, y: number) => height[(((y + PX) % PX) * PX + ((x + PX) % PX))] * DOME_M
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * m)
      const dy = (at(i, j + 1) - at(i, j - 1)) / (2 * m)
      const len = Math.hypot(dx, dy, 1)
      const k = (j * PX + i) * 4
      normal[k] = Math.round(((-dx / len) * 0.5 + 0.5) * 255)
      normal[k + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255)
      normal[k + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255)
      normal[k + 3] = 255
    }
  const texture = (data: Uint8Array) => {
    const t = new DataTexture(data, PX, PX, RGBAFormat, UnsignedByteType)
    t.wrapS = t.wrapT = RepeatWrapping
    t.minFilter = LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.anisotropy = 8
    t.colorSpace = NoColorSpace
    t.needsUpdate = true
    return t
  }
  return { shade: texture(shade), mean: (sum / (PX * PX)) * SCALE, normal: texture(normal) }
}
