/**
 * The OSM railway layers turned into what the scene places on them, as plain
 * data: the rails, the platforms cut clear of them, the rail bridges, and every
 * Station's foot-over-bridges and entrances. Run in a worker (`scene-worker.ts`):
 * cutting the platforms clear of the rails, the streets' cover and the bridges
 * held the page's thread some 4 s as it loaded; or here where there is none.
 */
import { network } from '../app-data'
import type { ContextCollection } from '../data/context'
import { loadContextLayer } from './context-layers'
import { stationBridges, type BridgeDressing, type BridgeLine, type FobKitInfo } from './fob-layout'
import { offThread } from './off-thread'
import type { StationKitInfo } from './platform-layout'
import { createProjection } from './projection'
import { corridorLocator, crossings, footbridgeWays, isBridge, osmRails, platformOutlines, streetCover, type Crossing, type PlatformOutline } from './railway-context'
import { densify, slabTop } from './slab-mesh'
import { buildTrainTrack } from './track-geometry'

export interface RailwayContextData {
  rails: [number, number][][]
  /** The rails not on a bridge, for the ballast strips. */
  groundRails: [number, number][][]
  platforms: PlatformOutline[]
  /**
   * Each platform's top, by index (`slabTop` over its outline densified to
   * `SLAB_EDGE_M`): its ring's own points first, then those inside. Seconds of
   * triangulating, so worked out here with the rest, not as the slabs are built.
   */
  slabTops: { points: [number, number][]; triangles: [number, number, number][] }[]
  crossings: Crossing[]
  /** Stations with at least one OSM platform outline (these skip the synthetic slab). */
  platformStations: Set<string>
  /**
   * Every Station's foot-over-bridges (#148), placed: the platform kit draws them,
   * the wires' supports keep clear of them. Each dressing's `clear` is keyed by
   * the very rings of `platforms`, which a copy from the worker keeps.
   */
  bridges: { line: BridgeLine; dressing: BridgeDressing }[]
  fobKit: FobKitInfo | null
}

/** The longest edge a slab's outline keeps, and the longest its top's triangles keep. */
export const SLAB_EDGE_M = 4
export const SLAB_STEP_M = 6

const base = import.meta.env.BASE_URL

const kit = <T>(path: string) =>
  fetch(`${base}${path}`).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json() as Promise<T>
  })

/** The bridges are extras: without their layer or kit, the platforms stand without them. */
const optional = <T>(p: Promise<T>, what: string) =>
  p.catch((err) => {
    console.error(`${what} failed to load, the Stations go without it:`, err)
    return null
  })

export async function placeRailway(): Promise<RailwayContextData> {
  const [railway, water, footbridges, fobKit, stationKit, roads, buildings] = await Promise.all([
    loadContextLayer('railway'),
    loadContextLayer('water'),
    optional(loadContextLayer('footbridges'), 'footbridges'),
    optional(kit<FobKitInfo>('models/fob/kit.json'), 'the bridge kit'),
    optional(kit<StationKitInfo>('models/station/kit.json'), 'the station equipment kit'),
    optional(loadContextLayer('roads'), 'the roads'),
    optional(loadContextLayer('buildings'), 'the buildings'),
  ] as const)
  return railwayContext(railway, water, footbridges, fobKit, stationKit, roads, buildings)
}

function railwayContext(
  railway: ContextCollection,
  water: ContextCollection,
  footbridges: ContextCollection | null,
  fobKit: FobKitInfo | null,
  stationKit: StationKitInfo | null,
  roads: ContextCollection | null,
  buildings: ContextCollection | null,
): RailwayContextData {
  // The scene's projection and centre track, made as the scene makes them.
  const projection = createProjection(network)
  const locate = corridorLocator(buildTrainTrack(network, projection, 0))
  const platforms = platformOutlines(railway, projection, locate, network)
  const rails = osmRails(railway, projection)
  return {
    rails,
    // The rails on solid ground: a bridge's own deck carries the rest (#122), no ballast under it.
    groundRails: osmRails(railway, projection, (t) => !isBridge(t)),
    bridges: footbridges && fobKit ? stationBridges(platforms, rails, footbridgeWays(footbridges, projection), fobKit, stationKit ?? undefined, roads ? streetCover(roads, projection, buildings ?? undefined) : undefined) : [],
    fobKit,
    platforms,
    slabTops: platforms.map((p) => slabTop(densify(p.ring, SLAB_EDGE_M), SLAB_STEP_M)),
    crossings: crossings(railway, water, projection, locate),
    platformStations: new Set(platforms.flatMap((p) => (p.stationId ? [p.stationId] : []))),
  }
}

/** The railway placed in a worker, or here where there is none or it fails. */
export const placeRailwayOffThread = () => offThread({ kind: 'railway' }, placeRailway)
