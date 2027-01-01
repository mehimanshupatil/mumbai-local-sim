/**
 * The city round the railway (#80): OSM's buildings, roads and green areas
 * (city-geometry.ts), near the camera. The three layers are fetched once the railway
 * is in; the city is filed by tile, and a tile is built when the camera comes
 * within reach of it, nearest first and only as many a frame as fit in
 * BUILD_MS, so moving the camera never stalls a frame. Tiles left far behind
 * are let go. The reach grows with the camera's height, so the city's shape
 * reads from above and only the streets round it are drawn from the cab.
 */
import { loading } from '../loading/progress'
/** How near the camera the city's tiles count as still loading (#225). */
const OWED_M = 800
import { loadContextLayer } from './context-layers'
import { Subways } from './Subways'
import type { Subway } from './subway-layout'
import { cityBlock, cityBlockFile, decodeContext, type CityIndex, type ContextCollection } from '../data/context'
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, PerspectiveCamera } from 'three'
import { buildCityTile, CITY_TILE_M, prepareCitySteps, RailGrid, type CityStrip, type CityTile } from './city-geometry'
import { junctionMasts, roadLights, type StreetLight } from './street-lights'
import { loadStreetLightKit, StreetLightMeshes } from './StreetLightMeshes'
import { loadRoadSurfaces, roadSurface } from './road-surface'
import { loadTreeKit, TreeMeshes } from './TreeMeshes'
import { tileTrees } from './tree-layout'
import { tileAnimals } from './animal-layout'
import { AnimalMeshes, loadAnimalKit } from './AnimalMeshes'
import { tileRoofProps } from './rooftop-layout'
import { loadRoofKit, RoofMeshes } from './RoofMeshes'
import { trafficPaths } from './traffic'
import { loadTrafficKit, TrafficMeshes } from './TrafficMeshes'
import { simClock } from './sim-clock'
import { Mangroves } from './Mangroves'
import { loadWaterLookup } from './water-mask'
import { litWindows, loadFacades } from './lit-windows'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { SEA_LEVEL_Y } from './config'
import { network, trackLayout } from '../app-data'
import { weatherSurface } from './surface-weather'

/** The car sheds' buildings, which CarSheds.tsx draws (#128). */
const SHEDS: ReadonlySet<string> = new Set(Object.values(trackLayout.sheds ?? {}).flatMap((s) => [s.building, ...s.covers]))

/** Reach from the camera at ground level, and how much each metre of its height adds, up to MAX_REACH_M. */
const REACH_M = 2500
const REACH_PER_HEIGHT = 4
const MAX_REACH_M = 7000
/** Tiles this far beyond the reach are let go. */
const KEEP_BEYOND_M = 1500
/** City blocks (#142) fetched at once, at most. */
const BLOCK_FETCHES = 3
const M_PER_DEG_LAT = 111_320
/** A tile's footpaths, kerbs and medians are drawn while the camera is this near it (#116): further off they are under a pixel. */
const KERBS_M = 350
/** Time a frame spends building tiles, at most (one tile is built whatever it costs). */
const BUILD_MS = 4
/** The ground the city lies on is never below the sea plane's shore (Terrain.tsx lifts the whole terrain to it). */
const SHORE_Y = SEA_LEVEL_Y + 0.06
/** Time a frame spends working out tiles' street lights, at most. */
const LIGHTS_MS = 1.5
/** The trees (#197): worked out for the tiles within TREES_M of the camera, at most TREES_MS a frame; let go beyond TREES_DROP_M. */
const TREES_M = 1800
const TREES_DROP_M = 3200
const TREES_MS = 2


function geometry(s: CityStrip): BufferGeometry | null {
  if (!s.indices.length) return null
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(s.positions), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(s.normals), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(s.colours), 3))
  if (s.facade) g.setAttribute('facade', new BufferAttribute(new Float32Array(s.facade), 4))
  if (s.facadeWall) g.setAttribute('facadeWall', new BufferAttribute(new Float32Array(s.facadeWall), 2))
  if (s.road) g.setAttribute('road', new BufferAttribute(new Float32Array(s.road), 4))
  g.setIndex(s.indices)
  g.computeBoundingSphere()
  return g
}

