/**
 * The city round the railway (#80): OSM's buildings, roads and green areas
 * (city-geometry.ts), near the camera. The three layers are fetched once the railway
 * is in; the city is filed by tile, and a tile is built when the camera comes
 * within reach of it, nearest first and only as many a frame as fit in
 * BUILD_MS, so moving the camera never stalls a frame. Tiles left far behind
 * are let go. The reach grows with the camera's height, so the city's shape
 * reads from above and only the streets round it are drawn from the cab.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial } from 'three'
import { decodeContext, type ContextCollection } from '../data/context'
import { buildCityTile, CITY_TILE_M, prepareCitySteps, type CityStrip, type CityTile } from './city-geometry'
import type { Heightfield } from './heightfield'
import type { Projection } from './projection'
import { SEA_LEVEL_Y } from './config'

/** Reach from the camera at ground level, and how much each metre of its height adds, up to MAX_REACH_M. */
const REACH_M = 2500
const REACH_PER_HEIGHT = 4
const MAX_REACH_M = 7000
/** Tiles this far beyond the reach are let go. */
const KEEP_BEYOND_M = 1500
/** Time a frame spends building tiles, at most (one tile is built whatever it costs). */
const BUILD_MS = 4
/** The ground the city lies on is never below the sea plane's shore (Terrain.tsx floats inland flats to it). */
const SHORE_Y = SEA_LEVEL_Y + 0.06

const base = import.meta.env.BASE_URL

async function loadLayer(name: string): Promise<ContextCollection> {
  const res = await fetch(`${base}context/${name}.pbf`)
  if (!res.ok) throw new Error(`context ${name}: HTTP ${res.status}`)
  return decodeContext(new Uint8Array(await res.arrayBuffer()))
}

function geometry(s: CityStrip): BufferGeometry | null {
  if (!s.indices.length) return null
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(s.positions), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(s.normals), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(s.colours), 3))
  g.setIndex(s.indices)
  g.computeBoundingSphere()
  return g
}

interface Built {
  group: Group
  dispose: () => void
}

export function City({
  rails,
  heightfield,
  projection,
}: {
  rails: [number, number][][]
  heightfield: Heightfield
  projection: Projection
}) {
  const camera = useThree((s) => s.camera)
  const root = useMemo(() => new Group(), [])
  const ground = useMemo(() => (x: number, z: number) => Math.max(heightfield.groundY(x, z), SHORE_Y), [heightfield])
  const materials = useMemo(
    () => ({
      buildings: new MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }),
      // Two-sided: a bridge deck's sides are seen from either side.
      roads: new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      green: new MeshStandardMaterial({ vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    }),
    [],
  )
  const state = useRef({ tiles: null as Map<string, CityTile> | null, built: new Map<string, Built>() })

  useEffect(() => {
    let cancelled = false
    Promise.all([loadLayer('buildings'), loadLayer('roads'), loadLayer('green')])
      .then(([buildings, roads, green]) => {
        if (cancelled) return
        // A batch a frame (prepareCitySteps), rather than all of it in one long stall.
        const steps = prepareCitySteps({ buildings, roads, green, rails }, projection, ground, heightfield.railY)
        const next = () => {
          if (cancelled) return
          const r = steps.next()
          if (r.done) state.current.tiles = r.value
          else requestAnimationFrame(next)
        }
        next()
      })
      .catch((err) => console.error('city failed to load, the railway stands alone:', err))
    return () => {
      cancelled = true
    }
  }, [rails, projection, ground, heightfield])

  useEffect(() => {
    const s = state.current
    return () => {
      for (const b of s.built.values()) b.dispose()
      s.built.clear()
      Object.values(materials).forEach((m) => m.dispose())
    }
  }, [materials])

  const build = (key: string, tile: CityTile): Built => {
    const g = buildCityTile(tile, ground)
    const group = new Group()
    const owned: BufferGeometry[] = []
    for (const [s, m] of [
      [g.green, materials.green],
      [g.roads, materials.roads],
      [g.buildings, materials.buildings],
    ] as const) {
      const geo = geometry(s)
      if (!geo) continue
      owned.push(geo)
      const mesh = new Mesh(geo, m)
      mesh.receiveShadow = true
      mesh.name = `city ${key}`
      group.add(mesh)
    }
    root.add(group)
    return {
      group,
      dispose: () => {
        root.remove(group)
        owned.forEach((o) => o.dispose())
      },
    }
  }

  useFrame(() => {
    const s = state.current
    if (!s.tiles) return
    const { x, y, z } = camera.position
    const height = Math.max(0, y - ground(x, z))
    const reach = Math.min(MAX_REACH_M, REACH_M + height * REACH_PER_HEIGHT)
    // Distance from the camera to a tile's nearest point.
    const away = (key: string) => {
      const [cx, cz] = key.split(',').map(Number)
      const dx = Math.max(cx * CITY_TILE_M - x, 0, x - (cx + 1) * CITY_TILE_M)
      const dz = Math.max(cz * CITY_TILE_M - z, 0, z - (cz + 1) * CITY_TILE_M)
      return Math.hypot(dx, dz)
    }
    for (const [key, b] of s.built)
      if (away(key) > reach + KEEP_BEYOND_M) {
        b.dispose()
        s.built.delete(key)
      }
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
    }
    return () => {
      delete w.city
    }
  }, [])

  return <primitive object={root} />
}
