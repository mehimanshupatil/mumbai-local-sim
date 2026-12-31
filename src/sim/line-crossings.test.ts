import { describe, expect, it } from 'vitest'
import { lineCrossings } from './line-crossings'
import trackLayout from '../data/western-tracks.json'
import { signalling, timetablesFor } from '../app-data'
import { rakeLengthM } from '../scene/rake-coaches'
import type { RakeLength } from './types'
import { trainStates } from './simulate'

describe('Lines crossing on the level (#260)', () => {
  it('finds where two paths change sides, and not where they only meet', () => {
    const a = [0, 0, 0, 0, 0, 0]
    const b = [10, 5, 1, -1, -5, -10]
    const c = [10, 5, 1, 1, 5, 10]
    expect(lineCrossings([a, b], 25)).toEqual([{ a: 0, b: 1, atM: 62.5 }])
    expect(lineCrossings([a, c], 25)).toEqual([])
  })

  it('the Up slow and the Down fast swap sides out of Churchgate and back at Mumbai Central', () => {
    const x = lineCrossings(trackLayout.lines, trackLayout.stepM).filter((c) => c.a === 1 && c.b === 2)
    expect(x.some((c) => c.atM > 900 && c.atM < 1100)).toBe(true)
    expect(x.some((c) => c.atM > 4800 && c.atM < 5100)).toBe(true)
  })
  it('never has two trains over a crossing at once, all weekday: one waits at the signal before it', () => {
    const tts = timetablesFor(20815).filter((t) => t.def.serviceType !== 'express')
    const xs = signalling.crossings ?? []
    expect(xs.length).toBeGreaterThan(0)
    const out: string[] = []
    for (let t = 4 * 3600; t < 24 * 3600; t += 5)
      for (const x of xs) {
        const on = trainStates(tts, t).filter((s) => {
          if (s.parkedYardId || (s.lineId !== x.a && s.lineId !== x.b)) return false
          const tail = s.chainageM - (s.direction === 'down' ? 1 : -1) * rakeLengthM(s.cars as RakeLength)
          return (x.atM - s.chainageM) * (x.atM - tail) < 0
        })
        if (new Set(on.map((s) => s.lineId)).size > 1) out.push(`${Math.round(x.atM)} ${t} ${on.map((s) => s.id).join('/')}`)
      }
    expect(out.slice(0, 8)).toEqual([])
  }, 600_000)
})
