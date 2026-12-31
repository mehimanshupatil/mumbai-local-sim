/**
 * Where the water is: public/terrain/water.png (`pnpm bake:water`), OSM's
 * coastline, water areas and mangroves drawn over the heightfield's bounds.
 *
 * The terrain reads it per pixel (Terrain.tsx) and drops its pixels over
 * water, showing the sea plane under it: on the plate the whole terrain stands
 * above the plane, so the sea needs no cut of its own there. (Cutting it too
 * left a gap at the shore: where a shore triangle rises over the water, a ray
 * passes the terrain over water, then meets the plane beyond, under land, and
 * both dropped it, showing the sky.) Off the plate, where the skirt's land lies
 * below the plane, the sea drops its pixels over land.
 * So the shore is drawn at the mask's ~34 m, smoothed between pixels by the
 * texture filter, not at the terrain mesh's ~290 m grid, and heights no
 * longer decide it.
 */
import { ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, Texture, TextureLoader, Vector4 } from 'three'
import { creekGrid } from './sea-creek'
import type { Projection } from './projection'

export interface WaterMaskInfo {
  width: number
  height: number
  west: number
  east: number
  north: number
  south: number
}

export interface WaterMask {
  texture: Texture
  /** Scene x, z of the mask's north-west corner, and 1 / its width and depth in metres. */
  box: Vector4
  /** Where the water is a creek (sea-creek.ts), over the same bounds, for the sea's shader. */
  creek: Texture
}

export async function loadWaterMask(projection: Projection): Promise<WaterMask> {
  const base = import.meta.env.BASE_URL
  const [info, texture] = await Promise.all([
    fetch(`${base}terrain/water.json`).then((r) => {
      if (!r.ok) throw new Error(`water mask info: HTTP ${r.status}`)
      return r.json() as Promise<WaterMaskInfo>
    }),
    new TextureLoader().loadAsync(`${base}terrain/water.png`),
  ])
  // Row 0 is the north edge, and v = 0 is where the shader puts the north edge.
  texture.flipY = false
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.needsUpdate = true
  const [x0, z0] = projection.toScene([info.west, info.north])
  const [x1, z1] = projection.toScene([info.east, info.south])
  const image = texture.image as HTMLImageElement
  const canvas = new OffscreenCanvas(image.width, image.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('water mask: no 2d context')
  ctx.drawImage(image, 0, 0)
  const rgba = ctx.getImageData(0, 0, image.width, image.height).data
  const water = new Uint8Array(image.width * image.height)
  for (let i = 0; i < water.length; i++) water[i] = rgba[i * 4]
  const grid = creekGrid(water, image.width, image.height, [Math.abs(x1 - x0) / image.width, Math.abs(z1 - z0) / image.height])
  const creek = new DataTexture(grid.data, grid.width, grid.height, RedFormat)
  creek.wrapS = creek.wrapT = ClampToEdgeWrapping
  creek.magFilter = creek.minFilter = LinearFilter
  creek.unpackAlignment = 1
  creek.needsUpdate = true
  return { texture, box: new Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)), creek }
}

/**
 * GLSL: `waterAt(xz)` is 1 over water and 0 over land, from scene x, z. Past
 * the mask's edge the edge carries on (the open sea west of it, the coast
 * north and south), except east of it, which is all land: the Sahyadris.
 * North and south of it the edge is read from a blurred level of the mask
 * (~2 km a pixel): carried on to the horizon, every creek crossing the edge
 * became a stripe; blurred, only the coast carries on.
 */
export const WATER_GLSL = /* glsl */ `
  uniform sampler2D uWater;
  uniform vec4 uWaterBox;
  // Past the mask's north and south edges its edge row carries on, blurred; the shore
  // there wanders east and west the further out it runs, as a coast does, rather
  // than ruling a straight line to the horizon (#269).
  vec2 waterUv(vec2 xz) {
    vec2 uv = (xz - uWaterBox.xy) * uWaterBox.zw;
    float out_ = max(-uv.y, uv.y - 1.0) / uWaterBox.w;
    if (out_ > 0.0) {
      float z = xz.y;
      float wander = sin(z / 17000.0 + 2.0) * 3000.0 + sin(z / 7300.0) * 1500.0 + sin(z / 2900.0 + 1.3) * 500.0;
      uv.x += wander * smoothstep(0.0, 8000.0, out_) * uWaterBox.z;
    }
    return uv;
  }
  float waterAt(vec2 xz) {
    vec2 uv = waterUv(xz);
    if (uv.x > 1.0) return 0.0;
    float lod = uv.y < 0.0 || uv.y > 1.0 ? 6.0 : 0.0;
    return step(0.5, textureLod(uWater, clamp(uv, 0.0, 1.0), lod).r);
  }
  bool onPlate(vec2 xz) {
    vec2 uv = (xz - uWaterBox.xy) * uWaterBox.zw;
    return uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
  }
`

/**
 * The mask read on the CPU (#197): whether a scene point is over water, for
 * what must stand on land (the city's trees). Past the mask's edge, land.
 */
const lookups = new WeakMap<Projection, Promise<(x: number, z: number) => boolean>>()

/** Loaded once per projection, for everyone. */
export function loadWaterLookup(projection: Projection): Promise<(x: number, z: number) => boolean> {
  let p = lookups.get(projection)
  if (!p) {
    p = readWaterLookup(projection)
    p.catch(() => lookups.delete(projection))
    lookups.set(projection, p)
  }
  return p
}

async function readWaterLookup(projection: Projection): Promise<(x: number, z: number) => boolean> {
  const base = import.meta.env.BASE_URL
  const [info, blob] = await Promise.all([
    fetch(`${base}terrain/water.json`).then((r) => {
      if (!r.ok) throw new Error(`water mask info: HTTP ${r.status}`)
      return r.json() as Promise<WaterMaskInfo>
    }),
    fetch(`${base}terrain/water.png`).then((r) => {
      if (!r.ok) throw new Error(`water mask: HTTP ${r.status}`)
      return r.blob()
    }),
  ])
  const bitmap = await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('water mask: no 2d context')
  ctx.drawImage(bitmap, 0, 0)
  const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
  const [x0, z0] = projection.toScene([info.west, info.north])
  const [x1, z1] = projection.toScene([info.east, info.south])
  return (x, z) => {
    const i = Math.floor(((x - x0) / (x1 - x0)) * width)
    const j = Math.floor(((z - z0) / (z1 - z0)) * height)
    if (i < 0 || j < 0 || i >= width || j >= height) return false
    return data[(j * width + i) * 4] >= 128
  }
}
