/**
 * The lineside equipment placed from the context layers, as plain data: run in
 * a worker (`scene-worker.ts`), since placing it reads the whole Route's
 * roads and buildings and took seconds of the page's thread as it loaded, or
 * here where there is none. The page hands over what it already has (the rails,
 * the platforms cut clear of them, the bridges); the rest this fetches itself.
 */
import { network, trackLayout } from '../app-data'
import { areaRings, roadWidth } from './city-geometry'
import { loadContextLayer } from './context-layers'
import { CLUTTER_KINDS, linesideEquipment, type Equipment, type EquipmentInput, type EquipmentPlace } from './lineside-equipment'
import type { Pt } from './lineside-place'
import { createProjection } from './projection'
import type { Crossing } from './railway-context'
import type { SceneJob } from './scene-worker'
import { buildTrainTrack } from './track-geometry'

/** What the placement needs from the page: plain data, copied to a worker whole. */
export interface LinesideAsk {
  rails: Pt[][]
  platforms: Pt[][]
  crossings: Crossing[]
}

/** The kit's JSON, as far as placing reads it. */
export interface LinesideKitInfo {
  place: EquipmentPlace
  pieces: Record<string, { length: number }>
}

/** How far a road's cover reaches past its half width. */
const ROAD_MARGIN_M = 1.5

const base = import.meta.env.BASE_URL

export async function placeLineside({ rails, platforms, crossings }: LinesideAsk): Promise<Equipment> {
  const [kit, index, roads, buildings] = await Promise.all([
    fetch(`${base}models/lineside/kit.json`).then((r) => r.json() as Promise<LinesideKitInfo>),
    fetch(`${base}context/rails/index.json`).then((r) => r.json() as Promise<{ turnouts: EquipmentInput['turnouts'] }>),
    loadContextLayer('roads'),
    loadContextLayer('buildings'),
  ])
  // The scene's projection and centre track, made as the scene makes them.
  const projection = createProjection(network)
  const track = buildTrainTrack(network, projection, 0)
  return linesideEquipment(network, trackLayout, track, {
    place: kit.place,
    rails,
    platforms,
    roads: roads.features.flatMap((f) =>
      f.geometry.type === 'LineString' && f.properties.bridge !== 'yes'
        ? [{ points: f.geometry.coordinates.map((q) => projection.toScene([q[0], q[1]]) as Pt), pad: roadWidth(f.properties) / 2 + ROAD_MARGIN_M }]
        : [],
    ),
    buildings: buildings.features.flatMap((f) => areaRings(f.geometry, projection).map((r) => r[0] as Pt[])),
    turnouts: index.turnouts,
    crossings,
    fenceFrom: 'virar',
    railingBay: kit.pieces.railing.length,
    clutterLength: Object.fromEntries(CLUTTER_KINDS.map((k) => [k, kit.pieces[k]?.length ?? 3])),
  })
}

/** The equipment placed in a worker, or here where there is none or it fails. */
export function placeLinesideOffThread(ask: LinesideAsk): Promise<Equipment> {
  if (typeof Worker === 'undefined') return placeLineside(ask)
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./scene-worker.ts', import.meta.url), { type: 'module' })
    const here = () => {
      worker.terminate()
      placeLineside(ask).then(resolve, reject)
    }
    worker.onmessage = (e: MessageEvent<{ equipment: Equipment } | { error: string }>) => {
      if ('error' in e.data) return here()
      worker.terminate()
      resolve(e.data.equipment)
    }
    worker.onerror = here
    worker.postMessage({ kind: 'lineside', ask } satisfies SceneJob)
  })
}
