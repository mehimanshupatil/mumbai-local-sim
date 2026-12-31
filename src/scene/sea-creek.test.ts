import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { CREEK_CELL, creekGrid } from './sea-creek'
import type { WaterMaskInfo } from './water-mask'

const dir = join(__dirname, '..', '..', 'public', 'terrain')
const info = JSON.parse(readFileSync(join(dir, 'water.json'), 'utf8')) as WaterMaskInfo
const png = PNG.sync.read(readFileSync(join(dir, 'water.png')))
const water = new Uint8Array(png.width * png.height)
for (let i = 0; i < water.length; i++) water[i] = png.data[i * 4]
const midLat = ((info.north + info.south) / 2) * (Math.PI / 180)
const cellM: [number, number] = [
  ((info.east - info.west) * 111_320 * Math.cos(midLat)) / png.width,
  ((info.north - info.south) * 111_320) / png.height,
]
const grid = creekGrid(water, png.width, png.height, cellM)

/** How much of a creek the grid makes of a point, 0 to 1. */
function creek(lon: number, lat: number): number {
  const x = Math.floor((((lon - info.west) / (info.east - info.west)) * png.width) / CREEK_CELL)
  const y = Math.floor((((info.north - lat) / (info.north - info.south)) * png.height) / CREEK_CELL)
  return grid.data[y * grid.width + x] / 255
}

describe('where the sea is a creek (#269)', () => {
  it('makes the tidal creeks creek', () => {
    expect(creek(72.852, 19.3246)).toBeGreaterThan(0.8) // Vasai creek, south of Panju
    expect(creek(72.828, 19.0335)).toBeGreaterThan(0.5) // Mahim bay
  })

  it('keeps the open coast open sea, out to sea and just off the beach', () => {
    expect(creek(72.8, 19.1)).toBe(0) // off Juhu
    expect(creek(72.815, 19.1)).toBe(0) // a few hundred metres off Juhu beach
    expect(creek(72.7, 19.5)).toBe(0) // far out
  })

  it('reads a made-up channel as creek and a made-up coast as open', () => {
    const w = 200
    const h = 200
    const coast = new Uint8Array(w * h)
    const channel = new Uint8Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (x < 100) coast[y * w + x] = 255
        if (x >= 90 && x < 110) channel[y * w + x] = 255
      }
    const c = creekGrid(coast, w, h, [33, 33])
    const k = creekGrid(channel, w, h, [33, 33])
    const at = (g: typeof c, x: number) => g.data[12 * g.width + Math.floor(x / CREEK_CELL)] / 255
    expect(at(c, 95)).toBe(0)
    expect(at(k, 100)).toBe(1)
  })
})
