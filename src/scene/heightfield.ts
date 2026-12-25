/**
 * Baked terrain heightfield (public/terrain/, produced by pnpm bake:terrain).
 * Loaded once at startup; samples answer both geographic and scene-space
 * queries. Heights are real metres, and so is scene Y (ADR 0005).
 */
import type { Projection } from './projection'

export interface TerrainMeta {
  width: number
  height: number
  west: number
  east: number
  north: number
  south: number
}

export interface Heightfield {
  meta: TerrainMeta
  /** Real metres above sea level at a geographic point (bilinear). */
  sampleGeo: (lon: number, lat: number) => number
  /** Scene Y (real metres) at a scene-space point. */
  sceneY: (x: number, z: number) => number
  /** Scene Y the rail formation sits at: embanked above ground and water. */
  railY: (x: number, z: number) => number
  /**
   * Scene Y of the ground as Terrain.tsx draws it: its mesh samples every
   * TERRAIN_STRIDE-th height, so between them it can sit metres off sceneY.
   * What lies on the ground (the city's roads and green, City.tsx) takes this.
   */
  groundY: (x: number, z: number) => number
}

/** The terrain mesh's grid decimation: it takes every TERRAIN_STRIDE-th height (1 = all). */
export const TERRAIN_STRIDE = 2

/**
 * Rails ride an embankment; creek/bay crossings become low bridges. Sized
 * with headroom against Terrain.tsx's STRIDE=2 decimation, not just the
 * real embankment height: the drawn terrain mesh only samples every other
 * heightfield cell, so between two decimated vertices it can render several
 * real metres higher than this exact point's true elevation (worst measured
 * case on this corridor: ~3.2m, near Vaitarna/Saphale) — too little buffer
 * here and the track visibly sinks into the terrain at scattered points,
 * not just at the three real water crossings.
 */
const EMBANKMENT_M = 3.5

export async function loadHeightfield(projection: Projection): Promise<Heightfield> {
  const base = import.meta.env.BASE_URL
  const [meta, bin] = await Promise.all([
    fetch(`${base}terrain/meta.json`).then((r) => {
      if (!r.ok) throw new Error(`terrain meta: HTTP ${r.status}`)
      return r.json() as Promise<TerrainMeta>
    }),
    fetch(`${base}terrain/heights.bin`).then((r) => {
      if (!r.ok) throw new Error(`terrain heights: HTTP ${r.status}`)
      return r.arrayBuffer()
    }),
  ])
  const heights = new Int16Array(bin)

  const sampleGeo = (lon: number, lat: number): number => {
    const fx = ((lon - meta.west) / (meta.east - meta.west)) * (meta.width - 1)
    const fy = ((meta.north - lat) / (meta.north - meta.south)) * (meta.height - 1)
    const x0 = Math.max(0, Math.min(meta.width - 2, Math.floor(fx)))
    const y0 = Math.max(0, Math.min(meta.height - 2, Math.floor(fy)))
    const tx = Math.max(0, Math.min(1, fx - x0))
    const ty = Math.max(0, Math.min(1, fy - y0))
    const at = (x: number, y: number) => heights[y * meta.width + x]
    const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx
    const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx
    return top * (1 - ty) + bottom * ty
  }

  const sceneY = (x: number, z: number): number => {
    const [lon, lat] = projection.toGeo(x, z)
    return sampleGeo(lon, lat)
  }

  const railY = (x: number, z: number): number =>
    Math.max(sceneY(x, z), 0) + EMBANKMENT_M

  // The mesh's own grid, and its two triangles per cell (Terrain.tsx): corners
  // a (west, north), b east of it, c south of it, d south-east; split b–c.
  const gw = Math.floor((meta.width - 1) / TERRAIN_STRIDE) + 1
  const gh = Math.floor((meta.height - 1) / TERRAIN_STRIDE) + 1
  const lattice = (gx: number, gy: number) => heights[gy * TERRAIN_STRIDE * meta.width + gx * TERRAIN_STRIDE]
  const groundY = (x: number, z: number): number => {
    const [lon, lat] = projection.toGeo(x, z)
    const fx = (((lon - meta.west) / (meta.east - meta.west)) * (meta.width - 1)) / TERRAIN_STRIDE
    const fy = (((meta.north - lat) / (meta.north - meta.south)) * (meta.height - 1)) / TERRAIN_STRIDE
    const x0 = Math.max(0, Math.min(gw - 2, Math.floor(fx)))
    const y0 = Math.max(0, Math.min(gh - 2, Math.floor(fy)))
    const tx = Math.max(0, Math.min(1, fx - x0))
    const ty = Math.max(0, Math.min(1, fy - y0))
    const a = lattice(x0, y0)
    const b = lattice(x0 + 1, y0)
    const c = lattice(x0, y0 + 1)
    const d = lattice(x0 + 1, y0 + 1)
    return tx + ty <= 1 ? a + (b - a) * tx + (c - a) * ty : d + (c - d) * (1 - tx) + (b - d) * (1 - ty)
  }

  return { meta, sampleGeo, sceneY, railY, groundY }
}