interface Built {
  group: Group
  /** Its footpaths, kerbs and medians, shown within KERBS_M. */
  kerbs?: Mesh
  dispose: () => void
}

export function City({
  rails,
  heightfield,
  projection,
  night,
  subways,
}: {
  rails: [number, number][][]
  /** The subways under the rails (subway-layout.ts): drawn here, and the roads in their cuts laid on their floors. */
  subways: Subway[]
  heightfield: Heightfield
  projection: Projection
  /** 0 day … 1 night: the street lights and the windows come on with it (#117). */
  night: number
}) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const railGrid = useMemo(() => new RailGrid(rails, heightfield.railY), [rails, heightfield])
  const lightsRef = useRef<StreetLightMeshes | null>(null)
  const treesRef = useRef<TreeMeshes | null>(null)
  /** The street animals (#197), worked out with each tile's trees. */
  const animalsRef = useRef<AnimalMeshes | null>(null)
  /** The roof tops (#116): water tanks and stair heads, worked out with each tile's trees. */
  const roofsRef = useRef<RoofMeshes | null>(null)
  /** The traffic (#118): on the band's roads, once its tiles are in. */
  const trafficRef = useRef<TrafficMeshes | null>(null)
  const waterRef = useRef<((x: number, z: number) => boolean) | null>(null)
  /** DEV: window.city.treesOn = false hides the trees, to measure what they cost. */
  const treesOn = useRef(true)
  const nightRef = useRef(night)
  nightRef.current = night
  /** DEV: window.city.streetLights = false turns the lights and windows off, to measure what they cost. */
  const lightsOn = useRef(true)
  const root = useMemo(() => new Group(), [])
  const ground = useMemo(() => (x: number, z: number) => Math.max(heightfield.groundY(x, z), SHORE_Y), [heightfield])
  const materials = useMemo(
    () => ({
      buildings: litWindows(weatherSurface(new MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), 'wall')),
      // Two-sided: a bridge deck's sides are seen from either side.
      roads: roadSurface(weatherSurface(new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 'road')),
      green: weatherSurface(new MeshStandardMaterial({ vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 'ground'),
    }),
    [],
  )
  // The façade kit (#116): the buildings wear it once it is in, plain until then (or if it fails).
  useEffect(() => {
    let live = true
    loadFacades(`${import.meta.env.BASE_URL}models/facades/`)
      .then((f) => live && materials.buildings.userData.setFacades(f))
      .catch((e) => console.warn('façades not loaded:', e))
    loadRoadSurfaces(import.meta.env.BASE_URL + 'models/roads/')
      .then((s) => live && materials.roads.userData.setSurfaces(s))
      .catch((e) => console.warn('road surfaces not loaded:', e))
    return () => {
      live = false
    }
  }, [materials])
  const state = useRef({
    tiles: null as Map<string, CityTile> | null,
    built: new Map<string, Built>(),
    /** The city beyond the band (#142): its index, the blocks asked for, and those waiting to be filed into tiles. */
    city: null as CityIndex | null,
    asked: new Set<string>(),
    fetching: 0,
    preparing: [] as Generator<void, Map<string, CityTile>>[],
    /** Tiles whose street lights are worked out: every tile, built or not, so the lamps outline the city from far above too. */
    lit: new Set<string>(),
    /** Tiles whose trees are worked out. */
    treed: new Set<string>(),
  })

  useEffect(() => {
    let cancelled = false
    Promise.all([loadContextLayer('buildings'), loadContextLayer('roads'), loadContextLayer('green')])
      .then(([buildings, roads, green]) => {
        if (cancelled) return
        // A batch a frame (prepareCitySteps), rather than all of it in one long stall.
        const steps = prepareCitySteps({ buildings, roads, green, rails, skip: SHEDS, subways }, projection, ground, heightfield.railY)
        const next = () => {
          if (cancelled) return
          const r = steps.next()
          if (r.done) {
            state.current.tiles = r.value
            startTraffic(r.value)
          } else requestAnimationFrame(next)
        }
        // The traffic's paths are the band's main and middling roads: worked out once, the kit loaded beside them.
        const startTraffic = (tiles: Map<string, CityTile>) => {
          const stations = network.stations.map((st) => projection.toScene([st.lon, st.lat]) as [number, number])
          // The island city: roads nearest a Station up to Mahim Junction, south of Mahim Creek (no autos there).
          const islandTo = network.stations.findIndex((st) => st.id === 'mahimjunction')
          const island = ([x, z]: [number, number]) => {
            let best = 0
            stations.forEach(([sx, sz], i) => {
              if ((sx - x) ** 2 + (sz - z) ** 2 < (stations[best][0] - x) ** 2 + (stations[best][1] - z) ** 2) best = i
            })
            return best <= islandTo
          }
          const paths = trafficPaths(tiles.values(), stations, island)
          loadTrafficKit()
            .then((kit) => {
              if (cancelled) return
              const t = new TrafficMeshes(kit, paths.buses, paths.flows, network.stations.map((st) => `${st.nameMr} स्थानक`))
              trafficRef.current = t
              root.add(t.group)
            })
            .catch((err) => console.warn('traffic not loaded:', err))
        }
        next()
      })
      .catch((err) => console.error('city failed to load, the railway stands alone:', err))
    fetch(`${import.meta.env.BASE_URL}context/city/index.json`)
      .then((r) => (r.ok ? (r.json() as Promise<CityIndex>) : Promise.reject(new Error(`city index: HTTP ${r.status}`))))
      .then((index) => {
        if (!cancelled) state.current.city = index
      })
      .catch((err) => console.warn('the city beyond the band failed to load:', err))
    return () => {
      cancelled = true
      const t = trafficRef.current
      if (t) {
        root.remove(t.group)
        t.dispose()
        trafficRef.current = null
      }
    }
  }, [rails, projection, ground, heightfield, subways, root])

  useEffect(() => {
    const s = state.current
    return () => {
      for (const b of s.built.values()) b.dispose()
      s.built.clear()
      Object.values(materials).forEach((m) => m.dispose())
    }
  }, [materials])

  /** A tile's street lights. */
  const tileLights = (lights: StreetLightMeshes, key: string, tile: CityTile) => {
    const out: StreetLight[] = []
    const dist = (p: [number, number]) => railGrid.distance(p)
    for (const r of tile.roads) roadLights(r, lights.placeRules, ground, dist, out)
    junctionMasts(tile.roads, lights.placeRules, ground, dist, out)
    lights.set(key, out)
  }

  /** A tile's trees, clear of its own and its neighbours' buildings and roads. */
  const tileTreesOf = (trees: TreeMeshes, key: string, tiles: Map<string, CityTile>) => {
    const [cx, cz] = key.split(',').map(Number)
    const near: CityTile[] = []
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const t = tiles.get(`${cx + dx},${cz + dz}`)
        if (t) near.push(t)
      }
    const water = waterRef.current
    const ground = (x: number, z: number) => (water?.(x, z) ? -Infinity : heightfield.groundY(x, z))
    trees.set(key, tileTrees(tiles.get(key)!, near, ground, SHORE_Y - 1, (p) => railGrid.distance(p)))
    animalsRef.current?.set(key, tileAnimals(tiles.get(key)!, near, ground, SHORE_Y - 1, (p) => railGrid.distance(p)))
    roofsRef.current?.set(key, tileRoofProps(tiles.get(key)!))
  }

  useEffect(() => {
    let cancelled = false
    let made: TreeMeshes | null = null
    let animals: AnimalMeshes | null = null
    let roofs: RoofMeshes | null = null
    Promise.all([loadTreeKit(), loadWaterLookup(projection), loadAnimalKit(), loadRoofKit()])
      .then(([kit, water, animalKit, roofKit]) => {
        if (cancelled) return
        waterRef.current = water
        made = new TreeMeshes(kit)
        treesRef.current = made
        root.add(made.group)
        animals = new AnimalMeshes(animalKit)
        animalsRef.current = animals
        root.add(animals.group)
        roofs = new RoofMeshes(roofKit)
        roofsRef.current = roofs
        root.add(roofs.group)
      })
      .catch((err) => console.warn('trees failed to load:', err))
    return () => {
      cancelled = true
      if (made) {
        root.remove(made.group)
        made.dispose()
      }
      if (animals) {
        root.remove(animals.group)
        animals.dispose()
      }
      if (roofs) {
        root.remove(roofs.group)
        roofs.dispose()
      }
      roofsRef.current = null
      treesRef.current = null
      animalsRef.current = null
      state.current.treed.clear()
    }
  }, [root, projection])

  useEffect(() => {
    let cancelled = false
    let made: StreetLightMeshes | null = null
    loadStreetLightKit()
      .then((kit) => {
        if (cancelled) return
        made = new StreetLightMeshes(kit)
        lightsRef.current = made
        root.add(made.group)
      })
      .catch((err) => console.warn('street lights failed to load:', err))
    return () => {
      cancelled = true
      if (made) {
        root.remove(made.group)
        made.dispose()
      }
      lightsRef.current = null
    }
    // Once, with the root.
  }, [root])

  const build = (key: string, tile: CityTile): Built => {
    const g = buildCityTile(tile, ground)
    const group = new Group()
    const owned: BufferGeometry[] = []
    let kerbs: Mesh | undefined
    for (const [s, m] of [
      [g.green, materials.green],
      [g.roads, materials.roads],
      [g.kerbs, materials.roads],
      [g.buildings, materials.buildings],
    ] as const) {
      const geo = geometry(s)
      if (!geo) continue
      owned.push(geo)
      const mesh = new Mesh(geo, m)
      mesh.receiveShadow = true
      mesh.name = `city ${key}`
      if (s === g.kerbs) {
        kerbs = mesh
        mesh.visible = false
      }
      group.add(mesh)
    }
    root.add(group)
    return {
      group,
      kerbs,
      dispose: () => {
        root.remove(group)
        owned.forEach((o) => o.dispose())
      },
    }
  }

  /** Fetch a city block, and queue it to be filed into tiles a batch a frame. */
  const fetchBlock = (key: string) => {
    const s = state.current
    s.asked.add(key)
    s.fetching++
    const [bx, by] = key.split(',').map(Number)
    fetch(`${import.meta.env.BASE_URL}context/city/${cityBlockFile(bx, by)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`city block ${key}: HTTP ${r.status}`)
        const all = decodeContext(new Uint8Array(await r.arrayBuffer()))
        const of = (layer: string): ContextCollection => ({
          type: 'FeatureCollection',
          features: all.features.filter((f) => f.properties._layer === layer),
        })
        s.preparing.push(prepareCitySteps({ buildings: of('buildings'), roads: of('roads'), green: of('green'), rails, skip: SHEDS, subways }, projection, ground, heightfield.railY))
      })
      // Asked again when the camera next comes near.
      .catch((err) => {
        console.warn(err)
        s.asked.delete(key)
      })
      .finally(() => s.fetching--)
  }

  useFrame((three) => {
    const s = state.current
    if (treesRef.current) {
      treesRef.current.group.visible = treesOn.current
      treesRef.current.update(camera.position, three.clock.elapsedTime)
    }
    animalsRef.current?.update(camera.position, three.clock.elapsedTime)
    roofsRef.current?.update(camera.position)
    const fov = camera instanceof PerspectiveCamera ? camera.fov : 50
    const pixelScale = gl.domElement.height / (2 * Math.tan((fov * Math.PI) / 360))
    trafficRef.current?.update(camera.position, simClock.t, nightRef.current, pixelScale)
    const lit = lightsOn.current ? nightRef.current : 0
    materials.buildings.userData.night.value = lit
    if (lightsRef.current) {
      lightsRef.current.group.visible = lightsOn.current
      lightsRef.current.update(camera.position, lit, pixelScale)
    }
    if (!s.tiles) {
      loading.owe('city', 1)
      return
    }
    const { x, y, z } = camera.position
    const height = Math.max(0, y - ground(x, z))
    const reach = Math.min(MAX_REACH_M, REACH_M + height * REACH_PER_HEIGHT)

    // The city's blocks within reach, nearest first; a prepared block's tiles join the band's,
    // and a tile already built with less in it is built again.
    if (s.city) {
      const [lon, lat] = projection.toGeo(x, z)
      const dLat = (reach + KEEP_BEYOND_M) / M_PER_DEG_LAT
      const dLon = dLat / Math.cos((lat * Math.PI) / 180)
      const [x0, y0] = cityBlock(lon - dLon, lat - dLat)
      const [x1, y1] = cityBlock(lon + dLon, lat + dLat)
      const [hx, hy] = cityBlock(lon, lat)
      const near: [string, number][] = []
      for (let bx = x0; bx <= x1; bx++)
        for (let by = y0; by <= y1; by++) {
          const key = `${bx},${by}`
          if (s.city.blocks[key] && !s.asked.has(key)) near.push([key, Math.hypot(bx - hx, by - hy)])
        }
      near.sort((a, b) => a[1] - b[1])
      for (const [key] of near) {
        if (s.fetching >= BLOCK_FETCHES) break
        fetchBlock(key)
      }
      const steps = s.preparing[0]
      if (steps) {
        const r = steps.next()
        if (r.done) {
          s.preparing.shift()
          for (const [key, t] of r.value) {
            const had = s.tiles.get(key)
            if (!had) s.tiles.set(key, t)
            else {
              had.buildings.push(...t.buildings)
              had.roads.push(...t.roads)
              had.green.push(...t.green)
            }
            s.lit.delete(key)
            // Its trees and its neighbours', which keep clear of what it now holds.
            const [kx, kz] = key.split(',').map(Number)
            for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) s.treed.delete(`${kx + dx},${kz + dz}`)
            const built = s.built.get(key)
            if (built) {
              built.dispose()
              s.built.delete(key)
            }
          }
        }
      }
    }

    // Street lights for the tiles that have none worked out yet, a few a frame.
    const lights = lightsRef.current
    if (lights && s.lit.size < s.tiles.size) {
      const start = performance.now()
      for (const [key, t] of s.tiles) {
        if (s.lit.has(key)) continue
        tileLights(lights, key, t)
        s.lit.add(key)
        if (performance.now() - start > LIGHTS_MS) break
      }
    }

    // Distance from the camera to a tile's nearest point.
    const away = (key: string) => {
      const [cx, cz] = key.split(',').map(Number)
      const dx = Math.max(cx * CITY_TILE_M - x, 0, x - (cx + 1) * CITY_TILE_M)
      const dz = Math.max(cz * CITY_TILE_M - z, 0, z - (cz + 1) * CITY_TILE_M)
      return Math.hypot(dx, dz)
    }

    // Trees for the tiles near the camera, nearest first, a few a frame; let go far behind.
    const trees = treesRef.current
    if (trees) {
      for (const key of s.treed)
        if (away(key) > TREES_DROP_M) {
          trees.remove(key)
          animalsRef.current?.remove(key)
          roofsRef.current?.remove(key)
          s.treed.delete(key)
        }
      const tr = Math.ceil(TREES_M / CITY_TILE_M)
      const tx = Math.floor(x / CITY_TILE_M)
      const tz = Math.floor(z / CITY_TILE_M)
      const todo: [string, number][] = []
      for (let dx = -tr; dx <= tr; dx++)
        for (let dz = -tr; dz <= tr; dz++) {
          const key = `${tx + dx},${tz + dz}`
          if (s.treed.has(key) || !s.tiles.has(key)) continue
          const d = away(key)
          if (d <= TREES_M) todo.push([key, d])
        }
      todo.sort((a, b) => a[1] - b[1])
      const start = performance.now()
      for (const [key] of todo) {
        tileTreesOf(trees, key, s.tiles)
        s.treed.add(key)
        if (performance.now() - start > TREES_MS) break
      }
    }
    for (const [key, b] of s.built)
      if (away(key) > reach + KEEP_BEYOND_M) {
        b.dispose()
        s.built.delete(key)
      }
    for (const [key, b] of s.built) if (b.kerbs) b.kerbs.visible = away(key) < KERBS_M
    const r = Math.ceil(reach / CITY_TILE_M) + 1
    const cx = Math.floor(x / CITY_TILE_M)
    const cz = Math.floor(z / CITY_TILE_M)
    const wanted: [string, number][] = []
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++) {
        const key = `${cx + dx},${cz + dz}`
        if (s.built.has(key) || !s.tiles.has(key)) continue
        const d = away(key)
        if (d <= reach) wanted.push([key, d])
      }
    // For the loading overlay (#225): the tiles round the camera still to build, and blocks still to file.
    loading.owe('city', wanted.filter(([, d]) => d <= OWED_M).length + s.preparing.length)
    if (!wanted.length) return
    wanted.sort((a, b) => a[1] - b[1])
    const start = performance.now()
    for (const [key] of wanted) {
      s.built.set(key, build(key, s.tiles.get(key)!))
      if (performance.now() - start > BUILD_MS) break
    }
  })

  // Dev affordance, like window.trackKit: what is built, to inspect from the console.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { city?: object }
    w.city = {
      get tiles() {
        return state.current.tiles?.size ?? 0
      },
      get built() {
        return [...state.current.built.keys()]
      },
      /** City blocks beyond the band (#142): asked for, and how many there are. */
      /** The street lights (#117): how many lamps in the built tiles, poles drawn, pools of light. */
      get lights() {
        return lightsRef.current?.count ?? null
      },
      /** The trees (#197): how many are worked out, and drawn near and far. */
      get trees() {
        return treesRef.current?.count ?? null
      },
      /** The street animals (#197): how many are worked out and drawn, and each one, to aim a camera at. */
      get animals() {
        const a = animalsRef.current
        return a ? { ...a.count, all: a.all() } : null
      },
      /** The roof tops (#116): how many props are worked out and how many of each piece are drawn. */
      get roofs() {
        return roofsRef.current?.count ?? null
      },
      get roofsOn() {
        return roofsRef.current?.group.visible ?? false
      },
      set roofsOn(on: boolean) {
        if (roofsRef.current) roofsRef.current.group.visible = on
      },
      get animalsOn() {
        return animalsRef.current?.group.visible ?? false
      },
      set animalsOn(on: boolean) {
        if (animalsRef.current) animalsRef.current.group.visible = on
      },
      /** The traffic (#118): its paths, how many of each kind are drawn, and the bus paths, to aim a camera at. */
      get traffic() {
        const t = trafficRef.current
        return t ? { paths: t.paths, drawn: { ...t.drawn }, buses: t.busPaths() } : null
      },
      get trafficOn() {
        return trafficRef.current?.group.visible ?? false
      },
      set trafficOn(on: boolean) {
        if (trafficRef.current) trafficRef.current.group.visible = on
      },
      /** false hides the trees, to measure what they cost. */
      get treesOn() {
        return treesOn.current
      },
      set treesOn(on: boolean) {
        treesOn.current = on
      },
      get streetLights() {
        return lightsOn.current
      },
      set streetLights(on: boolean) {
        lightsOn.current = on
      },
      /** The façades (#116): false draws the walls plain, to measure what they cost. */
      get facades() {
        return materials.buildings.userData.facadeOn.value > 0.5
      },
      set facades(on: boolean) {
        materials.buildings.userData.facadeOn.value = on ? 1 : 0
      },
      /** The façades' depth (parallax): false draws them flat, to measure what it costs. */
      get relief() {
        return materials.buildings.userData.reliefOn.value > 0.5
      },
      set relief(on: boolean) {
        materials.buildings.userData.reliefOn.value = on ? 1 : 0
      },
      /** The roads' surfaces and markings (the kerbs and footpaths stay): false draws them flat, to measure what they cost. */
      get roadKit() {
        return materials.roads.userData.roadKitOn.value > 0.5
      },
      set roadKit(on: boolean) {
        materials.roads.userData.roadKitOn.value = on ? 1 : 0
      },
      get blocks() {
        const c = state.current
        return { asked: [...c.asked], of: c.city ? Object.keys(c.city.blocks).length : 0, preparing: c.preparing.length }
      },
    }
    return () => {
      delete w.city
    }
  }, [])

  return (
    <>
      <primitive object={root} />
      <Subways subways={subways} ground={ground} />
      <Mangroves rails={rails} shoreY={SHORE_Y} railGrid={railGrid} ground={ground} projection={projection} />
    </>
  )
}
