import { at, cross, inside, right, spine, yawOf, type Placement, type Pt } from './platform-layout'

/**
 * Train sheds (#267), Station by Station, as OSM says nothing of them.
 * Bandra's are iron arches over the tracks between two platforms, from columns
 * along each platform's edge, over the platforms' own roofs, as the cab ride
 * and reference photos show (`trainSheds`). Churchgate's is one high steel
 * truss shed over platforms and tracks alike, in place of the platforms' roofs:
 * a gable over each platform from its middle row of columns, reaching to the
 * middle of the tracks either side (`shedReach`, laid by `dressPlatform`).
 */
export type ShedStyle = 'arch' | 'ridge'
/** How far a bay's middle keeps from a bridge deck's middle line, beyond half a bay: half the widest deck and a little. */
const DECK_CLEAR_M = 3
export const SHED_STYLE: Record<string, ShedStyle> = { bandra: 'arch', churchgate: 'ridge' }

/** The kit's measurements for a shed (kit.json `shed`). */
export interface ShedKitInfo {
  bay: number
  /** The bay's nominal span, stretched to each pair of platforms. */
  span: number
  /** How far apart two platforms' facing edges may be for a shed to span them. */
  gap: [number, number]
  /** How far in from each platform's edge its columns stand. */
  inset: number
}

/**
 * The shed's pieces between a Station's platforms: across each pair whose
 * facing edges are `gap` apart, over the roofed middle `share` of the first
 * one's length, a bay at a time (stretched to the pair), a column at each of
 * its feet, and an end with its hood at each end of a run. A foot-over-bridge's
 * deck (each of `decks`, end to end) passes between two runs: the arch rises
 * higher than the deck, so no bay stands within DECK_CLEAR_M of it.
 */
export function trainSheds(rings: Pt[][], style: ShedStyle, kit: ShedKitInfo, share: number, decks: [Pt, Pt][] = []): Placement[] {
  const out: Placement[] = []
  // OSM maps some platforms twice (Bandra's 4 and 5, as `4,5` and `4;5`): one roof over them.
  const middle = (r: Pt[]) => {
    const sp = spine(r)
    return sp.length ? at(sp, sp[sp.length - 1].s / 2).c : r[0]
  }
  rings = rings.filter((r, i) => !rings.slice(0, i).some((o) => inside(o, middle(r))))
  const pieces = { bay: `shed-${style}-bay`, end: `shed-${style}-end`, column: `shed-${style}-column` }
  rings.forEach((ring, i) => {
    const sp = spine(ring)
    if (sp.length < 3) return
    const length = sp[sp.length - 1].s
    const roofLen = Math.floor((length * share) / kit.bay) * kit.bay
    const r0 = (length - roofLen) / 2
    for (const side of [-1, 1]) {
      /** The bays of the run being laid: where each starts, its heading along, its yaw and stretch. */
      let run: { o: Pt; d: Pt; yaw: number; sx: number }[] = []
      let partner = -1
      const close = () => {
        if (run.length) {
          const a = run[0]
          const b = run[run.length - 1]
          out.push({ piece: pieces.end, x: a.o[0], z: a.o[1], yaw: a.yaw, scaleX: a.sx })
          // The far end: the last bay's end, the piece turned round so its hood reaches on out.
          out.push({ piece: pieces.end, x: b.o[0] + b.d[0] * kit.bay, z: b.o[1] + b.d[1] * kit.bay, yaw: b.yaw + Math.PI, scaleX: b.sx })
        }
        run = []
        partner = -1
      }
      for (let s = r0; s + kit.bay <= r0 + roofLen + 1e-6; s += kit.bay) {
        const q = at(sp, s + kit.bay / 2)
        const n = right(q.d).map((v) => v * side) as Pt
        const edge: Pt = [q.c[0] + n[0] * (q.w / 2), q.c[1] + n[1] * (q.w / 2)]
        // The nearest platform across: the first edge the line out from this one meets.
        let best = -1
        let gap = Infinity
        rings.forEach((other, j) => {
          if (j === i) return
          const t = cross(other, edge, n)
          if (t && t[0] > 0 && t[0] < gap) {
            gap = t[0]
            best = j
          }
        })
        // Each pair once, from the one listed first.
        const across = gap >= kit.gap[0] && gap <= kit.gap[1]
        const mid0: Pt = [edge[0] + n[0] * (gap / 2), edge[1] + n[1] * (gap / 2)]
        const ok = best > i && across && !decks.some(([a, b]) => toSegment(mid0, a, b) < kit.bay / 2 + DECK_CLEAR_M)
        if (!ok || best !== partner) close()
        if (!ok) continue
        partner = best
        const a: Pt = [edge[0] - n[0] * kit.inset, edge[1] - n[1] * kit.inset]
        const b: Pt = [edge[0] + n[0] * (gap + kit.inset), edge[1] + n[1] * (gap + kit.inset)]
        const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        const o: Pt = [mid[0] - q.d[0] * (kit.bay / 2), mid[1] - q.d[1] * (kit.bay / 2)]
        const yaw = yawOf(q.d)
        const sx = Math.hypot(b[0] - a[0], b[1] - a[1]) / kit.span
        out.push({ piece: pieces.bay, x: o[0], z: o[1], yaw, scaleX: sx })
        for (const f of [a, b]) out.push({ piece: pieces.column, x: f[0] - q.d[0] * (kit.bay / 2), z: f[1] - q.d[1] * (kit.bay / 2), yaw, scaleX: 1 })
        run.push({ o, d: q.d, yaw, sx })
      }
      close()
    }
  })
  return out
}

/**
 * Under a ridge shed, how far the roof over the `i`th of a Station's platforms
 * reaches out from its middle to each side at s along it, left (-1) and right
 * (+1): to the middle of the gap to the platform across, `gap` apart at most,
 * or to its own edge where none is; null within reach of a bridge's deck, which
 * the shed leaves a gap for.
 */
export function shedReach(rings: Pt[][], i: number, kit: ShedKitInfo, decks: [Pt, Pt][] = []): (s: number) => [number, number] | null {
  const sp = spine(rings[i])
  return (s) => {
    const q = at(sp, s)
    if (decks.some(([a, b]) => toSegment(q.c, a, b) < kit.bay / 2 + DECK_CLEAR_M)) return null
    const reach = (side: number) => {
      const n = right(q.d).map((v) => v * side) as Pt
      const edge: Pt = [q.c[0] + n[0] * (q.w / 2), q.c[1] + n[1] * (q.w / 2)]
      let gap = Infinity
      rings.forEach((other, j) => {
        const t = j === i ? null : cross(other, edge, n)
        if (t && t[0] > 0) gap = Math.min(gap, t[0])
      })
      return q.w / 2 + (gap <= kit.gap[1] ? gap / 2 : 0)
    }
    return [reach(-1), reach(1)]
  }
}

/** The least distance from p to the segment a–b. */
function toSegment(p: Pt, a: Pt, b: Pt): number {
  const ex = b[0] - a[0]
  const ez = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (ex * ex + ez * ez || 1)))
  return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ez * t)
}
