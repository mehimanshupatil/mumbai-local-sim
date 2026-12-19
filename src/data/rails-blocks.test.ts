import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { P } from './rail-build'
import { decodeBlock, type RailsIndex } from './rails-blocks'

// The committed rails (`pnpm bake:rails`), every rail of the railway built from OSM.
const dir = path.resolve(__dirname, '../../public/context/rails')
const index = JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8')) as RailsIndex
const blocks = index.blocks.map((k) => decodeBlock(readFileSync(path.join(dir, `${k}.json`), 'utf8')))

describe('baked rails', () => {
  it('has a file for every block the index names, and no other', () => {
    expect(readdirSync(dir).sort()).toEqual([...index.blocks.map((k) => `${k}.json`), 'index.json'].sort())
  })

  it('lays a turnout at every OSM switch along the corridor (some 800) and a frog for each', () => {
    expect(index.turnouts.length).toBeGreaterThan(780)
    expect(index.crossings.filter((c) => c.acute).length).toBeGreaterThanOrEqual(index.turnouts.length)
  })

  it('leaves no rail stopping short: every end meets another piece, a crossing, a switch toe or the end of its track', () => {
    const key = ([x, z]: P) => `${Math.round(x * 20)},${Math.round(z * 20)}`
    const ends = new Map<string, number>()
    const pieces = blocks.flatMap((b) => b.rails)
    for (const r of pieces) for (const e of [r[0], r[r.length - 1]]) ends.set(key(e), (ends.get(key(e)) ?? 0) + 1)
    // Where tracks end: the first and last points of every route.
    const routeEnds: P[] = []
    const byRoute = new Map<number, { s0: number; points: P[] }[]>()
    for (const b of blocks) for (const r of b.routes) byRoute.set(r.id, [...(byRoute.get(r.id) ?? []), r])
    for (const chunks of byRoute.values()) {
      chunks.sort((a, b) => a.s0 - b.s0)
      routeEnds.push(chunks[0].points[0], chunks[chunks.length - 1].points.at(-1)!)
    }
    const near = (e: P, list: { x: number; z: number }[], m: number) => list.some((c) => Math.hypot(c.x - e[0], c.z - e[1]) < m)
    const gaps: P[] = []
    for (const r of pieces) {
      const len = r.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - r[i][0], p[1] - r[i][1]), 0)
      for (const e of [r[0], r[r.length - 1]]) {
        if ((ends.get(key(e)) ?? 0) > 1) continue // the next chunk of the same rail
        if (len < 6) continue // a check rail
        if (near(e, index.crossings, 8) || near(e, index.turnouts, 1.5)) continue
        if (routeEnds.some((p) => Math.hypot(p[0] - e[0], p[1] - e[1]) < 1.2)) continue
        gaps.push(e)
      }
    }
    expect(gaps).toEqual([])
  })

  it('carries a diverging road on its through road’s long sleepers no wider than where the two part', () => {
    for (const r of index.routes) for (const z of r.zones) for (const l of z.lateral) expect(Math.abs(l)).toBeLessThan(3.5)
  })
})
