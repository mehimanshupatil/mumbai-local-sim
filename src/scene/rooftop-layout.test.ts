import { describe, expect, it } from 'vitest'
import { FACADE_FAMILIES, type CityBuilding } from './city-geometry'
import { ROOF_PIECES, roofProps } from './rooftop-layout'

type XZ = [number, number]
const fam = (f: (typeof FACADE_FAMILIES)[number]) => FACADE_FAMILIES.indexOf(f)

/** A w × d building turned by `turn` radians about (x, z), its roof at 12 m. */
function building(family: number, w: number, d: number, seed = 0.37, turn = 0, x = 100, z = -40): CityBuilding {
  const c = Math.cos(turn)
  const s = Math.sin(turn)
  const ring: XZ[] = [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ].map(([a, b]) => [x + a * c - b * s, z + a * s + b * c])
  return { rings: [ring], baseY: 0, topY: 12, raised: false, wall: [0.8, 0.7, 0.6], roof: [0.5, 0.5, 0.5], facade: { family, seed } }
}

const kinds = (b: CityBuilding) => roofProps(b).map((p) => ROOF_PIECES[p.piece])

/** Where a prop's corners are, from its middle, the building's axis and its size. */
function inside(b: CityBuilding, x: number, z: number) {
  const ring = b.rings[0]
  let r = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) r = !r
  }
  return r
}

describe('roof tops', () => {
  it('puts a stair head and a row of tanks on a block of flats, every one on its roof at its height', () => {
    for (const turn of [0, 0.4, 1.9]) {
      const b = building(fam('society'), 30, 14, 0.37, turn)
      const props = roofProps(b)
      expect(props.filter((p) => ROOF_PIECES[p.piece] === 'stair-head')).toHaveLength(1)
      expect(props.filter((p) => ROOF_PIECES[p.piece] === 'tank').length).toBeGreaterThanOrEqual(3)
      for (const p of props) {
        expect(p.y).toBe(12)
        expect(inside(b, p.x, p.z)).toBe(true)
      }
    }
  })

  it('keeps the tanks clear of each other and of the stair head', () => {
    const props = roofProps(building(fam('lowrise'), 24, 12, 0.81))
    const head = props.find((p) => ROOF_PIECES[p.piece] === 'stair-head')!
    const tanks = props.filter((p) => ROOF_PIECES[p.piece] === 'tank')
    expect(tanks.length).toBeGreaterThan(1)
    for (const a of tanks) {
      expect(Math.abs(a.x - head.x)).toBeGreaterThan(1.5 + 0.55)
      for (const t of tanks) if (t !== a) expect(Math.hypot(a.x - t.x, a.z - t.z)).toBeGreaterThan(1.2)
    }
  })

  it('turns the pieces to the building, and gives a tower its machine room and no plastic tanks', () => {
    const b = building(fam('tower'), 26, 22, 0.2, 0.6)
    const props = roofProps(b)
    expect(kinds(b)).toEqual(['tower-head'])
    // The longest wall runs at 0.6 rad; +x (the door) turned to it about up, three.js style.
    expect(Math.abs(Math.cos(props[0].yaw + 0.6))).toBeCloseTo(1, 5)
  })

  it('leaves a canopy, a building with no façade, and a roof too small, bare', () => {
    expect(roofProps({ ...building(fam('society'), 30, 14), raised: true })).toEqual([])
    expect(roofProps({ ...building(fam('society'), 30, 14), facade: undefined })).toEqual([])
    expect(roofProps(building(fam('society'), 3, 3))).toEqual([])
  })

  it('is the same every time for a building, and differs between buildings', () => {
    const a = building(fam('lowrise'), 22, 11, 0.123)
    expect(roofProps(a)).toEqual(roofProps(a))
    const counts = new Set([0.1, 0.3, 0.5, 0.7, 0.9].map((s) => roofProps(building(fam('lowrise'), 22, 11, s)).length))
    expect(counts.size).toBeGreaterThan(1)
  })
})
