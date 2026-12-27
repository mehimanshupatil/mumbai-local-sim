/**
 * The railway's surroundings, baked from OpenStreetMap by `pnpm bake:context`
 * into public/context/: one geobuf file per layer (GeoJSON in WGS84, compact
 * protobuf encoding), plus meta.json. Shared by the bake, its tests and the
 * scene, which projects to scene space at render time like everything else.
 */
import * as geobuf from 'geobuf'
import { PbfReader } from 'pbf'
import type { FeatureCollection, Geometry } from 'geojson'

export const CONTEXT_LAYERS = ['railway', 'water', 'green', 'roads', 'buildings', 'buffers', 'footbridges', 'crossings'] as const
export type ContextLayer = (typeof CONTEXT_LAYERS)[number]

export interface ContextMeta {
  source: string
  /** How far either side of the corridor centreline features were kept. */
  bandM: number
  /** When the OSM data the bake was cut from dates from (Overpass `timestamp_osm_base`). */
  osmBase: string
  layers: Record<ContextLayer, { features: number; bytes: number }>
}

/** Every feature carries its OSM id (`way/123`) and only the tags its layer keeps. */
export type ContextProperties = { id: string } & Record<string, string>
export type ContextCollection = FeatureCollection<Geometry, ContextProperties>

/** Decode one baked layer file back into GeoJSON. */
export function decodeContext(bytes: Uint8Array): ContextCollection {
  return geobuf.decode(new PbfReader(bytes)) as ContextCollection
}

/**
 * The whole city south of Juhu (#142), beyond the band: buildings, roads and
 * green areas, in public/context/city/. Filed in blocks of CITY_BLOCK_DEG
 * by the first point of each feature, one geobuf file a block, so the browser
 * fetches only the blocks near the camera. A feature in the band layers is not
 * here again. Each feature's `_layer` says which of the three it belongs to (OSM's own `layer` tag is a road's).
 */
export const CITY_LAYERS = ['buildings', 'roads', 'green'] as const
export type CityLayer = (typeof CITY_LAYERS)[number]
/** About 2 km each way at Mumbai's latitude. */
export const CITY_BLOCK_DEG = 0.02

export interface CityIndex {
  source: string
  osmBase: string
  blockDeg: number
  /** The area the city covers: south, west, north, east. */
  area: [number, number, number, number]
  /** Block key (`bx,by`, see cityBlock) → what its file holds. */
  blocks: Record<string, { features: number; bytes: number }>
}

/** The block a point is filed in. */
export function cityBlock(lon: number, lat: number): [number, number] {
  return [Math.floor(lon / CITY_BLOCK_DEG), Math.floor(lat / CITY_BLOCK_DEG)]
}

/** A block's file under public/context/city/. */
export const cityBlockFile = (bx: number, by: number) => `${bx}_${by}.pbf`
