import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { decodeContext } from '../data/context'
import { RailIndex, type Pt } from './platform-layout'
import { createProjection } from './projection'
import { clearOfRails, corridorLocator, osmRails, PLATFORM_CLEAR_M, platformOutlines, RailSegments } from './railway-context'
import { buildTrainTrack } from './track-geometry'

const projection = createProjection(network)
const railway = decodeContext(readFileSync(join(__dirname, '../../public/context/railway.pbf')))
const rails = osmRails(railway, projection)
const platforms = platformOutlines(railway, projection, corridorLocator(buildTrainTrack(network, projection, 0)), network)

/** The nearest a ring comes to a rail, every half metre round it. */
function nearest(ring: Pt[], index: RailIndex): number {
  let min = Infinity
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2))
    for (let j = 0; j < n; j++) min = Math.min(min, index.nearest([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]))
  }
  return min
}

describe('platforms clear of the tracks', () => {
  it('keeps every platform edge a platform edge away from every rail', () => {
    const index = new RailIndex(rails as Pt[][], 25)
    const close = platforms.map((p) => ({ st: p.stationId, d: nearest(p.ring, index) })).filter((p) => p.d < PLATFORM_CLEAR_M - 0.02)
    expect(close).toEqual([])
  })

  it('leaves every Station that had a platform its platforms', () => {
    const served = new Set(platforms.flatMap((p) => (p.stationId ? [p.stationId] : [])))
    for (const s of network.stations) if (s.id !== 'dahanuroad') expect(served.has(s.id), s.id).toBe(true)
  })

  it('splits a platform a track runs through, and leaves one clear of the tracks alone', () => {
    const through = new RailSegments([
      [
        [0, -50],
        [0, 50],
      ],
    ])
    const island: Pt[] = [
      [-6, -40],
      [6, -40],
      [6, 40],
      [-6, 40],
    ]
    const pieces = clearOfRails(island, through)
    expect(pieces).toHaveLength(2)
    for (const piece of pieces) for (const [x] of piece) expect(Math.abs(x)).toBeGreaterThanOrEqual(PLATFORM_CLEAR_M - 1e-9)
    const beside: Pt[] = island.map(([x, z]) => [x + 10, z])
    expect(clearOfRails(beside, through)).toEqual([beside])
  })
})
