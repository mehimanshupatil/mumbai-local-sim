/**
 * Where the overhead equipment stands, and where its wires run (#115).
 *
 * Every span of chainage the line is cut across (SPAN on straight track,
 * shorter on a curve, by its radius: SPANS), and the cut finds every
 * wired rail crossing it within CUT_REACH. The rails are grouped where they
 * run side by side (no gap wider than GROUP_GAP between neighbours). A group
 * of one or two tracks gets a mast beside each track on its outer side, with
 * a cantilever reaching across. A group of PORTAL_FROM or more gets a portal:
 * a mast beyond each outer track, a boom between them, and a drop over each
 * track. A mast stands MAST_GAP from its track, pushed outward up to PUSH
 * until it is MAST_CLEAR from every rail and off every platform. A support
 * that can't find room is left for one wide portal across every track left
 * unsupported at that cut, its masts up to WIDE_PUSH_M out (a station's
 * platforms); if even that finds no room, those tracks' wire spans two.
 *
 * Each supported crossing is a support for that rail's wires. Between two
 * supports the contact wire runs from one side of the track to the other
 * (the stagger, alternating at each support), and the catenary sags; a
 * dropper hangs every DROPPER metres. Where a rail goes on for more than
 * 2.5 spans without a support, it has no wire there. A rail way's ends
 * count as supports (the wire carries on into the next way). Where a run
 * really ends, meeting no other, its wires run on down to an anchor mast.
 */
import { clamp } from 'es-toolkit'
import type { NetworkData } from '../data/network-types'
import type { TrackLayout } from '../data/track-layout'
import { AreaIndex, BED_REACH_M, frameAt, SegGrid, type Pt } from './lineside-place'
import { RailIndex } from './platform-layout'
import type { TrainTrack } from './track-geometry'

export interface OhePlace {
  /** The longest span, on straight track. */
  SPAN: number
  /** [radius from, span]: the span on a curve of at least that radius, largest radius first. */
  SPANS: [number, number][]
  MAST_GAP: number
  MAST_CLEAR: number
  CUT_REACH: number
  GROUP_GAP: number
  PORTAL_FROM: number
  PUSH: number
  /** Share of KIND_BLOCK stretches whose cantilever masts are I-beams, per side. */
  I_SHARE: number
  KIND_BLOCK: number
  /** Two portals at one cut this close (m, mast to mast) are built as one. */
  PORTAL_MERGE: number
}
export interface OheWire {
  CONTACT: number
  CATENARY: number
  SAG: number
  STAGGER: number
  DROPPER: number
}

/** Where a wire run ends: how far beyond its end the anchor mast stands. */
export interface OheAnchor {
  RUN: number
}

/** A mast: where it stands, which way is away from its tracks, and the track point its top is set from. */
export interface Mast {
  x: number
  z: number
  away: Pt
  onBed: boolean
  ref: Pt
  /** Lattice (most, and every portal's) or a rolled I-beam. */
  kind?: 'lattice' | 'i'
  /** How far its track is raised above the embankment at `ref` (OheInput.lift): a flyover's deck. */
  lift?: number
}
/** A cantilever from its mast at (x, z), reaching `reach` toward its track (against `away`). */
export interface Cantilever {
  x: number
  z: number
  away: Pt
  reach: number
  ref: Pt
  /** Where the contact wire is at this support (staggered off the track's centre): the steady arm's end. */
  contact: Pt
  lift?: number
}
/** A portal's boom from `a` to `b`, and a drop over each of its tracks. */
export interface Portal {
  a: Pt
  b: Pt
  drops: Pt[]
  ref: Pt
  /** Where the contact wire is under each drop: the steady arm's end. */
  contacts: Pt[]
  lift?: number
}
/**
 * An anchor mast where a wire run ends: `away` points from the wire's end to
 * the mast, and the run's last contact and catenary points run down to it.
 */
export interface Anchor extends Mast {
  contact: Pt
  cat: Pt
}
/** A wire sample: the catenary's point, the contact wire's point (staggered), and the catenary's sag there. */
export interface WireSample {
  cat: Pt
  contact: Pt
  sag: number
  /** At a support: no dropper. */
  support: boolean
  /** How far the rail under it is raised (OheInput.lift): both wires ride that much higher. */
  lift?: number
}

