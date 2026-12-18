/**
 * Invariants over the committed Rake model (public/models/rake.glb), baked by
 * `pnpm bake:rake` from the authored originals (ADR 0004). The originals stay
 * on the maintainer's machine (data/rake-source/, never committed: their
 * author sells them), so the fresh-bake comparison runs only where they are.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { describe, expect, it } from 'vitest'
import { bake } from '../../scripts/bake-rake'
import { COACH_PITCH_M } from './config'

const committed = readFileSync(join(process.cwd(), 'public', 'models', 'rake.glb'))
const doc = await new NodeIO().readBinary(new Uint8Array(committed))
const meshes = new Map(doc.getRoot().listMeshes().map((m) => [m.getName(), m]))
const bounds = (name: string) => {
  const position = meshes.get(name)!.listPrimitives()[0].getAttribute('POSITION')!
  return { min: position.getMin([]), max: position.getMax([]) }
}

describe('baked Rake model', () => {
  it.skipIf(!existsSync(join(process.cwd(), 'data', 'rake-source', 'local.json')))('matches a fresh bake of the originals', async () => {
    expect(Buffer.from(await bake()).equals(committed)).toBe(true)
  })

  it('is a derived, lower-detail version, not the supplied model', () => {
    // Supplied: 7 832 triangles a cab, 6 968 a coach, in 196 and 109 colours.
    const supplied: Record<string, number> = { cab_front: 7832, coach: 6968, cab_rear: 7832 }
    for (const [name, tris] of Object.entries(supplied)) {
      const prim = meshes.get(name)!.listPrimitives()[0]
      expect(prim.getIndices()!.getCount() / 3, name).toBeLessThanOrEqual(tris * 0.55)
      const colours = new Set<string>()
      const c = prim.getAttribute('COLOR_0')!
      const v: number[] = []
      for (let i = 0; i < c.getCount(); i++) colours.add(c.getElement(i, v).join(','))
      expect(colours.size, name).toBeLessThanOrEqual(16)
    }
  })

  it('carries every part Fleet instances, by name', () => {
    expect([...meshes.keys()].sort()).toEqual(
      ['cab_front', 'cab_rear', 'coach', 'coach_shadow', 'destination_board', 'light_glow', 'pantograph', 'tail_lamps'].sort(),
    )
  })

  it('stands each vehicle on the rail plane, Y-up, nose along +Z, at real size', () => {
    for (const name of ['cab_front', 'coach', 'cab_rear']) {
      const { min, max } = bounds(name)
      expect(min[1]).toBeCloseTo(0, 1) // rail level
      expect(max[1] - min[1]).toBeGreaterThan(3.8) // ~4.2 m to the roof
      expect(max[1] - min[1]).toBeLessThan(4.6)
      expect(max[0] - min[0]).toBeCloseTo(3.66, 0) // body width
      expect(max[2] - min[2]).toBeGreaterThan(23) // ~23.6 m long
    }
    // The cab's nose runs out past the coupler face at the front, +Z.
    expect(bounds('cab_front').max[2]).toBeGreaterThan(bounds('coach').max[2] + 0.3)
  })

  it('gives the lit parts normals, and the coaches their pitch', () => {
    for (const name of ['cab_front', 'coach', 'cab_rear', 'pantograph']) {
      expect(meshes.get(name)!.listPrimitives()[0].getAttribute('NORMAL')).not.toBeNull()
    }
    const pitch = (doc.getRoot().getDefaultScene()!.getExtras() as { coachPitchM: number }).coachPitchM
    expect(pitch).toBeGreaterThan(23.4)
    expect(pitch).toBeLessThan(23.7)
    // Fleet spaces the vehicles by the config, so the two must agree.
    expect(COACH_PITCH_M).toBeCloseTo(pitch, 2)
  })

  it('tags the side-window glass, and only that, on every vehicle', () => {
    for (const name of ['cab_front', 'coach', 'cab_rear']) {
      const prim = meshes.get(name)!.listPrimitives()[0]
      const tag = prim.getAttribute('_WINDOW')!
      const position = prim.getAttribute('POSITION')!
      let tagged = 0
      const at: number[] = []
      for (let i = 0; i < tag.getCount(); i++) {
        if (!tag.getScalar(i)) continue
        tagged++
        position.getElement(i, at)
        expect(Math.abs(at[0])).toBeGreaterThan(1.5) // on the sides
        expect(at[1]).toBeGreaterThan(2) // between sill and head
        expect(at[1]).toBeLessThan(3.3)
      }
      // The simplified glass is a few triangles a pane: 312 vertices a coach, from over 1 000 supplied.
      expect(tagged).toBeGreaterThan(200)
    }
  })

  it('puts the tail lamps low and the board high on the cab face', () => {
    const face = bounds('cab_front').max[2]
    const tail = bounds('tail_lamps')
    const board = bounds('destination_board')
    expect(tail.max[1]).toBeLessThan(2.5)
    expect(board.min[1]).toBeGreaterThan(3)
    for (const part of [tail, board]) expect(part.max[2]).toBeGreaterThan(face - 1.2) // on the face, not inside the cab
  })

  it('raises the pantograph to the roof and lays the shadow on the rail plane', () => {
    expect(bounds('pantograph').min[1]).toBeGreaterThan(3.8)
    const shadow = bounds('coach_shadow')
    expect(shadow.min[1]).toBeGreaterThan(0)
    expect(shadow.max[1]).toBeLessThan(0.5)
  })
})
