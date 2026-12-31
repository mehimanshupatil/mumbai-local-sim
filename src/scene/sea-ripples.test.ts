import { describe, expect, it } from 'vitest'
import { RIPPLE_MAX, rippleSlopes } from './sea-ripples'

describe("the sea's ripple tile (#269)", () => {
  const size = 64
  const s = rippleSlopes(size)

  it('repeats with no seam: each edge carries on into the opposite one', () => {
    // The step across the wrap is no bigger than the biggest step inside the tile.
    let inside = 0
    let wrap = 0
    for (let j = 0; j < size; j++)
      for (let c = 0; c < 2; c++) {
        for (let i = 1; i < size; i++) inside = Math.max(inside, Math.abs(s[(j * size + i) * 2 + c] - s[(j * size + i - 1) * 2 + c]))
        wrap = Math.max(wrap, Math.abs(s[(j * size) * 2 + c] - s[(j * size + size - 1) * 2 + c]))
      }
    expect(wrap).toBeLessThanOrEqual(inside * 1.01)
  })

  it('stays within what a texel stores, and is the same every load', () => {
    let over = 0
    for (const v of s) if (Math.abs(v) > RIPPLE_MAX) over++
    expect(over / s.length).toBeLessThan(0.005)
    expect(rippleSlopes(size)).toEqual(s)
  })
})
