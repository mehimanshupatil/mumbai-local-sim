import { BufferAttribute, BufferGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { vertexNormals } from './vertex-normals'

/** A seeded bumpy grid, indexed or as a soup, some triangles degenerate. */
function mesh(indexed: boolean, seed: number): BufferGeometry {
  let s = seed
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const W = 40
  const pos: number[] = []
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) pos.push(i * 6 + rnd() * 3, rnd() * 20 - 10, j * 6 + (i === 7 ? 0 : rnd()))
  const tri: number[] = []
  for (let j = 0; j + 1 < W; j++)
    for (let i = 0; i + 1 < W; i++) {
      const v = j * W + i
      tri.push(v, v + W, v + 1, v + 1, v + W, v + W + 1)
    }
  tri.push(3, 3, 3) // a degenerate triangle: a zero normal left as it is
  const g = new BufferGeometry()
  if (indexed) {
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    g.setIndex(tri)
  } else g.setAttribute('position', new BufferAttribute(new Float32Array(tri.flatMap((v) => pos.slice(v * 3, v * 3 + 3))), 3))
  return g
}

describe("a mesh's vertex normals", () => {
  for (const indexed of [true, false])
    it(`are three's to the bit, ${indexed ? 'indexed' : 'a triangle soup'}, made afresh or over old ones`, () => {
      for (const seed of [1, 7, 42]) {
        const ours = mesh(indexed, seed)
        const theirs = mesh(indexed, seed)
        vertexNormals(ours)
        theirs.computeVertexNormals()
        expect(Array.from(ours.getAttribute('normal').array)).toEqual(Array.from(theirs.getAttribute('normal').array))
        // Again over the normals now there, as a rebuilt mesh would.
        ours.getAttribute('position').setY(5, 3)
        theirs.getAttribute('position').setY(5, 3)
        vertexNormals(ours)
        theirs.computeVertexNormals()
        expect(Array.from(ours.getAttribute('normal').array)).toEqual(Array.from(theirs.getAttribute('normal').array))
      }
    })
})
