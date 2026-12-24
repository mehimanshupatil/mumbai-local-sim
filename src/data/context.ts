/**
 * The railway's surroundings, baked from OpenStreetMap by `pnpm bake:context`
 * into public/context/: one geobuf file per layer (GeoJSON in WGS84, compact
 * protobuf encoding), plus meta.json. Shared by the bake, its tests and the
 * scene, which projects to scene space at render time like everything else.
 */
import * as geobuf from 'geobuf'
import { PbfReader } from 'pbf'
import type { FeatureCollection, Geometry } from 'geojson'

export const CONTEXT_LAYERS = ['railway', 'water', 'green', 'roads', 'buildings', 'buffers'] as const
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
