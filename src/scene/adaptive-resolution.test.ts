import { describe, expect, it } from 'vitest'
import { dprFor } from './AdaptiveResolution'

describe('the pixel ratio follows the frame rate monitor', () => {
  it('draws at the screen’s own ratio when keeping up, and 1x at the floor', () => {
    expect(dprFor(1, 2)).toBe(2)
    expect(dprFor(0, 2)).toBe(1)
  })

  it('steps a quarter at a time between them', () => {
    expect([1, 0.75, 0.5, 0.25, 0].map((f) => dprFor(f, 2))).toEqual([2, 1.75, 1.5, 1.25, 1])
  })

  it('never goes under 1x, and leaves a 1x screen alone', () => {
    expect(dprFor(0, 1)).toBe(1)
    expect(dprFor(1, 1)).toBe(1)
    expect(dprFor(0.5, 1.5)).toBe(1.25)
  })
})