export interface Ohe {
  masts: Mast[]
  cantilevers: Cantilever[]
  portals: Portal[]
  wires: WireSample[][]
  anchors: Anchor[]
  /** Cuts made, and cuts with at least one support: the rhythm from the cab. */
  cuts: number
  supported: number
}

export interface OheInput {
  place: OhePlace
  wire: OheWire
  anchor: OheAnchor
  /** The rails that carry wire, scene metres. */
  rails: Pt[][]
  /** Every rail (masts keep clear of all of them). */
  allRails: Pt[][]
  platforms: Pt[][]
  crossings: { fromM: number; toM: number }[]
  /** Chainage kept clear of supports: under the foot-over-bridges (#148), whose decks a mast or portal would run into. */
  keepOut?: { fromM: number; toM: number }[]
  /**
   * How far the rails are raised above the embankment at a point (a flyover's
   * deck, #205): every piece and wire is set from the raised rail, and carries
   * its lift. Absent, none is.
   */
  lift?: (p: Pt) => number
  /** The chainage cut across, if not the whole Route. */
  range?: { fromM: number; toM: number }
}

/** A single mast's cantilever reaches no further than this; further out, the track goes unsupported here. */
const MAX_REACH_M = 8
/** Two rails crossing a cut this close are one track's two roads at a turnout: one support. */
const SAME_TRACK_M = 1.2
/** How far out a wide portal's masts may go to clear a station's platforms. */
const WIDE_PUSH_M = 25

interface Crossing {
  u: number
  rail: number
  s: number
  at: Pt
}

