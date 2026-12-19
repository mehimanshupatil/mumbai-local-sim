/**
 * The baked rails (`pnpm bake:rails`) as files: one per BLOCK_M square of the
 * scene, loaded as the camera comes near, and an index. Polylines are stored
 * as whole centimetres, each point a delta from the one before, which keeps a
 * block small and compresses well.
 */
import type { P, TurnoutZone } from './rail-build'

export const BLOCK_M = 2000
/** Polylines are cut into pieces no longer than this, each filed under the block it starts in. */
export const CHUNK_M = 200

export interface Block {
  /** Rail pieces: running rails, wings and check rails. */
  rails: P[][]
  /** Track centrelines, for sleepers and ballast: the route, and how far along it the chunk starts. */
  routes: { id: number; s0: number; points: P[] }[]
}

export interface RailsIndex {
  blockM: number
  /** Keys "bx,bz" of the blocks there are files for. */
  blocks: string[]
  turnouts: { x: number; z: number; heading: P; side: 1 | -1; n: 8.5 | 12 }[]
  buffers: { x: number; z: number; heading: P }[]
  /** Every crossing of two rails: a frog, a diamond's end (acute) or its middle (obtuse). */
  crossings: { x: number; z: number; acute: boolean }[]
  /** Per route id: where its sleepers carry a turnout's other road, and where it lays none. */
  routes: { zones: TurnoutZone[]; skip: [number, number][] }[]
}

function pack(points: P[]): number[] {
  const out: number[] = []
  let px = 0
  let pz = 0
  for (const [x, z] of points) {
    const cx = Math.round(x * 100)
    const cz = Math.round(z * 100)
    out.push(cx - px, cz - pz)
    px = cx
    pz = cz
  }
  return out
}

function unpack(deltas: number[]): P[] {
  const out: P[] = []
  let x = 0
  let z = 0
  for (let i = 0; i < deltas.length; i += 2) {
    x += deltas[i]
    z += deltas[i + 1]
    out.push([x / 100, z / 100])
  }
  return out
}

export function encodeBlock(b: Block): string {
  return JSON.stringify({
    rails: b.rails.map(pack),
    routes: b.routes.map((r) => [r.id, Math.round(r.s0 * 100) / 100, pack(r.points)]),
  })
}

export function decodeBlock(text: string): Block {
  const raw = JSON.parse(text) as { rails: number[][]; routes: [number, number, number[]][] }
  return {
    rails: raw.rails.map(unpack),
    routes: raw.routes.map(([id, s0, pts]) => ({ id, s0, points: unpack(pts) })),
  }
}
