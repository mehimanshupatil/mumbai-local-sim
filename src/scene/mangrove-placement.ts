/**
 * The mangroves' sites, their canopy surface and the trees along their edges,
 * as plain data: run in a worker (`scene-worker.ts`), since the canopy over the
 * creeks is some 450 thousand quads and held the page's thread seconds as it
 * loaded; or here where there is none. The trees inside are made near the
 * camera as it moves (`innerTrees`, Mangroves.tsx), from the sites.
 */
import { BufferAttribute, BufferGeometry } from 'three'
import { network } from '../app-data'
import { RailGrid } from './city-geometry'
import { loadContextLayer } from './context-layers'
import { loadHeightfield } from './heightfield'
import { CANOPY_TILE_M } from './mangrove-canopy-texture'
import { canopy, fringeTrees, RAIL_CLEAR_M, siteBox, type MangroveSite } from './mangrove-layout'
import { offThread } from './off-thread'
import { createProjection } from './projection'
import { TREE_KINDS, type Tree } from './tree-layout'
import { vertexNormals } from './vertex-normals'
import { loadWaterLookup } from './water-mask'

type XZ = [number, number]

/** What the placement needs from the page: the rails, and the height the ground never drops below. */
export interface MangroveAsk {
  rails: XZ[][]
  shoreY: number
}

export interface MangrovePlacement {
  sites: MangroveSite[]
  /** Every site's canopy in one mesh: positions, normals, a grey shade per vertex (as rgb), the crowns' tile, triangles. */
  positions: Float32Array
  normals: Float32Array
  colours: Float32Array
  uvs: Float32Array
  indices: Uint32Array
  fringe: Tree[]
}

export async function placeMangroves({ rails, shoreY }: MangroveAsk): Promise<MangrovePlacement> {
  // The scene's projection and ground, made as the scene makes them.
  const projection = createProjection(network)
  const [water, heightfield, isWater] = await Promise.all([loadContextLayer('water'), loadHeightfield(projection, network.corridor), loadWaterLookup(projection)])
  const onLand = (x: number, z: number) => (isWater(x, z) ? -Infinity : Math.max(heightfield.groundY(x, z), shoreY))
  const grid = new RailGrid(rails, () => 0)
  const nearRail = (p: XZ) => grid.within(p, RAIL_CLEAR_M)
  const clear = () => false
  const kind = TREE_KINDS.indexOf('mangrove')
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
  const positions: number[] = []
  const colours: number[] = []
  const indices: number[] = []
  const fringe: Tree[] = []
  for (const site of sites) {
    // Only points inside the site are asked, so where no rail is filed round its box none is near.
    const near = grid.anyAround(siteBox(site)) ? nearRail : clear
    const c = canopy(site, onLand, near)
    const base = positions.length / 3
    for (const v of c.positions) positions.push(v)
    for (const s of c.shade) colours.push(s, s, s)
    for (const i of c.indices) indices.push(base + i)
    for (const t of fringeTrees(site, kind, onLand, near)) fringe.push(t)
  }
  // The crowns' tile laid flat over the canopy, and its normals, worked out here too.
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1))
  vertexNormals(geometry)
  const uvs = new Float32Array((positions.length / 3) * 2)
  for (let i = 0; i < positions.length / 3; i++) {
    uvs[2 * i] = positions[3 * i] / CANOPY_TILE_M
    uvs[2 * i + 1] = positions[3 * i + 2] / CANOPY_TILE_M
  }
  return {
    sites,
    positions: geometry.getAttribute('position').array as Float32Array,
    normals: geometry.getAttribute('normal').array as Float32Array,
    colours: new Float32Array(colours),
    uvs,
    indices: geometry.index!.array as Uint32Array,
    fringe,
  }
}

/** The mangroves placed in a worker, or here where there is none or it fails. */
export const placeMangrovesOffThread = (ask: MangroveAsk) => offThread<MangrovePlacement>({ kind: 'mangroves', ask }, () => placeMangroves(ask))
