import { describe, expect, it } from 'vitest'
import { network, signalling, timetablesFor, trackLayout as layout } from '../app-data'
import { lineAt } from '../sim/line-switch'
import { platformNoseOffsetM } from '../sim/nose-offset'
import { trainStates } from '../sim/simulate'
import type { TrainState } from '../sim/types'
import { rakeLengthM } from './rake-coaches'
import { pathLateral, roadNoseM, roadPiece, switchPieces, turnbackPiece, type PathPiece } from './rake-geometry'
import { PASS_CLEAR_M } from './road-clearance'

// #205: at Virar a Rake turning round on its terminal road 1-, too short for
// it, stood with its tail across the Down slow's platform while a train to
// Dahanu called there, the two drawn through each other; and the Down slow and
// Down fast stand on one rail there, so a Rake turning on one met trains on
// the other. Where Fleet draws each train (its cab at the stop mark, or at its
// road's nose; along its road and crossovers), every 10 s of a day.
const nose = new Map(signalling.noses.map((n) => [`${n.stationId}:${n.lineId}:${n.direction}`, n.nose]))
const stationAt = new Map(network.stations.map((s) => [s.id, s.chainageM]))
const nearest = (c: number) => network.stations.reduce((b, s) => (Math.abs(s.chainageM - c) < Math.abs(b.chainageM - c) ? s : b)).id
const hm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`

/** Points along each Rake, every 20 m from its cab, with where across the corridor it is drawn there. */
function drawn(s: TrainState, ends: { first: string; last: string } | undefined) {
  const out = ends && s.fromRoad ? roadPiece(layout, ends.first, s.fromRoad, 'out', s.bookedLineId, s.cars) : null
  const turn = !out && s.turnedFrom ? turnbackPiece(layout, s.turnedFrom.stationId, s.turnedFrom.lineId, s.bookedLineId, s.cars) : null
  const into = ends && s.toRoad ? roadPiece(layout, ends.last, s.toRoad, 'in', s.bookedLineId, s.cars) : null
  const own = [out, turn, into].filter((p): p is PathPiece => p !== null)
  own.push(...switchPieces(layout, s.id, s.bookedLineId, s.switches))
  const sign = s.direction === 'down' ? 1 : -1
  const len = rakeLengthM(s.cars)
  const toNose = into && ends && s.toRoad ? roadNoseM(layout, ends.last, s.toRoad) : null
  const fromNose = out && ends && s.fromRoad ? roadNoseM(layout, ends.first, s.fromRoad) : null
  const ahead = (id: string) => {
    const c = stationAt.get(id)
    if (c === undefined) return undefined
    if (ends && id === ends.last && toNose !== null) return sign * (toNose - c)
    if (ends && id === ends.first && fromNose !== null) return sign * (fromNose + sign * len - c)
    const n = nose.get(`${id}:${lineAt(s.bookedLineId, s.switches ?? undefined, c)}:${s.direction}`)
    return n === undefined ? undefined : sign * n
  }
  const last = nearest(s.chainageM - sign * s.legDistanceM)
  const head = s.chainageM + sign * platformNoseOffsetM(s.chainageM, stationAt.get(s.nextStopId) ?? s.chainageM, s.legDistanceM, ahead(s.nextStopId), ahead(last))
  const pts: { c: number; lat: number }[] = []
  for (let d = 0; d < len + 20; d += 20) {
    const c = head - sign * Math.min(d, len)
    pts.push({ c, lat: pathLateral(layout, s.lineId, own.length ? own : null, c) })
  }
  return pts
}

function turningOverStanding(epochDay: number, stations: string[]): string[] {
  const tts = timetablesFor(epochDay).filter((t) => t.def.serviceType !== 'express')
  const ends = new Map(tts.map((tt) => [tt.def.id, { first: tt.stops[0].id, last: tt.stops[tt.stops.length - 1].id }]))
  const near = stations.map((id) => stationAt.get(id)!)
  const found = new Map<string, string>()
  for (let t = 4 * 3600; t < 24 * 3600; t += 10) {
    // Standing at the Station: at a platform, on a road, or held at a signal
    // short of it (#246: Borivali's Down slow home stood past where its bays
    // branch off, a held train's body over a bay's lead).
    const standing = trainStates(tts, t).filter(
      (s) => !s.parkedYardId && (s.dwelling || s.turning || s.speedMps < 0.01) && near.some((c) => Math.abs(s.chainageM - c) < 1500),
    )
    const turning = standing.filter((s) => s.turning)
    if (!turning.length) continue
    const at = new Map(standing.map((s) => [s.id, drawn(s, ends.get(s.id))]))
    for (const a of turning)
      for (const b of standing) {
        if (a.rakeId === b.rakeId) continue
        const hit = at.get(a.id)!.some((p) => at.get(b.id)!.some((q) => Math.abs(p.c - q.c) < 10 && Math.abs(p.lat - q.lat) < PASS_CLEAR_M))
        const pair = [a.id, b.id].sort().join('/')
        if (hit && !found.has(pair)) found.set(pair, `${pair} at ${nearest(a.chainageM)}, first ${hm(t)}`)
      }
  }
  return [...found.values()]
}

describe('a Rake turning round at Virar or Borivali', () => {
  it('never stands across a train standing there, all weekday', () => {
    expect(turningOverStanding(20817, ['virar', 'borivali'])).toEqual([])
  }, 300_000)
  it('never stands across a train standing there, all Sunday', () => {
    expect(turningOverStanding(20821, ['virar', 'borivali'])).toEqual([])
  }, 300_000)
})
