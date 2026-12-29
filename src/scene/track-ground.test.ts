import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { network, trackLayout } from '../app-data'
import { heightfieldFrom, type TerrainMeta } from './heightfield'
import { createProjection } from './projection'
import { trackLateralAtChainage } from './rake-geometry'
import { buildTrainTrack, poseAt } from './track-geometry'

describe('the track and the ground', () => {
  it('keeps the drawn ground under every Line’s formation, and its ballast bed, the whole Route (Mahim, 29 Dec 2026)', () => {
    const meta = JSON.parse(readFileSync('public/terrain/meta.json', 'utf8')) as TerrainMeta
    const buf = readFileSync('public/terrain/heights.bin')
    const bin = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    const projection = createProjection(network)
    const hf = heightfieldFrom(meta, bin, projection, network.corridor)
    const centre = buildTrainTrack(network, projection, 0)
    const over: string[] = []
    for (let m = 0; m <= network.lengthM; m += 10) {
      const p = poseAt(centre, m)
      const at = (o: number): [number, number] => [p.x - Math.cos(p.angleRad) * o, p.z + Math.sin(p.angleRad) * o]
      for (let line = 0; line < 6; line++) {
        const o = trackLateralAtChainage(trackLayout, line, m)
        const rail = hf.railY(...at(o))
        // The ground under the Line and 3 m either side, where its ballast bed slopes down.
        const ground = Math.max(...[-3, 0, 3].map((d) => hf.groundY(...at(o + d))))
        if (ground > rail - 0.3) over.push(`L${line} ${m} m: ${(ground - rail).toFixed(1)} m`)
      }
    }
    expect(over.slice(0, 10)).toEqual([])
  })
})
