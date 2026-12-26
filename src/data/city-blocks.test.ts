import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CITY_LAYERS, cityBlock, cityBlockFile, decodeContext, type CityIndex, type ContextCollection } from './context'

const dir = join(__dirname, '..', '..', 'public', 'context')
const index = JSON.parse(readFileSync(join(dir, 'city', 'index.json'), 'utf8')) as CityIndex
const blocks = new Map<string, ContextCollection>(
  Object.keys(index.blocks).map((key) => {
    const [bx, by] = key.split(',').map(Number)
    return [key, decodeContext(readFileSync(join(dir, 'city', cityBlockFile(bx, by))))]
  }),
)
const band = Object.fromEntries(CITY_LAYERS.map((l) => [l, decodeContext(readFileSync(join(dir, `${l}.pbf`)))]))

function firstPoint(f: ContextCollection['features'][number]): [number, number] {
  const g = f.geometry
  if (g.type === 'LineString') return g.coordinates[0] as [number, number]
  if (g.type === 'Polygon' || g.type === 'MultiLineString') return g.coordinates[0][0] as [number, number]
  if (g.type === 'MultiPolygon') return g.coordinates[0][0][0] as [number, number]
  throw new Error(`unexpected ${g.type}`)
}

// Decodes every block of the city: slow on a busy machine.
describe('the city south of Juhu, in blocks (#142)', { timeout: 30_000 }, () => {
  it('has a file for every block in the index, and no other', () => {
    const files = readdirSync(join(dir, 'city')).filter((f) => f !== 'index.json').sort()
    const listed = Object.keys(index.blocks)
      .map((k) => {
        const [bx, by] = k.split(',').map(Number)
        return cityBlockFile(bx, by)
      })
      .sort()
    expect(files).toEqual(listed)
    for (const [key, c] of blocks) expect(c.features.length).toBe(index.blocks[key].features)
  })

  it('files each feature once, in the block of its first point, and leaves out what the band has', () => {
    const seen = new Set<string>()
    const bandIds = new Set(CITY_LAYERS.flatMap((l) => band[l].features.map((f) => `${l}:${f.properties.id}`)))
    for (const [key, c] of blocks) {
      for (const f of c.features) {
        const id = `${f.properties._layer}:${f.properties.id}`
        expect(seen.has(id)).toBe(false)
        seen.add(id)
        expect(bandIds.has(id)).toBe(false)
        expect(CITY_LAYERS).toContain(f.properties._layer)
        const [lon, lat] = firstPoint(f)
        expect(cityBlock(lon, lat).join(',')).toBe(key)
      }
    }
  })

  it('has buildings at Colaba, Gateway of India, Worli and Juhu', () => {
    const places: [string, number, number][] = [
      ['Colaba Causeway', 72.832, 18.9145],
      ['Gateway of India', 72.8347, 18.922],
      ['Worli', 72.8156, 19.0096],
      ['Juhu', 72.8266, 19.1004],
    ]
    const buildings = [...band.buildings.features, ...[...blocks.values()].flatMap((c) => c.features.filter((f) => f.properties._layer === 'buildings'))]
    for (const [name, lon, lat] of places) {
      const near = buildings.filter((f) => {
        const [x, y] = firstPoint(f)
        return Math.abs(x - lon) < 0.003 && Math.abs(y - lat) < 0.003
      })
      expect(near.length, name).toBeGreaterThan(0)
    }
  })
})
