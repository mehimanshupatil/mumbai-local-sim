import { describe, expect, it } from 'vitest'
import { isDarkTheme } from './theme'

describe('theme', () => {
  it('follows the system until the reader chooses', () => {
    expect(isDarkTheme('system', true)).toBe(true)
    expect(isDarkTheme('system', false)).toBe(false)
  })

  it("keeps the reader's choice whatever the system says", () => {
    expect(isDarkTheme('dark', false)).toBe(true)
    expect(isDarkTheme('light', true)).toBe(false)
  })
})
