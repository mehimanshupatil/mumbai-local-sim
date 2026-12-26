import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import type { NetworkData } from '../data/network-types'
import westernJson from '../data/western.json'
import type { WaterMaskInfo } from './water-mask'

const dir = join(__dirname, '..', '..', 'public', 'terrain')
const info = JSON.parse(readFileSync(join(dir, 'water.json'), 'utf8')) as WaterMaskInfo
const terrain = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as WaterMaskInfo
const png = PNG.sync.read(readFileSync(join(dir, 'water.png')))

/** Whether the mask has water at a point: the shaders cut its grey at half. */
function wet(lon: number, lat: number): boolean {
  const x = Math.floor(((lon - info.west) / (info.east - info.west)) * info.width)
  const y = Math.floor(((info.north - lat) / (info.north - info.south)) * info.height)
  return png.data[(y * png.width + x) * 4] >= 128
}

describe('the water mask (pnpm bake:water)', () => {
  it('covers exactly the terrain, at the size it says', () => {
    expect([info.west, info.east, info.north, info.south]).toEqual([terrain.west, terrain.east, terrain.north, terrain.south])
    expect([png.width, png.height]).toEqual([info.width, info.height])
    // Every WebGL2 device takes a 4096 texture.
    expect(Math.max(png.width, png.height)).toBeLessThanOrEqual(4096)
  })

  it('keeps Panju island land, with Vasai creek water on both sides of it (#121)', () => {
    expect(wet(72.852, 19.335)).toBe(false)
    expect(wet(72.852, 19.3246)).toBe(true)
    expect(wet(72.852, 19.3404)).toBe(true)
  })

  it('has the open sea, the bays and the creeks as water', () => {
    expect(wet(72.8, 19.1)).toBe(true) // the Arabian Sea off Juhu
    expect(wet(72.828, 19.0335)).toBe(true) // Mahim bay
    expect(wet(72.8166, 18.9396)).toBe(true) // Back Bay
  })

  it('has every station on land', () => {
    const afloat = (westernJson as NetworkData).stations.filter((s) => wet(s.lon, s.lat)).map((s) => s.id)
    expect(afloat).toEqual([])
  })

  it('has the open sea all the way up the west edge, where the flood starts', () => {
    for (let y = 0; y < png.height; y += 64) expect(png.data[y * png.width * 4]).toBe(255)
  })
})
