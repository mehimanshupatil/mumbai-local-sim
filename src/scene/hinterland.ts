/**
 * The land beyond the baked terrain (#269): made up, for the skirt round the
 * plate to stand on, so the map carries on to the horizon as land would rather
 * than as one flat slab. East of the coast the real country rises: a coastal
 * plain of low hills, then the Sahyadri escarpment some 50–60 km east of the
 * plate's edge (Matheran, the Kasara ghat), cut by valleys, then the Deccan
 * plateau beyond. Heights are real metres, scene x east and z south; the
 * shapes are seeded noise, the same every load. Pure, so it is tested.
 */
import { MathUtils } from 'three'

/** Metres east of the plate's east edge where the escarpment starts rising, and where its crest is: the real one drops some 600 m in a few kilometres. */
export const SCARP_FROM_M = 49_000
export const SCARP_CREST_M = 56_000
/** Where the outlying hills stand in front of it (as Matheran and Prabalgad do), and how high. */
const OUTLIERS_FROM_M = 18_000
const OUTLIERS_TO_M = 46_000
const OUTLIERS_Y = 750
/** The plateau's height beyond the crest, and how high the crest's peaks stand over it. */
export const PLATEAU_Y = 600
const PEAKS_Y = 420
/** The coastal plain's hills. */
const PLAIN_Y = 140

function hash(i: number, j: number, seed: number): number {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2246822519)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smooth value noise, 0 to 1, with a lattice cell `cellM` metres across. */
export function valueNoise(x: number, z: number, cellM: number, seed: number): number {
  const u = x / cellM
  const v = z / cellM
  const i = Math.floor(u)
  const j = Math.floor(v)
  const fx = MathUtils.smootherstep(u - i, 0, 1)
  const fz = MathUtils.smootherstep(v - j, 0, 1)
  return MathUtils.lerp(
    MathUtils.lerp(hash(i, j, seed), hash(i + 1, j, seed), fx),
    MathUtils.lerp(hash(i, j + 1, seed), hash(i + 1, j + 1, seed), fx),
    fz,
  )
}

/** Fractal noise, 0 to 1: `octaves` of value noise, each half the size and weight of the last. */
function fbm(x: number, z: number, cellM: number, octaves: number, seed: number): number {
  let sum = 0
  let w = 0.5
  let total = 0
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x, z, cellM, seed + o * 17) * w
    total += w
    w *= 0.5
    cellM *= 0.5
  }
  return sum / total
}

/** Ridged fractal noise, 0 to 1: sharp crests and soft valleys, for hills cut by streams. */
function ridged(x: number, z: number, cellM: number, octaves: number, seed: number): number {
  let sum = 0
  let w = 0.5
  let total = 0
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(valueNoise(x, z, cellM, seed + o * 31) * 2 - 1)
    sum += n * n * w
    total += w
    w *= 0.5
    cellM *= 0.5
  }
  return sum / total
}

/**
 * The made-up ground's height at a scene point, metres; `eastEdgeX` is the
 * plate's east edge in scene x. West of it, the coastal plain's low hills
 * (the sea is the water mask's to cut, not this); then the escarpment, its
 * crest wandering east and west along the coast, and the plateau.
 */
