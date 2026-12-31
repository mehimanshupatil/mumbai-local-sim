/**
 * Where the water is a creek rather than the open sea (#269), worked out once
 * from the water mask for the sea's shader: a creek has land on both sides a
 * couple of kilometres out, north and south or east and west, where an open
 * coast has land on one side only. Mahim Bay, the Mithi, the Vasai creek and
 * the creeks through the mangroves come out as creek; the coast does not.
 *
 * Done on a coarse grid (`CREEK_CELL` mask pixels to a side), since the
 * answer changes over kilometres, and read by the shader as one texture
 * instead of four blurred lookups a pixel.
 */
import { MathUtils } from 'three'

/** Mask pixels to a side of each cell of the creek grid. */
export const CREEK_CELL = 4
/** Half the width of the box each side's water is averaged over, metres. */
const SIDE_HALF_M = 750
/** How far out on each side the land is looked for, metres. */
const AWAY_M = 2500
/** Where "land both sides" starts and is full (the product of the two sides' land shares). */
const CREEK_FROM = 0.15
const CREEK_TO = 0.8

/**
 * The creek grid: 0 open water or land, 255 a creek, `CREEK_CELL` times
 * coarser than the mask. `water` is the mask, one byte a pixel, row 0 north;
 * `cellM` the metres a mask pixel spans across (x) and down (z). Past the mask
 * the open sea carries on west, the land east, the edge north and south, as
 * the shader's `waterAt` has it.
 */
export function creekGrid(water: Uint8Array, width: number, height: number, cellM: [number, number]): { data: Uint8Array; width: number; height: number } {
  const w = Math.ceil(width / CREEK_CELL)
  const h = Math.ceil(height / CREEK_CELL)
  const cover = new Float32Array(w * h)
  for (let y = 0; y < height; y++) {
    const row = ((y / CREEK_CELL) | 0) * w
    for (let x = 0; x < width; x++) cover[row + ((x / CREEK_CELL) | 0)] += water[y * width + x] / 255
  }
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const cw = Math.min(CREEK_CELL, width - i * CREEK_CELL)
      const ch = Math.min(CREEK_CELL, height - j * CREEK_CELL)
      cover[j * w + i] /= cw * ch
    }
  const mx = cellM[0] * CREEK_CELL
  const mz = cellM[1] * CREEK_CELL
  const blurred = boxBlur(cover, w, h, Math.max(1, Math.round(SIDE_HALF_M / mx)), Math.max(1, Math.round(SIDE_HALF_M / mz)))
  const dx = Math.round(AWAY_M / mx)
  const dz = Math.round(AWAY_M / mz)
  // Water round a cell, past the grid's edge as the shader carries the mask on.
  const at = (i: number, j: number) => (i >= w ? 0 : blurred[MathUtils.clamp(j, 0, h - 1) * w + Math.max(0, i)])
  const data = new Uint8Array(w * h)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const ns = (1 - at(i, j - dz)) * (1 - at(i, j + dz))
      const ew = (1 - at(i - dx, j)) * (1 - at(i + dx, j))
      data[j * w + i] = Math.round(255 * MathUtils.smoothstep(Math.max(ns, ew), CREEK_FROM, CREEK_TO))
    }
  return { data, width: w, height: h }
}

/** A box blur `rx` cells each way across and `rz` down, edges clamped. */
function boxBlur(src: Float32Array, w: number, h: number, rx: number, rz: number): Float32Array {
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  for (let j = 0; j < h; j++) {
    let sum = 0
    for (let k = -rx; k <= rx; k++) sum += src[j * w + MathUtils.clamp(k, 0, w - 1)]
    for (let i = 0; i < w; i++) {
      tmp[j * w + i] = sum / (2 * rx + 1)
      sum += src[j * w + Math.min(w - 1, i + rx + 1)] - src[j * w + Math.max(0, i - rx)]
    }
  }
  for (let i = 0; i < w; i++) {
    let sum = 0
    for (let k = -rz; k <= rz; k++) sum += tmp[MathUtils.clamp(k, 0, h - 1) * w + i]
    for (let j = 0; j < h; j++) {
      out[j * w + i] = sum / (2 * rz + 1)
      sum += tmp[Math.min(h - 1, j + rz + 1) * w + i] - tmp[Math.max(0, j - rz) * w + i]
    }
  }
  return out
}
