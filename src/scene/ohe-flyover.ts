/**
 * The overhead equipment with the Harbour flyover in it (#205). The Western
 * line and the Harbour's rails on the ground are wired as anywhere
 * (ohe-layout.ts), with no support under the deck where it crosses the line.
 * The Harbour's rails up the ramps and over the deck are wired on their own,
 * set from the raised rail: masts on the deck's edge beside its tracks, and
 * the wires at contact height above the rail all the way up and down. A deck
 * mast keeps clear of the deck's own rails, and of a rail far enough below
 * that it stands over it, not on it.
 */
import type { NetworkData } from '../data/network-types'
import type { TrackLayout } from '../data/track-layout'
import type { FlyoverLift } from './flyover-lift'
import { splitWhere } from './flyover-lift'
import type { Pt } from './lineside-place'
import { oheLayout, type Ohe, type OheInput } from './ohe-layout'
import type { TrainTrack } from './track-geometry'

/** A rail point lifted less than this is on the ground, wired with the rest. */
const RAISED_M = 0.05
/** A rail this far or more below the Harbour's raised rail lies under the deck, out of a deck mast's way. */
const UNDER_DECK_M = 3
/** Within this of a Harbour path, a rail may lie under the deck. */
const DECK_REACH_M = 8
/** How far either side of the crossing's full-height stretch no support of the line below stands. */
const DECK_CLEAR_M = 4
/** The deck's wires are cut across from this far short of the ramps' feet to as far past. */
const RANGE_PAD_M = 40

export function oheWithFlyover(network: NetworkData, layout: TrackLayout, track: TrainTrack, input: OheInput, fly: FlyoverLift): Ohe {
  const f = fly.flyover
  if (!f) return oheLayout(network, layout, track, input)
  const ground: Pt[][] = []
  const raised: Pt[][] = []
  for (const run of input.rails) {
    const lift = fly.run(run)
    if (!lift) {
      ground.push(run)
      continue
    }
    ground.push(...splitWhere(run, (i) => lift[i] <= RAISED_M))
    raised.push(...splitWhere(run, (i) => lift[i] > RAISED_M))
  }
  const keepOut = [...(input.keepOut ?? []), { fromM: f.fullFromM - DECK_CLEAR_M, toM: f.fullToM + DECK_CLEAR_M }].sort((a, b) => a.fromM - b.fromM)
  const western = oheLayout(network, layout, track, { ...input, rails: ground, keepOut })
  if (!raised.length) return western
  // What a deck mast keeps clear of: the deck's rails, and every other rail not well below it.
  // Nothing further than DECK_REACH_M outside the paths' box is within DECK_REACH_M of them: skip the search.
  const pts = fly.paths.flatMap((q) => q.points)
  const x0 = Math.min(...pts.map((q) => q.x)) - DECK_REACH_M
  const x1 = Math.max(...pts.map((q) => q.x)) + DECK_REACH_M
  const z0 = Math.min(...pts.map((q) => q.z)) - DECK_REACH_M
  const z1 = Math.max(...pts.map((q) => q.z)) + DECK_REACH_M
  const underDeck = (p: Pt) => {
    if (p[0] < x0 || p[0] > x1 || p[1] < z0 || p[1] > z1) return false
    const n = fly.at(p)
    return n.d < DECK_REACH_M && n.lift >= UNDER_DECK_M
  }
  const clear = [...raised, ...input.allRails.flatMap((r) => splitWhere(r, (i) => !underDeck(r[i])))]
  const deck = oheLayout(network, layout, track, {
    ...input,
    rails: raised,
    allRails: clear,
    crossings: [],
    keepOut: [],
    lift: (p) => fly.at(p).lift,
    range: { fromM: f.riseFromM - RANGE_PAD_M, toM: f.landM + RANGE_PAD_M },
  })
  return {
    masts: [...western.masts, ...deck.masts],
    cantilevers: [...western.cantilevers, ...deck.cantilevers],
    portals: [...western.portals, ...deck.portals],
    wires: [...western.wires, ...deck.wires],
    anchors: [...western.anchors, ...deck.anchors],
    cuts: western.cuts + deck.cuts,
    supported: western.supported + deck.supported,
  }
}
