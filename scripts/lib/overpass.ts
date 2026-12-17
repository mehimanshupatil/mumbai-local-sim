/**
 * Overpass API access for the offline bakes: every response is cached under
 * scripts/.cache/<name>.json, so a re-bake is offline and byte-identical until
 * `--refresh` asks for fresh data. The site never calls Overpass at runtime.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CACHE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '.cache')
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]
const USER_AGENT = 'mumbai-local-sim-bake/0.1 (https://github.com/mehimanshupatil/mumbai-local-sim)'
const REFRESH = process.argv.includes('--refresh')

export interface OsmNode {
  type: 'node'
  id: number
  lat: number
  lon: number
  tags?: Record<string, string>
}
export interface OsmWay {
  type: 'way'
  id: number
  nodes: number[]
  geometry: { lat: number; lon: number }[]
  tags?: Record<string, string>
}
export interface OsmRelation {
  type: 'relation'
  id: number
  members: { type: string; ref: number; role: string }[]
  tags?: Record<string, string>
}
export type OsmElement = OsmNode | OsmWay | OsmRelation

/** A whole Overpass JSON response: its elements, and when the OSM data it was cut from dates from. */
export interface OverpassResponse {
  osm3s?: { timestamp_osm_base?: string }
  elements: OsmElement[]
}

/**
 * Run an Overpass QL query (without the `[out:json]` header) and return the
 * whole response, from the cache when there is one. `timeoutS` is the
 * server-side budget; big area queries need more than the default.
 */
export async function overpassResponse(name: string, body: string, timeoutS = 250): Promise<OverpassResponse> {
  const cacheFile = join(CACHE_DIR, `${name}.json`)
  if (!REFRESH && existsSync(cacheFile)) {
    return JSON.parse(readFileSync(cacheFile, 'utf8'))
  }
  let lastError: unknown
  for (let attempt = 0; attempt < 6; attempt++) {
    const endpoint = OVERPASS_ENDPOINTS[attempt % OVERPASS_ENDPOINTS.length]
    // Back off further each time: the public servers turn queries away when they are at capacity.
    if (attempt > 0) await new Promise((r) => setTimeout(r, 10_000 * attempt))
    console.log(`fetching ${name} from ${new URL(endpoint).host}…`)
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(`[out:json][timeout:${timeoutS}];${body}`)}`,
      })
      if (!res.ok) throw new Error(`Overpass ${name}: HTTP ${res.status}`)
      const text = await res.text()
      // Parse before caching so a truncated/HTML body never poisons the cache.
      const parsed = JSON.parse(text) as OverpassResponse & { remark?: string }
      // Overpass reports a server-side timeout as a 200 with a remark and partial elements.
      if (parsed.remark && /runtime error|timed out|out of memory/i.test(parsed.remark)) {
        throw new Error(`Overpass ${name}: ${parsed.remark}`)
      }
      mkdirSync(CACHE_DIR, { recursive: true })
      writeFileSync(cacheFile, text)
      return parsed
    } catch (err) {
      lastError = err
      console.warn(String(err))
    }
  }
  throw lastError
}

/** Run an Overpass QL query and return its elements, cached like `overpassResponse`. */
export async function overpass(name: string, body: string): Promise<OsmElement[]> {
  return (await overpassResponse(name, body)).elements
}
