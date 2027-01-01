/**
 * The mangroves along the creeks (#197), from OSM's `wetland=mangrove` areas in
 * the railway's context (`public/context/water.pbf`, within 1 km of the line):
 * two rows of our own grey mangroves along each area's edge (a TreeMeshes of
 * their own, so they show further out than the city's trees), and the canopy
 * behind them as one lumpy surface (mangrove-layout.ts), wearing a tile of
 * crowns drawn at load (mangrove-canopy-texture.ts), and trees through it near the camera. Mounted by City.tsx, whose ground it stands on.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial } from 'three'
import { loadContextLayer } from './context-layers'
import { canopy, fringeTrees, innerTrees, RAIL_CLEAR_M, siteBox, type MangroveSite } from './mangrove-layout'
import { CANOPY_TILE_M, canopyTextures } from './mangrove-canopy-texture'
import type { RailGrid } from './city-geometry'
import type { Projection } from './projection'
import { loadTreeKit, TreeMeshes } from './TreeMeshes'
import { TREE_KINDS, type Tree } from './tree-layout'
import { loadWaterLookup } from './water-mask'
import { weatherSurface } from './surface-weather'
import { vertexNormals } from './vertex-normals'

type XZ = [number, number]
/** The fringe's trees: leaf cards within NEAR_M, blobs out to FAR_M (further than the city's: a creek is open ground). */
const NEAR_M = 130
const FAR_M = 1600
/** The trees inside an area, under its canopy surface: drawn only within INNER_M, where the surface's flatness would show. */
const INNER_M = 120
/** …made a cell this wide at a time, at most INNER_MS a frame, and sunk to INNER_SINK of their size over the last INNER_FADE_M. */
const INNER_CELL_M = 100
const INNER_MS = 2
const INNER_FADE_M = 45
const INNER_SINK = 0.5
/** The fringe's trees are filed in cells this wide. */
const CELL_M = 500

/**
 * The canopy's material: its colour times the crowns' shade map (whose mean is
 * divided out, so far off where the mips have averaged it the canopy is its
 * colour), and the crowns' normal map, both laid by the ground plane (the
 * geometry's uv is x, z over CANOPY_TILE_M).
 */
function canopyMaterial(colour: Color): MeshStandardMaterial {
  const t = canopyTextures()
  return weatherSurface(new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    color: colour.clone().multiplyScalar(0.68 / t.mean),
    map: t.shade,
    normalMap: t.normal,
  }), 'leaf')
}

