import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { trackForLineAt } from './lines'
import { railLeader, railShares } from './rail-shares'

describe('rail shares', () => {
  it('finds where two Lines run the same way on one rail, not where they only meet', () => {
    const lines = [
      [0, 0, 0, 0, 0, 0, 0, 0],
      [9, 9, 9, 9, 9, 9, 9, 9],
      [0, 0.5, 1, 9, 9, 9, 9, 9], // the down fast leaves the slow's rail after 50 m
      [20, 20, 9.5, 9.2, 9, 9, 9, 20], // the up fast on the slow's rail from 50 m to 150 m
    ]
    expect(railShares(lines, 25)).toEqual([{ a: 1, b: 3, fromM: 50, toM: 150 }])
  })

  it('follows shares through each other to the lowest Line on the rail', () => {
    const shares = [
      { a: 1, b: 3, fromM: 0, toM: 100 },
      { a: 3, b: 5, fromM: 50, toM: 200 },
    ]
    expect(railLeader(shares, 5, 75)).toBe(1)
    expect(railLeader(shares, 5, 150)).toBe(3)
    expect(railLeader(shares, 3, 300)).toBe(3)
  })

  it('draws the slow and fast Lines on rails of their own wherever the Sections give them Tracks of their own', () => {
    // Bar the Through Lines, which run on the fast Lines' rails where OSM maps
    // no sixth: a share between Tracks of their own is two trains drawn through
    // each other (90566 and an Up fast between Mumbai Central and Mahim).
    // And bar Virar's platforms: only the two main lines run on through the
    // Station (the slow pair runs into roads ending at buffer stops), so each
    // slow Line joins its fast one over our crossovers south of them
    // (added-rails.ts) and shares its rail to where the Section narrows.
    const virar = network.stations.find((s) => s.id === 'virar')!.chainageM
    const throughVirar = (m: number) => m > virar - 800 && m <= virar
    const apart = (network.railShares ?? [])
      .filter((sh) => sh.b < 4)
      .flatMap((sh) => {
        const bad: number[] = []
        for (let m = sh.fromM; m <= sh.toM; m += 25)
          if (!throughVirar(m) && trackForLineAt(network.sections, sh.a, m) !== trackForLineAt(network.sections, sh.b, m)) bad.push(m)
        // A turnout's length either side of where the Tracks merge is the merge itself (Virar's north end).
        return bad.length > 3 ? [`L${sh.a}/L${sh.b} ${bad[0]}–${bad.at(-1)}`] : []
      })
    expect(apart).toEqual([])
  })
})
