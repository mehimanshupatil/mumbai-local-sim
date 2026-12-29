import { describe, expect, it } from 'vitest'
import { MAX_SPAN_M, bridgeKind, planBridge, planViaduct } from './bridge-layout'

describe('railway bridges', () => {
  it('builds a short unnamed bridge of precast slabs, 9.15 m spans as Western Railway now does', () => {
    expect(bridgeKind(null, 69)).toBe('slab')
    const p = planBridge(0, 64.05, 'slab')
    expect(p.spans).toHaveLength(7)
    for (const s of p.spans) expect(s.toM - s.fromM).toBeCloseTo(9.15)
  })

  it('keeps Mahim on plate girders about 12 m apart', () => {
    expect(bridgeKind('Mithi River', 64)).toBe('girder')
    const p = planBridge(0, 61, 'girder')
    expect(p.spans).toHaveLength(5)
    ;[12.2, 24.4, 36.6, 48.8].forEach((m, i) => expect(p.piers[i]).toBeCloseTo(m))
  })

  it('builds Vaitarna and Tansa as river bridges on longer girders', () => {
    expect(bridgeKind('Vaitarna', 475)).toBe('river')
    expect(bridgeKind('Tansa', 393)).toBe('river')
    const p = planBridge(0, 475, 'river')
    expect(Math.max(...p.spans.map((s) => s.toM - s.fromM))).toBeLessThanOrEqual(MAX_SPAN_M.river + 1e-9)
  })

  it('carries a long unnamed crossing on a creek deck, a pier at every joint', () => {
    expect(bridgeKind(null, 1399)).toBe('creek')
    const p = planBridge(5000, 5600, 'creek')
    expect(Math.max(...p.spans.map((s) => s.toM - s.fromM))).toBeLessThanOrEqual(MAX_SPAN_M.creek + 1e-9)
    expect(p.piers).toHaveLength(p.spans.length - 1)
    expect(p.spans[0].fromM).toBe(5000)
    expect(p.spans[p.spans.length - 1].toM).toBe(5600)
  })

  it('leaves no gap between spans', () => {
    const p = planBridge(10, 97, 'girder')
    for (let i = 1; i < p.spans.length; i++) expect(p.spans[i].fromM).toBeCloseTo(p.spans[i - 1].toM)
  })
})

describe('a viaduct over another line', () => {
  const blocked = (m: number) => m > 100 && m < 160
  const plan = planViaduct(0, 300, 'flyover', blocked)

  it('stands no pier among the other line’s tracks, one span clearing them', () => {
    expect(plan.piers.some(blocked)).toBe(false)
    const over = plan.spans.find((s) => s.fromM <= 100 && s.toM >= 160)
    expect(over).toBeDefined()
  })

  it('keeps its other spans no longer than its kind allows', () => {
    for (const s of plan.spans) if (!(s.fromM <= 100 && s.toM >= 160)) expect(s.toM - s.fromM).toBeLessThanOrEqual(MAX_SPAN_M.flyover + 1e-9)
    expect(plan.spans[0].fromM).toBe(0)
    expect(plan.spans[plan.spans.length - 1].toM).toBe(300)
  })
})
