/**
 * Drives surface-weather.ts: the surfaces wet through over a few seconds once
 * it rains and dry off more slowly after, and take the season's tint. And the
 * overcast sky for wet surfaces to reflect: an environment map of a plain grey
 * dome, built once and kept on the scene, its intensity zero but in rain, so
 * the shaders compile with it once at load and a shower recompiles nothing.
 * The sky map lights as well as reflects, so in rain it stands in for most of
 * the ambient light, which this draws too: otherwise a wet street came out
 * paler, not darker.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { type AmbientLight, BackSide, Color, Mesh, MeshBasicMaterial, PMREMGenerator, Scene, SphereGeometry } from 'three'
import type { Daylight } from './daylight'
import { applySurfaceWeather } from './surface-weather'

/** Seconds to wet through, and to dry. */
const WET_S = 6
const DRY_S = 40
/** The wet sky's light at its brightest (midday rain), and how much of the ambient it replaces. */
const WET_SKY = 0.4
const AMBIENT_REPLACED = 0.6

/** A grey dome, brighter overhead, dark below the horizon: an overcast sky over the street. */
function overcastDome(): Scene {
  const scene = new Scene()
  const geo = new SphereGeometry(10, 32, 16)
  const colours: number[] = []
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 10
    const l = y > 0 ? 0.62 + 0.38 * y : 0.18 + 0.44 * (1 + y) ** 6
    colours.push(l, l, l * 1.03)
  }
  geo.setAttribute('color', new (pos.constructor as typeof import('three').BufferAttribute)(new Float32Array(colours), 3))
  scene.add(new Mesh(geo, new MeshBasicMaterial({ vertexColors: true, side: BackSide })))
  return scene
}

export function SurfaceWeather({ daylight }: { daylight: Daylight }) {
  const { gl, scene } = useThree()
  const env = useMemo(() => {
    const pmrem = new PMREMGenerator(gl)
    const dome = overcastDome()
    const target = pmrem.fromScene(dome, 0)
    pmrem.dispose()
    return target
  }, [gl])
  useEffect(() => {
    scene.environment = env.texture
    scene.environmentIntensity = 0
    return () => {
      scene.environment = null
      env.dispose()
    }
  }, [env, scene])

  const ambient = useRef<AmbientLight>(null)
  const wet = useRef(daylight.weather === 'rain' ? 1 : 0)
  const tint = useMemo(() => new Color(), [])
  const live = useRef(daylight)
  live.current = daylight
  useFrame((_, dt) => {
    const d = live.current
    const raining = d.weather === 'rain'
    const step = Math.min(dt, 0.1) / (raining ? WET_S : DRY_S)
    wet.current = raining ? Math.min(1, wet.current + step) : Math.max(0, wet.current - step)
    tint.set(d.groundTint)
    applySurfaceWeather(wet.current, tint)
    scene.environmentIntensity = WET_SKY * wet.current * (1 - d.night * 0.85)
    if (ambient.current) ambient.current.intensity = d.ambientIntensity * (1 - AMBIENT_REPLACED * wet.current)
  })
  if (import.meta.env.DEV) (window as unknown as { surfaceWeather: object }).surfaceWeather = { wet }
  return <ambientLight ref={ambient} color={daylight.ambientColor} intensity={daylight.ambientIntensity} />
}
