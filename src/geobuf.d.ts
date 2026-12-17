/**
 * geobuf ships no types, and @types/geobuf is written against pbf 4's single
 * Pbf class. geobuf only calls methods on what it is handed, and pbf 5 split
 * that class into a reader and a writer with the same methods, so these two
 * signatures are all of geobuf this repo uses.
 */
declare module 'geobuf' {
  import type { GeoJSON } from 'geojson'
  import type { PbfReader, PbfWriter } from 'pbf'
  export function encode(obj: GeoJSON, pbf: PbfWriter): Uint8Array
  export function decode(pbf: PbfReader): GeoJSON
}
