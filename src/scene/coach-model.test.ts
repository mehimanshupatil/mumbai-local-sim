/**
 * Invariants over our own coaches as the sim gets them (public/models/coach-<type>.glb),
 * baked by `pnpm bake:coach` (scripts/coach/sim_export.py, then meshopt-compressed).
 * Blender is not on CI, so this pins what was baked rather than re-baking it.
 */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { type Node, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { getBounds } from '@gltf-transform/functions'
import { MeshoptDecoder } from 'meshoptimizer'
import { describe, expect, it } from 'vitest'

await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const file = (type: string) => join(process.cwd(), 'public', 'models', `coach-${type}.glb`)

/** Every coach's parts; a type adds its own. */
const COMMON = ['ads', 'far', 'interior', 'roof', 'shell', 'underframe']
const PARTS: Record<string, string[]> = {
  A: COMMON,
  B: [...COMMON, 'pantograph'],
  C: [...COMMON, 'cab', 'cab_door', 'display_left', 'display_right'],
  'C-plain': COMMON,
}
/** Body length (m), and how far an end cab coach's nose reaches past it. */
const LENGTH: Record<string, number> = { A: 20.7, B: 20.7, C: 23.0 + 0.9, 'C-plain': 23.0 }

const tris = (node: Node) =>
  node.getMesh()!.listPrimitives().reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION')!.getCount()) / 3, 0)

const docs = Object.fromEntries(await Promise.all(Object.keys(PARTS).map(async (t) => [t, await io.read(file(t))] as const)))

describe.each(Object.keys(PARTS))('the sim coach %s', (type) => {
  const doc = docs[type]
  const nodes = new Map(doc.getRoot().listNodes().map((n) => [n.getName(), n]))
  const meshNodes = [...nodes.values()].filter((n) => n.getMesh())

  it('is one mesh per part, named, and nothing else', () => {
    expect(meshNodes.map((n) => n.getName()).sort()).toEqual([...PARTS[type]].sort())
  })

  it('carries no images: the sim draws the livery from the texture layers', () => {
    expect(doc.getRoot().listTextures()).toHaveLength(0)
  })

  it('stays light enough for the web', () => {
    expect(statSync(file(type)).size).toBeLessThan(2.5e6)
  })

  it('has a far version under 13k triangles, a seventh of the near one or less', () => {
    // The shell stays whole in it (6-7k): thinning it would tear the livery's mapping.
    const near = meshNodes.filter((n) => n.getName() !== 'far').reduce((t, n) => t + tris(n), 0)
    expect(tris(nodes.get('far')!)).toBeLessThan(13_000)
    expect(tris(nodes.get('far')!)).toBeLessThan(near / 7)
  })

  it('stands on the rail, Y-up, at real size along Z', () => {
    // The near wheels' flanges reach below the rail head; the far version has none.
    const under = getBounds(nodes.get('underframe')!)
    expect(under.min[1]).toBeGreaterThan(-0.12)
    expect(under.min[1]).toBeLessThan(0)
    const { min, max } = getBounds(nodes.get('far')!)
    expect(Math.abs(min[1])).toBeLessThan(0.02) // on the rail plane
    expect(max[1]).toBeGreaterThan(3.7) // roof gear about 4 m up,
    expect(max[1]).toBeLessThan(type === 'B' ? 5.6 : 4.6) // the exhaust box, or a raised pantograph up to the wire
    expect(max[2] - min[2]).toBeGreaterThan(LENGTH[type] - 0.1)
    expect(max[2] - min[2]).toBeLessThan(LENGTH[type] + 1.2) // couplers and gangways beyond the body
    expect(max[0] - min[0]).toBeLessThan(3.8) // within the loading gauge, mirrors and all
  })

  it.runIf(type === 'C')('has its cab, and the camera for the cab view, at +Z', () => {
    const cab = getBounds(nodes.get('cab')!)
    expect(cab.max[2]).toBeGreaterThan(11)
    expect(nodes.has('cab_camera')).toBe(true)
  })
})
