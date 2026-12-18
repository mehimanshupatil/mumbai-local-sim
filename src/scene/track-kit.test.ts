import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// The track kit as the sim gets it (`pnpm bake:track`): every piece kit.json
// names has its model, and every track leaving a piece says where and which way.
const dir = path.resolve(__dirname, '../../public/models/track')
const kit = JSON.parse(readFileSync(path.join(dir, 'kit.json'), 'utf8')) as {
  gauge: number
  pieces: Record<string, { kind?: string; length: number; ends: { x: number; y: number; heading: number }[] }>
}

describe('the track kit', () => {
  it('is broad gauge', () => {
    expect(kit.gauge).toBe(1.676)
  })

  it('has every join the sim lays: turnouts both ways at 1 in 8.5 and 1 in 12, a scissors, diamonds and a buffer stop', () => {
    const names = Object.keys(kit.pieces).sort()
    for (const n of ['turnout-8.5-L', 'turnout-8.5-R', 'turnout-12-L', 'turnout-12-R', 'scissors-8.5', 'diamond-6', 'buffer-stop', 'sleeper'])
      expect(names).toContain(n)
  })

  it('ships the sim the pieces it lays: the sleeper and the buffer stop (its turnouts and crossings come from the baked rails)', () => {
    for (const name of ['sleeper', 'buffer-stop']) expect(existsSync(path.join(dir, `${name}.glb`)), name).toBe(true)
  })

  it('says where each track leaves a piece: a turnout three ways, its diverging track at 1 in N', () => {
    for (const [name, p] of Object.entries(kit.pieces)) {
      for (const e of p.ends) for (const v of [e.x, e.y, e.heading]) expect(Number.isFinite(v), name).toBe(true)
      if (p.kind !== 'turnout') continue
      expect(p.ends, name).toHaveLength(3)
      const n = Number(name.split('-')[1])
      expect(Math.abs(Math.tan(p.ends[2].heading)), name).toBeCloseTo(1 / n, 4)
    }
  })
})