export function oheLayout(network: NetworkData, layout: TrackLayout, track: TrainTrack, input: OheInput): Ohe {
  const P = input.place
  const end = Math.max(...network.stations.map((s) => s.chainageM))
  const grid = new SegGrid(input.rails)
  const clear = new RailIndex(input.allRails)
  const platforms = new AreaIndex(input.platforms)
  const lengths = input.rails.map((r) => {
    const acc = [0]
    for (let i = 1; i < r.length; i++) acc.push(acc[i - 1] + Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]))
    return acc
  })
  // Short bridges are spanned from either end; a long one carries masts on its piers.
  const onBridge = (c: number) => input.crossings.some((x) => x.toM - x.fromM < 2 * P.SPAN && c > x.fromM - 15 && c < x.toM + 15)
  const supports = input.rails.map(() => [] as number[])
  const out: Ohe = { masts: [], cantilevers: [], portals: [], wires: [], anchors: [], cuts: 0, supported: 0 }
  /** I-beam or lattice, by side and stretch: a stretch of line keeps one kind. */
  const kindAt = (c: number, side: number): 'lattice' | 'i' => {
    const k = Math.floor(c / P.KIND_BLOCK) * 2 + (side > 0 ? 1 : 0)
    const h = Math.sin(k * 12.9898 + 78.233) * 43758.5453
    return h - Math.floor(h) < P.I_SHARE ? 'i' : 'lattice'
  }

  /** The span from chainage c: by the curve's radius over the longest span ahead. */
  const spanAt = (c: number) => {
    const a = frameAt(track, layout, c, 1)
    const b = frameAt(track, layout, Math.min(end, c + P.SPAN), 1)
    const turn = Math.abs(Math.atan2(a.lx * b.lz - a.lz * b.lx, a.lx * b.lx + a.lz * b.lz))
    const radius = turn > 1e-6 ? P.SPAN / turn : Infinity
    return (P.SPANS.find(([r]) => radius >= r) ?? P.SPANS[P.SPANS.length - 1])[1]
  }
  let prev = -Infinity
  for (let c = input.range?.fromM ?? 0; c <= Math.min(end, input.range?.toM ?? end); c += spanAt(c)) {
    // A cut under a foot-over-bridge stands short of it, or past it if that would leave too short a span.
    const ko = input.keepOut?.find((r) => c > r.fromM && c < r.toM)
    if (ko) c = ko.fromM > prev + 20 ? ko.fromM : ko.toM
    prev = c
    if (onBridge(c)) continue
    out.cuts++
    const f = frameAt(track, layout, c, 1)
    const at = (u: number): Pt => [f.x + f.lx * u, f.z + f.lz * u]
    const p0 = at(-P.CUT_REACH)
    const p1 = at(P.CUT_REACH)
    const hits: Crossing[] = []
    for (const [ri, i] of grid.near(p0, p1)) {
      const r = grid.get(ri)
      const a = r[i]
      const b = r[i + 1]
      // p0 + t (p1 - p0) = a + v (b - a)
      const dx = p1[0] - p0[0]
      const dz = p1[1] - p0[1]
      const ex = b[0] - a[0]
      const ez = b[1] - a[1]
      const den = dx * ez - dz * ex
      if (Math.abs(den) < 1e-9) continue
      const t = ((a[0] - p0[0]) * ez - (a[1] - p0[1]) * ex) / den
      const v = ((a[0] - p0[0]) * dz - (a[1] - p0[1]) * dx) / den
      if (t < 0 || t > 1 || v < 0 || v > 1) continue
      const segLen = Math.hypot(ex, ez)
      hits.push({ u: -P.CUT_REACH + t * 2 * P.CUT_REACH, rail: ri, s: lengths[ri][i] + v * segLen, at: [a[0] + v * ex, a[1] + v * ez] })
    }
    if (!hits.length) continue
    hits.sort((p, q) => p.u - q.u)
    // Tracks: crossings this close are one track (a turnout's two roads).
    const tracks: Crossing[][] = []
    for (const h of hits) {
      const last = tracks[tracks.length - 1]
      if (last && h.u - last[last.length - 1].u < SAME_TRACK_M) last.push(h)
      else tracks.push([h])
    }
    const groups: Crossing[][][] = []
    for (const t of tracks) {
      const g = groups[groups.length - 1]
      if (g && t[0].u - g[g.length - 1][g[g.length - 1].length - 1].u <= P.GROUP_GAP) g.push(t)
      else groups.push([t])
    }

    /** A mast's spot beyond track position u, on side dir (+1: +u), pushed out until clear. */
    const mastAt = (u: number, dir: 1 | -1, push = P.PUSH): { u: number; at: Pt; onBed: boolean } | null => {
      for (let d = P.MAST_GAP; d <= P.MAST_GAP + push; d += 0.5) {
        const m = at(u + dir * d)
        const near = clear.nearest(m)
        if (near < P.MAST_CLEAR || platforms.contains(m)) continue
        return { u: u + dir * d, at: m, onBed: near <= BED_REACH_M }
      }
      return null
    }
    const mid = (t: Crossing[]) => t.reduce((s, h) => s + h.u, 0) / t.length
    const support = (t: Crossing[]) => {
      for (const h of t) supports[h.rail].push(h.s)
    }
    let any = false
    const unsupported: Crossing[][] = []
    /** This cut's portals, merged where they meet before they are built. */
    const pending: { lo: { u: number; at: Pt; onBed: boolean }; hi: { u: number; at: Pt; onBed: boolean }; ts: Crossing[][] }[] = []
    /** A portal across these tracks, side by side in u; false if no room for a mast at either end. */
    const portal = (ts: Crossing[][], push = P.PUSH): boolean => {
      const lo = mastAt(mid(ts[0]), -1, push)
      const hi = mastAt(mid(ts[ts.length - 1]), 1, push)
      if (!lo || !hi) return false
      pending.push({ lo, hi, ts })
      ts.forEach(support)
      any = true
      return true
    }
    for (const g of groups) {
      if (g.length >= P.PORTAL_FROM) {
        if (!portal(g)) unsupported.push(...g)
      } else {
        // One or two tracks: a mast on each track's outer side of the group.
        g.forEach((t, k) => {
          const u = mid(t)
          const outerDir: 1 | -1 = g.length === 2 ? (k === 0 ? -1 : 1) : u >= 0 ? 1 : -1
          const m = mastAt(u, outerDir) ?? (g.length === 1 ? mastAt(u, outerDir === 1 ? -1 : 1) : null)
          if (!m || Math.abs(m.u - u) > MAX_REACH_M) {
            unsupported.push(t)
            return
          }
          const dir = Math.sign(m.u - u)
          const away: Pt = [f.lx * dir, f.lz * dir]
          const ref = at(u)
          out.masts.push({ x: m.at[0], z: m.at[1], away, onBed: m.onBed, ref, kind: kindAt(c, dir) })
          out.cantilevers.push({ x: m.at[0], z: m.at[1], away, reach: Math.abs(m.u - u), ref, contact: ref })
          support(t)
          any = true
        })
      }
    }
    // A station's tracks hemmed in by platforms: one wide portal across all
    // of them, its masts beyond the outermost platforms (a headspan's job).
    if (unsupported.length) portal(unsupported, WIDE_PUSH_M)
    // Portals at one cut that meet or nearly meet are one long portal across all
    // their tracks: two side by side read as one frame repeated a few metres on.
    pending.sort((a, b) => a.lo.u - b.lo.u)
    const merged: typeof pending = []
    for (const p of pending) {
      const last = merged[merged.length - 1]
      if (last && p.lo.u - last.hi.u <= P.PORTAL_MERGE) {
        if (p.hi.u > last.hi.u) last.hi = p.hi
        last.ts = [...last.ts, ...p.ts]
      } else merged.push({ ...p })
    }
    for (const { lo, hi, ts } of merged) {
      ts.sort((a, b) => mid(a) - mid(b))
      const ref = at(mid(ts[Math.floor(ts.length / 2)]))
      const away: Pt = [f.lx, f.lz]
      out.masts.push({ x: lo.at[0], z: lo.at[1], away: [-away[0], -away[1]], onBed: lo.onBed, ref, kind: 'lattice' })
      out.masts.push({ x: hi.at[0], z: hi.at[1], away, onBed: hi.onBed, ref, kind: 'lattice' })
      const drops = ts.map((t) => at(mid(t)))
      out.portals.push({ a: lo.at, b: hi.at, drops, ref, contacts: drops })
    }
    if (any) out.supported++
  }

  // Wires: along each rail from support to support.
  const W = input.wire
  input.rails.forEach((r, ri) => {
    const acc = lengths[ri]
    const len = acc[acc.length - 1]
    // OSM cuts a track into ways at every switch and bridge, so a way's ends
    // carry the wire on into the next: supports too, on a way with a mast of
    // its own or one shorter than a span (a bridge, a connector).
    const ends = supports[ri].length || len < P.SPAN ? [0, len] : []
    const ss = [...new Set([...supports[ri], ...ends].map((s) => Math.round(s * 10) / 10))].sort((a, b) => a - b)
    const pointAt = (s: number): { p: Pt; n: Pt } => {
      // The first vertex from 1 at or past s, or the last.
      let i = 1
      let hi = acc.length - 1
      while (i < hi) {
        const m = (i + hi) >> 1
        if (acc[m] < s) i = m + 1
        else hi = m
      }
      const a = r[i - 1]
      const b = r[i]
      const l = acc[i] - acc[i - 1] || 1
      const v = clamp((s - acc[i - 1]) / l, 0, 1)
      return { p: [a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v], n: [(b[1] - a[1]) / l, -(b[0] - a[0]) / l] }
    }
    let run: WireSample[] = []
    const close = () => {
      if (run.length >= 2) out.wires.push(run)
      run = []
    }
    for (let k = 0; k < ss.length - 1; k++) {
      const s0 = ss[k]
      const s1 = ss[k + 1]
      if (s1 - s0 > 2.5 * P.SPAN || s1 - s0 < 1) {
        close()
        continue
      }
      const side0 = k % 2 ? 1 : -1
      const n = Math.max(1, Math.round((s1 - s0) / W.DROPPER))
      for (let j = run.length ? 1 : 0; j <= n; j++) {
        const u = j / n
        const { p, n: nn } = pointAt(s0 + (s1 - s0) * u)
        const st = W.STAGGER * side0 * (1 - 2 * u)
        run.push({ cat: p, contact: [p[0] + nn[0] * st, p[1] + nn[1] * st], sag: W.SAG * 4 * u * (1 - u), support: j === 0 || j === n })
      }
    }
    close()
  })

  // Each steady arm ends where its contact wire is at the support: the
  // nearest support sample's staggered point, within reach of the track.
  const SUPPORT_CELL = 4
  const supportAt = new Map<string, WireSample[]>()
  for (const run of out.wires)
    for (const w of run) {
      if (!w.support) continue
      const k = `${Math.floor(w.cat[0] / SUPPORT_CELL)},${Math.floor(w.cat[1] / SUPPORT_CELL)}`
      const l = supportAt.get(k)
      if (l) l.push(w)
      else supportAt.set(k, [w])
    }
  const contactAt = (p: Pt): Pt => {
    let best: WireSample | null = null
    let bd = 1.5
    const [cx, cz] = [Math.floor(p[0] / SUPPORT_CELL), Math.floor(p[1] / SUPPORT_CELL)]
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const w of supportAt.get(`${cx + dx},${cz + dz}`) ?? []) {
          const d = Math.hypot(w.cat[0] - p[0], w.cat[1] - p[1])
          if (d < bd) {
            bd = d
            best = w
          }
        }
    return best ? best.contact : p
  }
  for (const c of out.cantilevers) c.contact = contactAt(c.ref)
  for (const p of out.portals) p.contacts = p.drops.map(contactAt)

  // Anchors: a run's end that meets no other run (a way split at a switch
  // carries on into the next) is a real end, and the wire is anchored there.
  const ENDS_MEET_M = 3
  const cell = (p: Pt) => `${Math.floor(p[0] / ENDS_MEET_M)},${Math.floor(p[1] / ENDS_MEET_M)}`
  const samples = new Map<string, { wi: number; at: Pt }[]>()
  out.wires.forEach((run, wi) =>
    run.forEach((w) => {
      const k = cell(w.cat)
      const l = samples.get(k)
      if (l) l.push({ wi, at: w.cat })
      else samples.set(k, [{ wi, at: w.cat }])
    }),
  )
  // Any sample within ENDS_MEET_M of p is filed in a cell beside p's.
  const meets = (p: Pt, wi: number) => {
    const [cx, cz] = [Math.floor(p[0] / ENDS_MEET_M), Math.floor(p[1] / ENDS_MEET_M)]
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const o of samples.get(`${cx + dx},${cz + dz}`) ?? []) if (o.wi !== wi && Math.hypot(o.at[0] - p[0], o.at[1] - p[1]) < ENDS_MEET_M) return true
    return false
  }
  out.wires.forEach((run, wi) => {
    for (const [end, prev] of [
      [run[0], run[1]],
      [run[run.length - 1], run[run.length - 2]],
    ]) {
      if (meets(end.cat, wi)) continue
      const dl = Math.hypot(end.cat[0] - prev.cat[0], end.cat[1] - prev.cat[1]) || 1
      const t: Pt = [(end.cat[0] - prev.cat[0]) / dl, (end.cat[1] - prev.cat[1]) / dl]
      const beyond: Pt = [end.cat[0] + t[0] * input.anchor.RUN, end.cat[1] + t[1] * input.anchor.RUN]
      // To whichever side clears every rail first.
      let spot: { at: Pt; onBed: boolean } | null = null
      for (let d = P.MAST_GAP; d <= P.MAST_GAP + P.PUSH && !spot; d += 0.5)
        for (const side of [1, -1]) {
          const m: Pt = [beyond[0] - t[1] * side * d, beyond[1] + t[0] * side * d]
          const near = clear.nearest(m)
          if (near < P.MAST_CLEAR || platforms.contains(m)) continue
          spot = { at: m, onBed: near <= BED_REACH_M }
          break
        }
      if (!spot) continue
      const ax = spot.at[0] - end.cat[0]
      const az = spot.at[1] - end.cat[1]
      const al = Math.hypot(ax, az) || 1
      out.anchors.push({ x: spot.at[0], z: spot.at[1], away: [ax / al, az / al], onBed: spot.onBed, ref: end.cat, contact: end.contact, cat: end.cat })
    }
  })
  const lift = input.lift
  if (lift) {
    for (const m of [...out.masts, ...out.cantilevers, ...out.portals, ...out.anchors]) m.lift = lift(m.ref)
    for (const run of out.wires) for (const s of run) s.lift = lift(s.cat)
  }
  return out
}