export function hinterlandHeight(x: number, z: number, eastEdgeX: number): number {
  const east = x - eastEdgeX
  // The crest's line wanders a few kilometres either way along the coast.
  const wander = (valueNoise(0, z, 40_000, 7) - 0.5) * 16_000
  const e = east - wander
  const plain = PLAIN_Y * ridged(x, z, 9_000, 4, 11) * MathUtils.smoothstep(east, -20_000, 10_000)
  // The scarp's foot and crest wander in and out a few kilometres more, as spurs and bays.
  const bays = (fbm(x, z, 9_000, 3, 29) - 0.5) * 9_000
  const rise = MathUtils.smootherstep(e + bays, SCARP_FROM_M, SCARP_CREST_M)
  // Peaks along the crest, sharp-topped, fading back into the plateau behind it.
  const crestBand = Math.exp(-(((e + bays - SCARP_CREST_M) / 6_000) ** 2))
  const peaks = PEAKS_Y * ridged(x, z, 10_000, 5, 23) * crestBand
  // Outlying massifs on the plain: the ridged noise's highest crests only, steep-sided.
  const band = MathUtils.smoothstep(east, OUTLIERS_FROM_M, OUTLIERS_FROM_M + 6_000) * (1 - MathUtils.smoothstep(e, OUTLIERS_TO_M - 4_000, OUTLIERS_TO_M))
  const massif = Math.max(0, ridged(x, z, 12_000, 4, 61) - 0.55) / 0.45
  const outliers = OUTLIERS_Y * massif * massif * band
  // Gullies down the face, and the plateau's own swell.
  const face = 220 * (ridged(x, z, 3_500, 4, 37) - 0.4) * rise * (1 - rise) * 4
  const swell = 90 * (fbm(x, z, 30_000, 3, 41) - 0.5) * rise
  return Math.max(0, plain + outliers + PLATEAU_Y * rise + peaks + face + swell)
}

/** What kind of cover a made-up point wears, 0 to 1 each: forest (the steep face and crest), and dry grass (the plateau). */
export function hinterlandCover(x: number, z: number, eastEdgeX: number): { forest: number; dry: number } {
  const y = hinterlandHeight(x, z, eastEdgeX)
  const forest = MathUtils.clamp(MathUtils.smoothstep(y, 150, 450) * (0.6 + 0.4 * valueNoise(x, z, 5_000, 53)), 0, 1)
  const dry = MathUtils.smoothstep(x - eastEdgeX, SCARP_CREST_M, SCARP_CREST_M + 25_000)
  return { forest: forest * (1 - dry * 0.7), dry }
}

/** Texels to a side of the patchwork tile, and the metres it spans. */
export const FIELDS_SIZE = 512
export const FIELDS_M = 26_800
/** Texels to a side of one field plot (about 420 m), and lattice cells across the tile for the groves and the finer mottling. */
const PLOT_TEXELS = 8
const GROVE_CELLS = 12
const MOTTLE_CELLS = 38

/** Value noise repeating over a tile `cells` lattice points across, at (u, v) in 0..1. */
function tiledNoise(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells
  const y = v * cells
  const i = Math.floor(x)
  const j = Math.floor(y)
  const fx = MathUtils.smootherstep(x - i, 0, 1)
  const fy = MathUtils.smootherstep(y - j, 0, 1)
  const h = (a: number, b: number) => hash(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, seed)
  return MathUtils.lerp(MathUtils.lerp(h(i, j), h(i + 1, j), fx), MathUtils.lerp(h(i, j + 1), h(i + 1, j + 1), fx), fy)
}

/**
 * The made-up land's patchwork as one repeating RGBA tile, for one texture
 * read a pixel (each read over the whole screen costs about a millisecond):
 * red the groves a couple of kilometres across, green a finer mottling, blue
 * each field plot's own shade, constant over its square. Mipmapped, it fades
 * itself out with distance.
 */
export function fieldsTile(size = FIELDS_SIZE): Uint8Array {
  const out = new Uint8Array(size * size * 4)
  const plots = size / PLOT_TEXELS
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const u = i / size
      const v = j / size
      const o = (j * size + i) * 4
      out[o] = Math.round(tiledNoise(u, v, GROVE_CELLS, 71) * 255)
      out[o + 1] = Math.round(tiledNoise(u, v, MOTTLE_CELLS, 73) * 255)
      out[o + 2] = Math.round(hash(Math.floor(i / PLOT_TEXELS) % plots, Math.floor(j / PLOT_TEXELS) % plots, 79) * 255)
      out[o + 3] = 255
    }
  return out
}
