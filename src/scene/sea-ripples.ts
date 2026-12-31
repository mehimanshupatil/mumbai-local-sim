/**
 * The sea's chop (#269): a tile of small waves' slopes, worked out once at
 * load and scrolled across the water twice at two sizes by the shader, in
 * place of a dozen analytic waves a pixel. Its mip levels average the slopes
 * away with distance, so the far sea doesn't shimmer; plain trilinear, since
 * anisotropic filtering at the sea's grazing look cost the frame ~2 ms.
 *
 * The waves have whole numbers of cycles across the tile, so it repeats with
 * no seam; their directions spread round the onshore wind, the shorter ones
 * wider, their heights falling off with frequency as a wind sea's do.
 */
import { MathUtils, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three'

/** Texels to a side of the tile. */
export const RIPPLE_SIZE = 256
/** The largest slope stored: a texel's 0–255 covers -RIPPLE_MAX…RIPPLE_MAX. */
export const RIPPLE_MAX = 0.6
/** How many waves are summed into the tile. */
const WAVES = 28
/** The spread of their directions round the wind, radians, widening for the short ones. */
const SPREAD = 0.7
/** Root-mean-square slope the tile is scaled to. */
const RMS_SLOPE = 0.16

/** Seeded, so every load draws the same sea. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The tile's slopes, d(height)/dx and d(height)/dz in units of the tile's own
 * size times 2π, interleaved, `size` × `size`, scaled to `RMS_SLOPE`.
 */
export function rippleSlopes(size = RIPPLE_SIZE, seed = 269): Float32Array {
  const rand = rng(seed)
  const waves: { kx: number; kz: number; amp: number; phase: number }[] = []
  for (let n = 0; n < WAVES; n++) {
    // Cycles across the tile, 3 to 24, more of the long ones.
    const cycles = 3 + Math.floor(21 * rand() ** 1.6)
    const angle = (rand() - 0.5) * 2 * SPREAD * (0.6 + cycles / 24)
    const kx = Math.round(cycles * Math.cos(angle))
    const kz = Math.round(cycles * Math.sin(angle))
    if (kx === 0 && kz === 0) continue
    waves.push({ kx, kz, amp: 1 / Math.hypot(kx, kz) ** 1.5, phase: rand() * Math.PI * 2 })
  }
  const out = new Float32Array(size * size * 2)
  let sum2 = 0
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let sx = 0
      let sz = 0
      for (const w of waves) {
        const c = Math.cos(2 * Math.PI * ((w.kx * i + w.kz * j) / size) + w.phase) * w.amp
        sx += w.kx * c
        sz += w.kz * c
      }
      out[(j * size + i) * 2] = sx
      out[(j * size + i) * 2 + 1] = sz
      sum2 += sx * sx + sz * sz
    }
  const scale = RMS_SLOPE / Math.sqrt(sum2 / (size * size))
  for (let k = 0; k < out.length; k++) out[k] *= scale
  return out
}

/** Lattice cells across the tile for its noise channel. */
const NOISE_CELLS = 8

/**
 * Smooth value noise, 0 to 1, repeating over the tile (`cells` lattice points
 * to a side, wrapped), `size` × `size`, for the swells' warp in the same tap.
 */
export function rippleNoise(size = RIPPLE_SIZE, cells = NOISE_CELLS, seed = 2690): Float32Array {
  const rand = rng(seed)
  const lattice = Array.from({ length: cells * cells }, () => rand())
  const at = (i: number, j: number) => lattice[(j % cells) * cells + (i % cells)]
  const out = new Float32Array(size * size)
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = (i / size) * cells
      const y = (j / size) * cells
      const xi = Math.floor(x)
      const yi = Math.floor(y)
      const fx = MathUtils.smoothstep(x - xi, 0, 1)
      const fy = MathUtils.smoothstep(y - yi, 0, 1)
      out[j * size + i] = MathUtils.lerp(MathUtils.lerp(at(xi, yi), at(xi + 1, yi), fx), MathUtils.lerp(at(xi, yi + 1), at(xi + 1, yi + 1), fx), fy)
    }
  return out
}

/** The tile as a repeating, mipmapped texture: slopes in red and green, the noise in blue. */
export function rippleTexture(): DataTexture {
  const slopes = rippleSlopes()
  const noise = rippleNoise()
  const data = new Uint8Array(RIPPLE_SIZE * RIPPLE_SIZE * 4)
  for (let k = 0; k < RIPPLE_SIZE * RIPPLE_SIZE; k++) {
    for (let c = 0; c < 2; c++) data[k * 4 + c] = Math.round((MathUtils.clamp(slopes[k * 2 + c] / RIPPLE_MAX, -1, 1) * 0.5 + 0.5) * 255)
    data[k * 4 + 2] = Math.round(noise[k] * 255)
    data[k * 4 + 3] = 255
  }
  const tex = new DataTexture(data, RIPPLE_SIZE, RIPPLE_SIZE, RGBAFormat)
  tex.wrapS = tex.wrapT = RepeatWrapping
  tex.magFilter = LinearFilter
  tex.minFilter = LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}
