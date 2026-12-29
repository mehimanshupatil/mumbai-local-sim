import { describe, expect, it } from 'vitest'
import realTimetableJson from '../data/western-real-timetable.json'
import westernTracksJson from '../data/western-tracks.json'
import westernJson from '../data/western.json'
import { trackForLine } from './lines'
import { LINE_HARBOUR_DOWN, LINE_HARBOUR_UP, WESTERN_LINES, isHarbourLine } from './types'

// The Harbour line's trains (98xxx in WR's PTT) share the corridor from Mahim
// to Goregaon on rails of their own (#205).
const services = (realTimetableJson as { services: { id: string; lineId: number; direction: string }[] }).services
const lines = (westernTracksJson as { stepM: number; lines: number[][] }).lines
const stepM = (westernTracksJson as { stepM: number }).stepM
const at = (id: string) => (westernJson as { stations: { id: string; chainageM: number }[] }).stations.find((s) => s.id === id)!.chainageM

describe('the Harbour line', () => {
  it('runs every 98xxx train on its own pair of Lines, and nothing else there', () => {
    const harbour = services.filter((s) => s.id.startsWith('98'))
    expect(harbour.length).toBeGreaterThan(100)
    expect(harbour.every((s) => s.lineId === (s.direction === 'down' ? LINE_HARBOUR_DOWN : LINE_HARBOUR_UP))).toBe(true)
    expect(services.filter((s) => !s.id.startsWith('98') && isHarbourLine(s.lineId))).toEqual([])
  })

  it('never puts a Harbour Line on one of the Western Tracks, however few a Section has', () => {
    for (const tracks of [2, 4, 5, 6])
      for (const line of [LINE_HARBOUR_DOWN, LINE_HARBOUR_UP]) expect(trackForLine(line, tracks)).toBeGreaterThanOrEqual(WESTERN_LINES)
  })

  // Its rails cross the corridor on the flyover and curve in toward Mahim, so
  // a path may step sideways several metres a cut, but always along a curve:
  // never a jump from one rail to another. The sharpest, swinging onto the
  // flyover, bends about 4 m a cut (a radius near 150 m); a jump to the next
  // rail and back would bend twice that.
  it('follows its rails smoothly, never jumping from one to another', () => {
    for (const h of [LINE_HARBOUR_DOWN, LINE_HARBOUR_UP])
      for (let m = at('mahimjunction'); m <= at('goregaon'); m += stepM) {
        const k = Math.round(m / stepM)
        const kink = lines[h][k + 1] - 2 * lines[h][k] + lines[h][k - 1]
        expect(Math.abs(kink), `Harbour ${h} at ${m} m`).toBeLessThan(5)
      }
  })

  it('has paths of its own, clear of every Western Line, crossing them only on the flyover north of Bandra', () => {
    expect(lines.length).toBe(WESTERN_LINES + 2)
    const kharRoad = at('kharroad')
    const bandra = at('bandra')
    const crossings: number[] = []
    for (let m = at('mahimjunction'); m <= at('goregaon'); m += stepM) {
      const k = Math.round(m / stepM)
      for (const h of [LINE_HARBOUR_DOWN, LINE_HARBOUR_UP])
        for (let w = 0; w < WESTERN_LINES; w++) {
          const gap = lines[h][k] - lines[w][k]
          const next = lines[h][k + 1] - lines[w][k + 1]
          if (Math.sign(gap) !== Math.sign(next)) crossings.push(m)
          else if (m > bandra && m < kharRoad) continue
          else expect(Math.abs(gap), `Harbour ${h} and Western ${w} at ${m} m`).toBeGreaterThan(2.5)
        }
    }
    expect(crossings.length).toBeGreaterThan(0)
    expect(crossings.every((m) => m > bandra && m < kharRoad)).toBe(true)
  })
})
