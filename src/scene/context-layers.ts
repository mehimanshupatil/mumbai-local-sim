/**
 * The OSM context layers (pnpm bake:context), each fetched and decoded once
 * and shared: the city, the railway context and the lineside equipment all
 * read roads, buildings and the railway.
 */
import { decodeContext, type ContextCollection } from '../data/context'

const loads = new Map<string, Promise<ContextCollection>>()

export function loadContextLayer(name: string): Promise<ContextCollection> {
  let p = loads.get(name)
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}context/${name}.pbf`).then(async (res) => {
      if (!res.ok) throw new Error(`context ${name}: HTTP ${res.status}`)
      return decodeContext(new Uint8Array(await res.arrayBuffer()))
    })
    // A failed load is tried again next time, not remembered.
    p.catch(() => loads.delete(name))
    loads.set(name, p)
  }
  return p
}