export function Mangroves({ railGrid, ground, projection }: { railGrid: RailGrid; ground: (x: number, z: number) => number; projection: Projection }) {
  const camera = useThree((s) => s.camera)
  const group = useMemo(() => new Group(), [])
  const state = useMemo(() => ({
      trees: null as TreeMeshes | null,
      inner: null as TreeMeshes | null,
      /** What the inner trees are made from, once loaded. */
      make: null as ((box: [number, number, number, number]) => Tree[]) | null,
      innerCells: new Set<string>(),
      sites: 0,
      fringe: 0,
      cells: 0,
      places: [] as XZ[],
    }), [])

  useEffect(() => {
    let cancelled = false
    const owned: { dispose(): void }[] = []
    Promise.all([loadContextLayer('water'), loadTreeKit(), loadWaterLookup(projection)])
      .then(([water, kit, isWater]) => {
        if (cancelled) return
        const kind = TREE_KINDS.indexOf('mangrove')
        const onLand = (x: number, z: number) => (isWater(x, z) ? -Infinity : ground(x, z))
        const sites: MangroveSite[] = []
        for (const f of water.features) {
          if (f.properties.wetland !== 'mangrove') continue
          const g = f.geometry
          const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
          for (const poly of polys) {
            const rings = (poly as [number, number][][]).map((r) => {
              const ring = r.map((p) => projection.toScene(p) as XZ)
              // Open: no repeated first point.
              const [a, b] = [ring[0], ring[ring.length - 1]]
              if (ring.length > 1 && a[0] === b[0] && a[1] === b[1]) ring.pop()
              return ring
            })
            if (rings[0]?.length >= 3) sites.push({ rings })
          }
        }
        const nearRail = (p: XZ) => railGrid.within(p, RAIL_CLEAR_M)
        // The canopy: every site's surface in one mesh.
        const positions: number[] = []
        const colours: number[] = []
        const indices: number[] = []
        const cells = new Map<string, Tree[]>()
        const file = (into: Map<string, Tree[]>, t: Tree) => {
          const key = `${Math.floor(t.x / CELL_M)},${Math.floor(t.z / CELL_M)}`
          let list = into.get(key)
          if (!list) into.set(key, (list = []))
          list.push(t)
        }
        for (const site of sites) {
          const c = canopy(site, onLand, nearRail)
          const base = positions.length / 3
          for (const v of c.positions) positions.push(v)
          for (const s of c.shade) colours.push(s, s, s)
          for (const i of c.indices) indices.push(base + i)
          for (const t of fringeTrees(site, kind, onLand, nearRail)) {
            file(cells, t)
            state.fringe++
          }
        }
        state.sites = sites.length
        state.places = sites.map((s) => s.rings[0][0])
        state.cells = cells.size
        const hex = kit.info.species.mangrove?.canopy ?? '55663a'
        const colour = new Color().setRGB(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255)
        if (indices.length) {
          const geometry = new BufferGeometry()
          geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
          geometry.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3))
          const uv = new Float32Array((positions.length / 3) * 2)
          for (let i = 0; i < positions.length / 3; i++) {
            uv[2 * i] = positions[3 * i] / CANOPY_TILE_M
            uv[2 * i + 1] = positions[3 * i + 2] / CANOPY_TILE_M
          }
          geometry.setAttribute('uv', new BufferAttribute(uv, 2))
          geometry.setIndex(indices)
          vertexNormals(geometry)
          geometry.computeBoundingSphere()
          const material = canopyMaterial(colour)
          const mesh = new Mesh(geometry, material)
          mesh.userData.noCast = true // its own lumps would only speckle it (Sun.tsx)
          mesh.name = 'mangrove-canopy'
          group.add(mesh)
          owned.push(geometry, material, material.map!, material.normalMap!)
        }
        const trees = new TreeMeshes(kit, NEAR_M, FAR_M)
        for (const [key, list] of cells) trees.set(key, list)
        group.add(trees.group)
        owned.push(trees)
        state.trees = trees
        const inner = new TreeMeshes(kit, INNER_M, INNER_M, INNER_FADE_M, INNER_SINK)
        const boxes = sites.map(siteBox)
        state.make = (box) => {
          const out: Tree[] = []
          sites.forEach((site, i) => {
            const b = boxes[i]
            if (b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1]) return
            for (const t of innerTrees(site, kind, onLand, nearRail, box)) out.push(t)
          })
          return out
        }
        group.add(inner.group)
        owned.push(inner)
        state.inner = inner
      })
      .catch((err) => console.warn('mangroves failed to load:', err))
    return () => {
      cancelled = true
      for (const o of owned) o.dispose()
      group.clear()
      state.trees = null
      state.inner = null
      state.make = null
      state.innerCells.clear()
    }
  }, [railGrid, ground, projection, group, state])

  useFrame((three) => {
    state.trees?.update(camera.position, three.clock.elapsedTime)
    const inner = state.inner
    const make = state.make
    if (!inner || !make) return
    // The inner trees' cells round the camera made, nearest first, a few a frame; those left behind let go.
    const { x, z } = camera.position
    const C = INNER_CELL_M
    const reach = INNER_M + C
    for (const key of state.innerCells) {
      const [i, j] = key.split(',').map(Number)
      if (Math.hypot((i + 0.5) * C - x, (j + 0.5) * C - z) > reach + C) {
        inner.remove(key)
        state.innerCells.delete(key)
      }
    }
    const todo: [string, number, number, number][] = []
    for (let i = Math.floor((x - reach) / C); i <= Math.floor((x + reach) / C); i++)
      for (let j = Math.floor((z - reach) / C); j <= Math.floor((z + reach) / C); j++) {
        const key = `${i},${j}`
        const d = Math.hypot((i + 0.5) * C - x, (j + 0.5) * C - z)
        if (d <= reach && !state.innerCells.has(key)) todo.push([key, d, i, j])
      }
    todo.sort((a, b) => a[1] - b[1])
    const start = performance.now()
    for (const [key, , i, j] of todo) {
      inner.set(key, make([i * C, j * C, (i + 1) * C, (j + 1) * C]))
      state.innerCells.add(key)
      if (performance.now() - start > INNER_MS) break
    }
    inner.update(camera.position, three.clock.elapsedTime)
  })

  // DEV: what is drawn, to inspect from the console.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { mangroves?: object }
    w.mangroves = {
      get sites() {
        return state.sites
      },
      get fringe() {
        return state.fringe
      },
      /** The parts (canopy, fringe, inner), each to hide on its own. */
      get parts() {
        return group.children
      },
      /** false hides them, to measure what they cost. */
      get on() {
        return group.visible
      },
      set on(v: boolean) {
        group.visible = v
      },
      /** A point on each area's edge, to aim a camera at. */
      get places() {
        return state.places
      },
      get drawn() {
        return state.trees?.count ?? null
      },
      /** The trees under the canopy, drawn near the camera only. */
      get inner() {
        return { cells: state.innerCells.size, drawn: state.inner?.count ?? null }
      },
    }
    return () => {
      delete w.mangroves
    }
  }, [state, group])

  return <primitive object={group} />
}
