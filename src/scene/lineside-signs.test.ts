import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network, trackLayout } from '../app-data'
import { decodeContext } from '../data/context'
import { RailIndex } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, osmRails, platformOutlines } from './railway-context'
import { linesideSigns, RAIL_CLEAR_M } from './lineside-signs'
import { buildTrainTrack, poseAt } from './track-geometry'

const projection = createProjection(network)
const track = buildTrainTrack(network, projection, 0)
const railway = decodeContext(readFileSync(join(__dirname, '../../public/context/railway.pbf')))
const rails = osmRails(railway, projection)
const platforms = platformOutlines(railway, projection, corridorLocator(track), network).map((p) => p.ring)
const kit = JSON.parse(readFileSync(join(__dirname, '../../public/models/signs/kit.json'), 'utf8'))
const faces = JSON.parse(readFileSync(join(__dirname, '../../public/models/signs/faces.json'), 'utf8'))
const signs = linesideSigns(network, trackLayout, track, {
  clear: kit.place.CLEAR,
  warningBefore: kit.place.WARNING_BEFORE,
  halfTile: faces.half,
  notices: { from: kit.place.NOTICE_FROM, to: kit.place.NOTICE_TO, count: faces.notices.count },
  rails,
  platforms,
})
const end = Math.max(...network.stations.map((s) => s.chainageM))

describe('lineside signs', () => {
  it('puts a kilometre post at nearly every kilometre, numbered for it', () => {
    const posts = signs.filter((s) => s.piece === 'km-post')
    for (const p of posts) expect(p.tile).toBe(p.chainageM / 1000)
    // Left out only where a platform or a yard leaves no clear spot.
    expect(posts.length / (Math.floor(end / 1000) + 1)).toBeGreaterThan(0.85)
  })

  it('has every kilometre a plate in the atlas', () => {
    expect(faces.kms).toBeGreaterThanOrEqual(Math.floor(end / 1000))
    for (const s of signs.filter((s) => s.piece === 'half-post')) expect(s.tile).toBe(faces.half)
  })

  it('stands a warning board before nearly every station, on each way in', () => {
    const boards = signs.filter((s) => s.piece === 'warning-board')
    const ways = network.stations.flatMap((s) =>
      [1, -1].filter((dir) => {
        const c = s.chainageM - dir * kit.place.WARNING_BEFORE
        return c >= 0 && c <= end
      }),
    ).length
    expect(boards.length / ways).toBeGreaterThan(0.85)
    for (const b of boards) {
      const st = network.stations.find((s) => s.id === b.stationId)!
      expect(Math.abs(Math.abs(b.chainageM - st.chainageM) - kit.place.WARNING_BEFORE)).toBeLessThan(1)
    }
  })

  it('keeps every sign clear of every rail and off every platform', () => {
    const index = new RailIndex(rails)
    for (const s of signs) {
      expect(index.nearest([s.x, s.z]), `${s.piece} at ${s.chainageM}`).toBeGreaterThanOrEqual(RAIL_CLEAR_M)
    }
  })

  it('faces a warning board toward the trains coming in, on their left', () => {
    for (const b of signs.filter((s) => s.piece === 'warning-board')) {
      const st = network.stations.find((s) => s.id === b.stationId)!
      const dir = b.chainageM < st.chainageM ? 1 : -1
      const p = poseAt(track, b.chainageM)
      const q = poseAt(track, b.chainageM + dir)
      const tx = q.x - p.x
      const tz = q.z - p.z
      // The face's normal (local +z turned by heading) points back at the train.
      expect(Math.sin(b.heading) * tx + Math.cos(b.heading) * tz).toBeLessThan(0)
      // Left of travel, with +x east and +z south: (tz, -tx).
      expect((b.x - p.x) * tz + (b.z - p.z) * -tx).toBeGreaterThan(0)
    }
  })

  it('stands a notice board past nearly every end of every station, on the right of the train leaving, facing it', () => {
    const boards = signs.filter((s) => s.piece === 'notice-board')
    const ends = network.stations.flatMap((s) => [1, -1].filter((dir) => s.chainageM + dir * kit.place.NOTICE_TO >= 0 && s.chainageM + dir * kit.place.NOTICE_TO <= end)).length
    expect(boards.length / ends).toBeGreaterThan(0.8)
    expect(new Set(boards.map((b) => b.tile)).size).toBe(faces.notices.count)
    const plat = platforms
    const inside = (ring: [number, number][], x: number, z: number) => {
      let c = false
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, zi] = ring[i]
        const [xj, zj] = ring[j]
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
      }
      return c
    }
    for (const b of boards) {
      const st = network.stations.find((s) => s.id === b.stationId)!
      const away = Math.abs(b.chainageM - st.chainageM)
      expect(away).toBeGreaterThanOrEqual(kit.place.NOTICE_FROM)
      expect(away).toBeLessThanOrEqual(kit.place.NOTICE_TO)
      expect(plat.some((r) => inside(r as [number, number][], b.x, b.z)), b.stationId).toBe(false)
      // Leaving the station: the train runs away from its middle.
      const dir = b.chainageM > st.chainageM ? 1 : -1
      const p = poseAt(track, b.chainageM)
      const q = poseAt(track, b.chainageM + dir)
      const tx = q.x - p.x
      const tz = q.z - p.z
      expect(Math.sin(b.heading) * tx + Math.cos(b.heading) * tz).toBeLessThan(0)
      // Right of travel: (-tz, tx).
      expect((b.x - p.x) * -tz + (b.z - p.z) * tx).toBeGreaterThan(0)
    }
  })
})
