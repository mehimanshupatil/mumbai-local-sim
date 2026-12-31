import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import type { Pt } from './platform-layout'
import { peopleShare, platformPeople } from './platform-people'

// An island 270 m long and 10 m wide running north (-z), a track along each side (x = ±6.7).
const ISLAND: Pt[] = [
  [-5, 0],
  [5, 0],
  [5, -270],
  [-5, -270],
]
// A stair coming down 120–135 m along it, and a column every 6 m down the middle.
const STAIR: [number, number][] = [[120, 135]]
const COLUMNS: Pt[] = Array.from({ length: 45 }, (_, i): Pt => [0, -3 - 6 * i])

describe('the people waiting on a platform', () => {
  const { spots, sides } = platformPeople(ISLAND, [-1, 1], STAIR, COLUMNS, 7)

  it('stands them along both sides of an island, every metre or so in lanes back from the edge', () => {
    expect(sides).toHaveLength(2)
    for (const side of [0, 1]) {
      const mine = spots.filter((s) => s.side === side)
      // 262 m of platform past its ends, the stair's 17 m out of it, in three lanes.
      expect(mine.length).toBeGreaterThan(500)
      expect(mine.length).toBeLessThan(800)
      // Each on its own half, between the yellow line and the middle.
      for (const s of mine) {
        const fromEdge = 5 - Math.abs(s.x)
        expect(Math.sign(s.x)).toBe(side === 0 ? -1 : 1)
        expect(fromEdge).toBeGreaterThan(0.9)
        expect(fromEdge).toBeLessThan(5)
      }
    }
  })

  it('keeps them on the platform, off the stair, and clear of what stands on it', () => {
    for (const s of spots) {
      expect(s.z).toBeLessThan(-3.9)
      expect(s.z).toBeGreaterThan(-266.1)
      // Along the spine, which starts half a metre in from the end.
      const along = -s.z - 0.5
      expect(along > 119 && along < 136).toBe(false)
      for (const c of COLUMNS) expect(Math.hypot(s.x - c[0], s.z - c[1])).toBeGreaterThanOrEqual(0.6)
    }
  })

  it('mostly faces them to their track', () => {
    const toTrack = spots.filter((s) => Math.sign(s.face[0]) === Math.sign(s.x) && Math.abs(s.face[0]) > 0.7)
    expect(toTrack.length / spots.length).toBeGreaterThan(0.65)
    for (const s of spots) expect(Math.hypot(s.face[0], s.face[1])).toBeCloseTo(1, 5)
  })

  it('ranks each side 0 to 1, the middle and the stair foot filling before the ends', () => {
    for (const side of [0, 1]) {
      const ranks = spots.filter((s) => s.side === side).map((s) => s.rank)
      expect(Math.min(...ranks)).toBeGreaterThan(0)
      expect(Math.max(...ranks)).toBeLessThan(1)
      expect(new Set(ranks).size).toBe(ranks.length)
    }
    const first = spots.filter((s) => s.rank < 0.25)
    const ends = (list: typeof spots) => list.filter((s) => -s.z < 40 || -s.z > 230).length / list.length
    expect(ends(first)).toBeLessThan(ends(spots))
  })

  it('places the same people every time', () => {
    expect(platformPeople(ISLAND, [-1, 1], STAIR, COLUMNS, 7).spots).toEqual(spots)
    expect(platformPeople(ISLAND, [-1, 1], STAIR, COLUMNS, 8).spots).not.toEqual(spots)
  })

  it('fills a platform with a track along one side deeper, back to its wall', () => {
    const one = platformPeople(ISLAND, [1], [], [], 3).spots
    expect(Math.min(...one.map((s) => 5 - s.x))).toBeLessThan(1.6)
    expect(Math.max(...one.map((s) => 5 - s.x))).toBeGreaterThan(4)
  })

  it('shows a few late at night and most of a side in the peak', () => {
    expect(peopleShare(0)).toBeGreaterThan(0)
    expect(peopleShare(0)).toBeLessThan(0.05)
    expect(peopleShare(1)).toBeGreaterThan(0.75)
    expect(peopleShare(0.5)).toBeLessThan(peopleShare(0.8))
  })
})

describe("the people's figures, as the sim has them", () => {
  const kit = JSON.parse(readFileSync('public/models/people/kit.json', 'utf8')) as {
    figures: Record<string, { tris: number; farTris: number; materials: string[]; palettes: Record<string, string> }>
    palettes: Record<string, string[]>
  }

  it('has every figure near and far, light enough to draw by the thousand', () => {
    expect(Object.keys(kit.figures).length).toBeGreaterThanOrEqual(4)
    for (const [name, f] of Object.entries(kit.figures)) {
      expect(existsSync(`public/models/people/${name}.glb`)).toBe(true)
      expect(existsSync(`public/models/people/${name}-far.glb`)).toBe(true)
      expect(f.tris).toBeLessThan(800)
      expect(f.farTris).toBeLessThan(100)
    }
  })

  it('colours every white part from a palette it has', () => {
    for (const f of Object.values(kit.figures)) {
      expect(f.materials).toEqual(expect.arrayContaining(['skin', 'top']))
      for (const m of ['skin', 'top', 'bottom', 'bag'].filter((m) => f.materials.includes(m))) expect(kit.palettes[f.palettes[m]]?.length).toBeGreaterThan(0)
    }
  })
})
