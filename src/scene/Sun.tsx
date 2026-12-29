/**
 * The sun (by night the moon) as the scene's key light, and its shadows (#234).
 *
 * three's SunLight: two shadow cascades fitted to the view out to `SHADOW_FAR_M`,
 * the nearer sharp, the last fading to no shadow at its far end, so shadows lie
 * round the camera and thin away rather than stopping at a line. Every lit,
 * opaque mesh casts and receives (`tagShadows`): the city's buildings, the
 * trains, masts, trees, platforms, the ground they fall on.
 *
 * The shadows follow the sun: none while it is low or down, nor under rain
 * cloud. Then the shadow pass is skipped altogether, so night and the monsoon
 * cost nothing; and it is skipped while nothing moves (a paused sim, a still
 * camera). Turning them off in settings drops
 * the shadow maps, which recompiles every material once.
 */
import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { useInterval } from '@mantine/hooks'
import { InstancedMesh, MathUtils, Matrix4, Mesh, PCFShadowMap, Vector3, type Material, type Object3D } from 'three'
import { SunLight } from 'three/examples/jsm/lights/SunLight.js'
import type { Daylight } from './daylight'
import { useShadowSettings } from './shadow-settings'
import { simClock } from './sim-clock'
import { frameInfo } from './perf-stats'

/** How far from the camera shadows reach: sharp near, fading out by here. Each cascade redraws its casters, so further costs more. */
const SHADOW_FAR_M = 500
const SHADOW_MAP = 2048
/** The sun's elevation (degrees) over which shadows come in: none below, full above. */
const SHADOW_FROM_DEG = 1
const SHADOW_FULL_DEG = 8
/** How dark a shadow is: the sky still lights it. */
const SHADOW_STRENGTH = 0.72
/** How often new meshes (tiles built as the camera moves) are found and tagged. */
const TAG_EVERY_MS = 1500

/** Whether a mesh's materials are lit, opaque ones: those cast and receive. */
function shadowable(m: Material | Material[]): boolean {
  const ms = Array.isArray(m) ? m : [m]
  return ms.every((x) => !x.transparent && !('isShaderMaterial' in x && !(x as { lights?: boolean }).lights) && !('isMeshBasicMaterial' in x))
}

/**
 * Parts that only receive: their shadows are too small to see or fall where
 * no one looks, and drawing them twice a frame into the shadow maps cost more
 * than everything else together (the coach's springs alone were 358k
 * triangles). A whole group opts out with `userData.noCast` (the track kit,
 * the terrain, the mangrove canopy).
 */
const RECEIVE_ONLY = new Set([
  'spring', 'stainless', 'fan_guard', 'fan', 'interior', 'bench_steel', 'bench_perforated',
  'cushion', 'insulator', 'wheel', 'brake',
])

/** The meshes tagged so far, still in the scene or not, and whether each may cast. */
const tagged = new Map<Mesh, boolean>()
/** DEV: which tagged meshes may cast, to measure what each kind costs. */
let castFilter: ((m: Mesh) => boolean) | null = null

/** Tags every lit, opaque mesh under `o` to receive shadows, and to cast unless it or a group above it says not. */
function tagShadows(o: Object3D, noCast = false) {
  noCast ||= !!o.userData.noCast
  if (o instanceof Mesh && !tagged.has(o) && !o.userData.noShadow && shadowable(o.material)) {
    const cast = !noCast && ![o.material].flat().some((m: Material) => RECEIVE_ONLY.has(m.name))
    tagged.set(o, cast)
    o.castShadow = cast
    o.receiveShadow = true
  }
  for (const c of o.children) tagShadows(c, noCast)
}

/**
 * Lets only the meshes with something to draw cast this frame. Most of the
 * scene's instanced meshes skip frustum culling and many hold no instances
 * at the moment, but each still costs the shadow pass a draw per cascade.
 */
function pickCasters() {
  for (const [m, cast] of tagged) {
    if (!m.parent) {
      tagged.delete(m)
      continue
    }
    m.castShadow = cast && (!(m instanceof InstancedMesh) || m.count > 0) && (!castFilter || castFilter(m))
  }
}

export function Sun({ daylight }: { daylight: Daylight }) {
  const { gl, scene } = useThree()
  const on = useShadowSettings((s) => s.shadows)
  const sun = useMemo(() => {
    const light = new SunLight()
    light.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP)
    light.shadow.camera.far = SHADOW_FAR_M
    // Against acne on the long, gently sloping ballast and ground.
    light.shadow.normalBias = 0.18
    light.shadow.bias = -0.0008
    return light
  }, [])

  // The renderer's shadow maps, on or off with the setting; every material recompiles to match.
  useEffect(() => {
    gl.shadowMap.enabled = on
    gl.shadowMap.type = PCFShadowMap // soft already; PCFSoftShadowMap is gone
    sun.castShadow = on
    scene.traverse((o) => {
      if (o instanceof Mesh) for (const m of [o.material].flat() as Material[]) m.needsUpdate = true
    })
    return () => sun.dispose()
  }, [on, gl, scene, sun])

  const tag = useInterval(() => tagShadows(scene), TAG_EVERY_MS)
  useEffect(() => {
    if (!on) return
    tagShadows(scene)
    tag.start()
    return tag.stop
  }, [on]) // the interval's controls are not promised to keep their identity

  const e = daylight.sun.elevationDeg
  const strength =
    daylight.weather === 'rain' ? 0 : SHADOW_STRENGTH * MathUtils.smoothstep(e, SHADOW_FROM_DEG, SHADOW_FULL_DEG)
  sun.color.set(daylight.sunColor)
  sun.intensity = daylight.sunIntensity
  sun.shadow.intensity = strength
  sun.position.set(daylight.sunPos[0] * 600, daylight.sunPos[1] * 600, daylight.sunPos[2] * 600)
  // The pass is drawn only when what it shows can have changed: the camera
  // (the cascades follow the view), the sun, or the sim's time (the trains).
  const seen = useMemo(() => ({ camera: new Matrix4(), t: NaN, sun: new Vector3() }), [])
  useFrame(({ camera }) => {
    gl.shadowMap.autoUpdate = false
    if (!on || strength === 0) return
    const t = simClock.preview ?? simClock.t
    if (camera.matrixWorld.equals(seen.camera) && t === seen.t && sun.position.equals(seen.sun)) return
    seen.camera.copy(camera.matrixWorld)
    seen.t = t
    seen.sun.copy(sun.position)
    pickCasters()
    gl.shadowMap.needsUpdate = true
    frameInfo.shadowPasses++
  })

  if (import.meta.env.DEV) {
    ;(window as unknown as { sun: unknown }).sun = {
      light: sun,
      gl,
      filter: (f: ((m: Mesh) => boolean) | null) => (castFilter = f),
      casters: () => {
        let n = 0, unculled = 0, instanced = 0
        const kinds: Record<string, number> = {}
        scene.traverse((o) => {
          if (!(o instanceof Mesh) || !o.castShadow) return
          n++
          if (!o.frustumCulled) {
            unculled++
            kinds[o.name || o.parent?.name || o.material?.type] = (kinds[o.name || o.parent?.name || o.material?.type] ?? 0) + 1
          }
          if ('isInstancedMesh' in o) instanced++
        })
        return { n, unculled, instanced, kinds }
      },
    }
  }

  return <primitive object={sun} />
}
