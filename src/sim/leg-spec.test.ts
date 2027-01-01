import { describe, expect, it } from 'vitest'
import { timetablesFor } from '../app-data'
import { dayFromData, dayToData } from './leg-spec'
import { trainStates } from './simulate'

// A weekday in 2026, as the worker builds it and the page gets it back: copied whole.
const day = timetablesFor(20_460)
const copied = dayFromData(structuredClone(dayToData(day)))

describe('a day copied out of the worker', { timeout: 120_000 }, () => {
  it('copies (no leg is a function)', () => {
    expect(() => structuredClone(dayToData(day))).not.toThrow()
  })

  it('runs every train exactly where the day built here runs it, all day', () => {
    for (let t = 3 * 3600; t < 27 * 3600; t += 97) expect(trainStates(copied, t)).toEqual(trainStates(day, t))
  })
})
