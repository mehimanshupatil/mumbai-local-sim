/**
 * Baked terrain heightfield (public/terrain/, produced by pnpm bake:terrain).
 * Loaded once at startup; samples answer both geographic and scene-space
 * queries. Heights are real metres, and so is scene Y (ADR 0005).
 */
import { clamp } from 'es-toolkit'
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

/**
 * Cells this near the line (one cell is ~144 m) take the lowest height round
 * them. The tiles' heights carry spikes beside the railway (a flyover, a block
 * of buildings: about 6 m at Mahim), and the terrain mesh, a triangle to every
 * two cells, spreads such a spike over the rails, which follow the full grid:
 * the ground stood up to 2.8 m over the formation at Mahim, 1.9 m near Malad.
 */
const LINE_BAND_CELLS = 2

/** `heights` with every cell within `band` cells of the line set to the lowest of its 3 × 3 neighbours. */
export function erodeAlongLine(heights: Int16Array, meta: TerrainMeta, line: readonly [number, number][], band: number): Int16Array {
  const near = new Uint8Array(heights.length)
  const cellOf = ([lon, lat]: readonly [number, number]) => [
    Math.round(((lon - meta.west) / (meta.east - meta.west)) * (meta.width - 1)),
    Math.round(((meta.north - lat) / (meta.north - meta.south)) * (meta.height - 1)),
  ]
  for (let i = 0; i < line.length; i++) {
    // Every cell along each segment, a cell at a time.
    const [ax, ay] = cellOf(line[i])
    const [bx, by] = cellOf(line[Math.min(i + 1, line.length - 1)])
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1)
    for (let t = 0; t <= n; t++) {
      const cx = Math.round(ax + ((bx - ax) * t) / n)
      const cy = Math.round(ay + ((by - ay) * t) / n)
      for (let y = cy - band; y <= cy + band; y++)
        for (let x = cx - band; x <= cx + band; x++)
          if (x >= 0 && y >= 0 && x < meta.width && y < meta.height) near[y * meta.width + x] = 1
    }
  }
  const out = heights.slice()
  for (let y = 0; y < meta.height; y++)
    for (let x = 0; x < meta.width; x++) {
      if (!near[y * meta.width + x]) continue
      let low = heights[y * meta.width + x]
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy
          if (xx >= 0 && yy >= 0 && xx < meta.width && yy < meta.height) low = Math.min(low, heights[yy * meta.width + xx])
        }
      out[y * meta.width + x] = low
    }
  return out
}

export async function loadHeightfield(projection: Projection, line: readonly [number, number][] = []): Promise<Heightfield> {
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
  return heightfieldFrom(meta, bin, projection, line)
}

/** The heightfield from the baked files' contents (what loadHeightfield fetches), eroded along `line`. */
export function heightfieldFrom(meta: TerrainMeta, bin: ArrayBuffer, projection: Projection, line: readonly [number, number][] = []): Heightfield {
  const heights = erodeAlongLine(new Int16Array(bin), meta, line, LINE_BAND_CELLS)

  const sampleGeo = (lon: number, lat: number): number => {
    const fx = ((lon - meta.west) / (meta.east - meta.west)) * (meta.width - 1)
    const fy = ((meta.north - lat) / (meta.north - meta.south)) * (meta.height - 1)
    const x0 = Math.max(0, Math.min(meta.width - 2, Math.floor(fx)))
    const y0 = Math.max(0, Math.min(meta.height - 2, Math.floor(fy)))
    const tx = clamp(fx - x0, 0, 1)
    const ty = clamp(fy - y0, 0, 1)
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
    const tx = clamp(fx - x0, 0, 1)
    const ty = clamp(fy - y0, 0, 1)
    const a = lattice(x0, y0)
    const b = lattice(x0 + 1, y0)
    const c = lattice(x0, y0 + 1)
    const d = lattice(x0 + 1, y0 + 1)
    return tx + ty <= 1 ? a + (b - a) * tx + (c - a) * ty : d + (c - d) * (1 - tx) + (b - d) * (1 - ty)
  }

  return { meta, sampleGeo, sceneY, railY, groundY }
}
