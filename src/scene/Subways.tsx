/**
 * The road subways under the railway (#122, subways.ts): each cut's floor, its
 * retaining walls (up to the deck under the tracks, a parapet along the
 * ramps) and the concrete deck carrying the tracks over the road. The terrain
 * drops its pixels over the cuts and the city lays the roads on their floors.
 */
import { useEffect, useMemo, useState } from 'react'
import { BufferGeometry, DoubleSide, Float32BufferAttribute, MeshStandardMaterial } from 'three'
import { loadContextLayer } from './context-layers'
import { RailGrid, roadWidth } from './city-geometry'
import { isBridge, osmRails } from './railway-context'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { cutHalfLength, dipAt, findSubways, SUBWAY, type Subway } from './subway-layout'

/** Along each cut, a slice this long. */
const STEP_M = 2
const FLOOR: [number, number, number] = [0.42, 0.41, 0.39]
const WALL: [number, number, number] = [0.7, 0.68, 0.63]
const DECK: [number, number, number] = [0.66, 0.64, 0.6]
/** Under the deck it is dark: the floor and walls there are drawn this much darker. */
const UNDER_SHADE = 0.4
const shade = (c: [number, number, number], k: number): [number, number, number] => [c[0] * k, c[1] * k, c[2] * k]
/** The deck reaches this far past the walls each side. */
const DECK_OVER_M = 0.5
/** Under the floor's road, so the city's road shows on it. */
const FLOOR_LIFT_M = 0.05
/** The walls' outer faces reach down into the ground this far. */
const FOOTING_M = 0.5

/** The subways, once the roads layer and the rails are in: [] if the roads fail to load, so nothing waits on them. */
export function useSubways(rails: [number, number][][] | undefined, heightfield: Heightfield | null, projection: Projection): Subway[] | null {
  const [subways, setSubways] = useState<Subway[] | null>(null)
  useEffect(() => {
    if (!rails || !heightfield) return
    let cancelled = false
    Promise.all([loadContextLayer('roads'), loadContextLayer('railway')])
      .then(([roads, railway]) =>
        findSubways(roads, new RailGrid(rails, heightfield.railY), projection, roadWidth, new RailGrid(osmRails(railway, projection, isBridge), heightfield.railY)),
      )
      .catch((err) => {
        console.error('subways failed to load, the roads stop at the railway:', err)
        return []
      })
      .then((s) => {
        if (cancelled) return
        setSubways(s)
        if (import.meta.env.DEV) (window as unknown as { subways: unknown }).subways = s.map((w) => ({ name: w.name, ids: w.ids, x: w.centre[0], z: w.centre[1], dir: w.dir, covered: w.covered * 2 }))
      })
    return () => {
      cancelled = true
    }
  }, [rails, heightfield, projection])
  return subways
}

export function Subways({ subways, ground }: { subways: Subway[]; ground: (x: number, z: number) => number }) {
  const geometry = useMemo(() => {
    const P: number[] = []
    const N: number[] = []
    const C: number[] = []
    type V = [number, number, number]
    const quad = (a: V, b: V, c: V, d: V, colour: [number, number, number]) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
      const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2]
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz) || 1
      nx /= l
      ny /= l
      nz /= l
      for (const v of [a, b, c, a, c, d]) {
        P.push(...v)
        N.push(nx, ny, nz)
        C.push(...colour)
      }
    }
    for (const s of subways) {
      const at = (along: number, across: number): [number, number] => [
        s.centre[0] + s.dir[0] * along - s.dir[1] * across,
        s.centre[1] + s.dir[1] * along + s.dir[0] * across,
      ]
      const half = cutHalfLength(s)
      const n = Math.max(1, Math.ceil((2 * half) / STEP_M))
      const outer = s.halfWidth + SUBWAY.WALL_M
      for (let i = 0; i < n; i++) {
        const a0 = -half + (2 * half * i) / n
        const a1 = -half + (2 * half * (i + 1)) / n
        const mid = (a0 + a1) / 2
        const covered = Math.abs(mid) <= s.covered
        const slice = [a0, a1].map((along) => {
          const g = ground(...at(along, 0))
          const floor = g - dipAt(s, along) + FLOOR_LIFT_M
          const top = covered ? s.deckBottom : g + Math.min(SUBWAY.PARAPET_M, dipAt(s, along))
          return { along, floor, top }
        })
        const v = (k: number, across: number, y: number): V => {
          const [x, z] = at(slice[k].along, across)
          return [x, y, z]
        }
        const k = covered ? UNDER_SHADE : 1
        // The floor, wall to wall.
        quad(v(0, -s.halfWidth, slice[0].floor), v(1, -s.halfWidth, slice[1].floor), v(1, s.halfWidth, slice[1].floor), v(0, s.halfWidth, slice[0].floor), shade(FLOOR, k))
        // Each wall: its inner face, its top, its outer face down into the ground.
        for (const side of [-1, 1]) {
          const inner = side * s.halfWidth
          const out = side * outer
          quad(v(0, inner, slice[0].floor), v(1, inner, slice[1].floor), v(1, inner, slice[1].top), v(0, inner, slice[0].top), shade(WALL, k))
          quad(v(0, inner, slice[0].top), v(1, inner, slice[1].top), v(1, out, slice[1].top), v(0, out, slice[0].top), WALL)
          const g0 = ground(...at(slice[0].along, out)) - FOOTING_M
          const g1 = ground(...at(slice[1].along, out)) - FOOTING_M
          quad(v(0, out, g0), v(1, out, g1), v(1, out, slice[1].top), v(0, out, slice[0].top), WALL)
        }
      }
      // The deck over the covered box: top, underside, its two faces over the road (the portals) and its sides.
      const w = outer + DECK_OVER_M
      const corner = (along: number, across: number, y: number): V => {
        const [x, z] = at(along, across)
        return [x, y, z]
      }
      const [a, b] = [-s.covered, s.covered]
      const [lo, hi] = [s.deckBottom, s.deckTop]
      quad(corner(a, -w, hi), corner(b, -w, hi), corner(b, w, hi), corner(a, w, hi), DECK)
      quad(corner(a, -w, lo), corner(a, w, lo), corner(b, w, lo), corner(b, -w, lo), shade(DECK, UNDER_SHADE))
      for (const along of [a, b]) quad(corner(along, -w, lo), corner(along, w, lo), corner(along, w, hi), corner(along, -w, hi), DECK)
      for (const across of [-w, w]) quad(corner(a, across, lo), corner(b, across, lo), corner(b, across, hi), corner(a, across, hi), DECK)
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(P, 3))
    g.setAttribute('normal', new Float32BufferAttribute(N, 3))
    g.setAttribute('color', new Float32BufferAttribute(C, 3))
    g.computeBoundingSphere()
    return g
  }, [subways, ground])
  const material = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide }), [])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])
  return <mesh name="subways" geometry={geometry} material={material} receiveShadow castShadow />
}
