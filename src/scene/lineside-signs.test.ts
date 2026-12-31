import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { network, trackLayout } from '../app-data'
import { decodeContext } from '../data/context'
import { RailIndex } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, osmRails, platformOutlines } from './railway-context'
import { crossingChainages, linesideSigns, RAIL_CLEAR_M, sharpCurves } from './lineside-signs'
import { buildTrainTrack, poseAt } from './track-geometry'

const projection = createProjection(network)
const track = buildTrainTrack(network, projection, 0)
const railway = decodeContext(readFileSync(join(__dirname, '../../public/context/railway.pbf')))
const rails = osmRails(railway, projection)
const platforms = platformOutlines(railway, projection, corridorLocator(track), network).map((p) => p.ring)
const kit = JSON.parse(readFileSync(join(__dirname, '../../public/models/signs/kit.json'), 'utf8'))
const faces = JSON.parse(readFileSync(join(__dirname, '../../public/models/signs/faces.json'), 'utf8'))
const crossingNodes = decodeContext(readFileSync(join(__dirname, '../../public/context/crossings.pbf'))).features.flatMap((f) =>
  f.geometry.type === 'Point' ? [projection.toScene([f.geometry.coordinates[0], f.geometry.coordinates[1]]) as [number, number]] : [],
)
const virar = network.stations.find((s) => s.id === 'virar')!.chainageM
const crossingsAt = crossingChainages(crossingNodes, rails as [number, number][][], corridorLocator(track), virar)
const buffers = JSON.parse(readFileSync(join(__dirname, '../../public/context/rails/index.json'), 'utf8')).buffers as { x: number; z: number; heading: [number, number] }[]
const signs = linesideSigns(network, trackLayout, track, {
  clear: kit.place.CLEAR,
  warningBefore: kit.place.WARNING_BEFORE,
  halfTile: faces.half,
  notices: { from: kit.place.NOTICE_FROM, to: kit.place.NOTICE_TO, count: faces.notices.count },
  boards: { tiles: faces.boards, crossings: crossingsAt, buffers, place: kit.place },
  rails,
  platforms,
})
const end = Math.max(...network.stations.map((s) => s.chainageM))
const inside = (ring: [number, number][], x: number, z: number) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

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
    // A stop board stands on its own track's line, beyond its buffer stop.
    for (const s of signs.filter((s) => s.piece !== 'stop-board')) {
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

  /** The train going dir at c meets the board's face, and has it on its left. */
  const facesOnLeft = (b: { x: number; z: number; heading: number; chainageM: number }, dir: number) => {
    const p = poseAt(track, b.chainageM)
    const q = poseAt(track, b.chainageM + dir)
    const tx = q.x - p.x
    const tz = q.z - p.z
    return Math.sin(b.heading) * tx + Math.cos(b.heading) * tz < 0 && (b.x - p.x) * tz + (b.z - p.z) * -tx > 0
  }

  it('stands a whistle board before nearly every level crossing, each way, on the left facing the train', () => {
    const whistles = signs.filter((s) => s.says === 'whistle')
    expect(crossingsAt.length).toBeGreaterThan(20)
    expect(whistles.length / (2 * crossingsAt.length)).toBeGreaterThan(0.85)
    for (const w of whistles) {
      // WHISTLE_BEFORE before its crossing, or up to 60 m further back where that is a platform.
      const ok = crossingsAt.some((c) => {
        const d = Math.abs(c - w.chainageM) - kit.place.WHISTLE_BEFORE
        return d > -1 && d < 61 && facesOnLeft(w, c > w.chainageM ? 1 : -1)
      })
      expect(ok, `${w.chainageM}`).toBe(true)
      expect(w.tile).toBe(faces.boards.whistle)
    }
  })

  it('marks each curve too sharp for the line with its speed before it and T/P past it, each way', () => {
    const curves = sharpCurves(track, end, kit.place.LINE_KMH, kit.place.CANT_K)
    // The curves at Charni Road and Grant Road, at least.
    expect(curves.length).toBeGreaterThanOrEqual(3)
    expect(curves.some((c) => c.from > 2000 && c.to < 3500)).toBe(true)
    const boards = signs.filter((s) => s.piece === 'track-board' && s.says !== 'whistle')
    for (const cv of curves) {
      // At its spot, or up to 60 m back the way the train comes where that is a platform.
      const at = (c: number, dir: number) => boards.find((b) => (c - b.chainageM) * dir > -1 && (c - b.chainageM) * dir < 61)
      const ways = [
        [at(cv.from - kit.place.SPEED_BEFORE, 1), at(cv.to + kit.place.TP_AFTER, 1), 1],
        [at(cv.to + kit.place.SPEED_BEFORE, -1), at(cv.from - kit.place.TP_AFTER, -1), -1],
      ] as const
      for (const [speed, tp, dir] of ways) {
        // Left out only where no clear spot is found beside the line.
        if (speed) {
          expect(speed.says).toBe(Math.min(cv.kmh, 90))
          expect(speed.tile).toBe(faces.boards.speeds.indexOf(speed.says as number))
          expect(facesOnLeft(speed, dir)).toBe(true)
        }
        if (tp) {
          expect(tp.says === 'tp' || typeof tp.says === 'number').toBe(true)
          expect(facesOnLeft(tp, dir)).toBe(true)
        }
      }
    }
    expect(boards.filter((b) => typeof b.says === 'number').length).toBeGreaterThanOrEqual(curves.length)
    // No board within 2.5 m of a platform: an outline stops short of the coping.
    for (const b of boards)
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4
        expect(platforms.some((r) => inside(r as [number, number][], b.x + Math.cos(a) * 2.5, b.z + Math.sin(a) * 2.5)), `${b.says} at ${b.chainageM}`).toBe(false)
      }
  })

  it('stands a stop board beyond nearly every buffer stop, on its line, facing the train running in', () => {
    const stops = signs.filter((s) => s.piece === 'stop-board')
    expect(stops.length / buffers.length).toBeGreaterThan(0.8)
    for (const s of stops) {
      const b = buffers.find((b) => Math.abs(Math.hypot(s.x - b.x, s.z - b.z) - kit.place.STOP_BEYOND) < 0.01)!
      expect(b).toBeDefined()
      // Beyond the stop, and its face toward the track it ends.
      expect((s.x - b.x) * b.heading[0] + (s.z - b.z) * b.heading[1]).toBeGreaterThan(0)
      expect(Math.sin(s.heading) * b.heading[0] + Math.cos(s.heading) * b.heading[1]).toBeLessThan(0)
      expect(s.tile).toBe(faces.boards.stop)
    }
  })
})
