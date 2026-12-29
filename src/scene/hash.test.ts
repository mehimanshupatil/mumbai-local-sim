import { describe, expect, it } from 'vitest'
import { hash as animalHash } from './animal-layout'
import { hash as birdHash } from './bird-layout'
import { cellMix, fnv1a, mix1 } from './hash'

// Taken from the copies each layout carried before they were shared: every
// tree, animal, bird, stall and bus stands where these numbers put it, so a
// change here moves them all.
const PTS: [number, number, number][] = [[0, 0, 0], [1, 2, 3], [-12.5, 4387.25, 7], [123456.789, -98765.4321, 13], [0.3, 0.7, 2]]

describe('the seeded hashes', () => {
  it('give the animals and birds the numbers they always had', () => {
    expect(PTS.map((p) => animalHash(...p))).toEqual([0, 0.6424731544684619, 0.023618608247488737, 0.1189747687894851, 0.4889212150592357])
    expect(PTS.map((p) => birdHash(...p))).toEqual([0, 0.08546171966008842, 0.3780990403611213, 0.3780485144816339, 0.5095565351657569])
  })

  it('give the trees and mangroves theirs', () => {
    const tree = (a: number, b: number, c: number) => cellMix(Math.floor(a * 7.13), Math.floor(b * 3.71), Math.floor(c * 11.3))
    const mangrove = (a: number, b: number, c: number) => cellMix(Math.floor(a), Math.floor(b), c)
    expect(PTS.map((p) => tree(...p))).toEqual([0.89086539670825, 0.5992088965140283, 0.7277280220296234, 0.18211650988087058, 0.23388918465934694])
    expect(PTS.map((p) => mangrove(...p))).toEqual([0.89086539670825, 0.7334414364304394, 0.7016100157052279, 0.11105054873041809, 0.5069018383510411])
  })

  it('give the traffic and the Stations theirs', () => {
    expect([0, 1, 42, -7, 123456789].map(mix1)).toEqual([0.11478774505667388, 0.24678996880538762, 0.6052086122799665, 0.8045964385382831, 0.23941869544796646])
    expect(['', 'virar', 'way/123456', 'Churchgate'].map(fnv1a)).toEqual([2166136261, 3500193829, 656482734, 2829489661])
  })
})
