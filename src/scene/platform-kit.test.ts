import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import network from '../data/western.json'
import { PIECES } from './PlatformKit'

// The platform kit as the sim gets it (`pnpm bake:platform`): every piece it
// places has its model, every face it paints its atlas, and every Station its
// tile in them.
const dir = path.resolve(__dirname, '../../public/models/platform')
const kit = JSON.parse(readFileSync(path.join(dir, 'kit.json'), 'utf8'))
const faces = JSON.parse(readFileSync(path.join(dir, 'faces.json'), 'utf8'))

describe('the platform kit', () => {
  it('ships a model for every piece the sim places', () => {
    for (const p of PIECES) expect(existsSync(path.join(dir, `${p}.glb`)), p).toBe(true)
  })

  it('ships every atlas the faces are painted from, with its tile grid', () => {
    for (const a of ['board', 'classic', 'canopy', 'secondary', 'roundel', 'numbers', 'clock', 'indicator1Idle', 'indicator2Idle', 'trainBoardIdle']) {
      expect(existsSync(path.join(dir, `${a}.png`)), a).toBe(true)
      expect(faces[a].cols * faces[a].rows, a).toBeGreaterThan(0)
    }
    expect(existsSync(path.join(dir, 'floor-edge.png'))).toBe(true)
  })

  it("has a name tile for every Station, and a tile for every number it labels", () => {
    expect([...faces.stations].sort()).toEqual(network.stations.map((s) => s.id).sort())
    for (const n of faces.singles) expect(faces.labels).toContain(n)
    expect(faces.board.cols * faces.board.rows).toBeGreaterThanOrEqual(faces.stations.length)
    expect(faces.numbers.cols * faces.numbers.rows).toBeGreaterThanOrEqual(faces.labels.length)
    expect(faces.indicator2Idle.cols * faces.indicator2Idle.rows).toBeGreaterThanOrEqual(faces.singles.length)
  })

  it('gives the layout what it places by, at real sizes', () => {
    expect(kit.bay).toBe(6)
    expect(kit.widthMin).toBeLessThan(kit.width)
    expect(kit.width).toBeLessThan(kit.widthMax)
    expect(kit.hangAt).toBeGreaterThan(0)
    expect(kit.hangAt).toBeLessThan(1)
    for (const k of ['CANOPY_SHARE', 'END_BOARD_IN', 'SIGN_EVERY', 'ROUNDEL_COLUMNS', 'BOARD_EVERY', 'BENCH_EVERY', 'SIDE_BENCH_IN'])
      expect(Number.isFinite(kit.platform[k]), k).toBe(true)
  })
})
