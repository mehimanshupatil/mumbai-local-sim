/**
 * The stations seen from afar at night: a glow every GLOW_STEP_M round each
 * platform's outline, at its roof's tubes' height, a few pixels across however
 * far, as the street lamps are (StreetLightMeshes.ts' glow). Up close the
 * platform kit's own tubes light the platforms (tube-light.ts); from the
 * landing view, where no Station's kit is built, these points show where each
 * one is, the brightest strips along the line. Off by day.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, PerspectiveCamera, Points, MathUtils } from 'three'
import type { Heightfield } from './heightfield'
import { PLATFORM_H } from './StationDressing'
import type { PlatformOutline } from './railway-context'
import { glowMaterial } from './StreetLightMeshes'

/** One glow this often round a platform's outline. */
const GLOW_STEP_M = 12
/** Its height over the platform: the roof's tubes. */
const GLOW_Y_M = 3.8
/** Its size up close, metres. */
const GLOW_M = 3
/** Nearer than this the glows fade out: the platform kit's own tubes light the Station there (it is built within 1.4 km). */
const FADE_NEAR_M = 1200
/** The tubes' cool white, brighter than a street lamp: a Station is the brightest place on its street. */
const TUBE_WHITE = new Color(1.1, 1.2, 1.3)

export function StationGlow({ platforms, heightfield, night }: { platforms: PlatformOutline[]; heightfield: Heightfield; night: number }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const points = useMemo(() => {
    const at: number[] = []
    for (const { ring } of platforms)
      for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i]
        const [bx, bz] = ring[(i + 1) % ring.length]
        const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / GLOW_STEP_M))
        for (let k = 0; k < n; k++) {
          const x = ax + ((bx - ax) * k) / n
          const z = az + ((bz - az) * k) / n
          at.push(x, heightfield.railY(x, z) + PLATFORM_H + GLOW_Y_M, z)
        }
      }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
    g.setAttribute('size', new BufferAttribute(new Float32Array(at.length / 3).fill(GLOW_M), 1))
    const p = new Points(g, glowMaterial(TUBE_WHITE, 3, 1, FADE_NEAR_M))
    p.frustumCulled = false
    p.renderOrder = 2
    return p
  }, [platforms, heightfield])
  useEffect(
    () => () => {
      points.geometry.dispose()
      ;(points.material as { dispose(): void }).dispose()
    },
    [points],
  )
  useFrame(() => {
    const on = MathUtils.clamp((night - 0.03) / 0.3, 0, 1)
    points.visible = on > 0
    const u = (points.material as unknown as { uniforms: Record<string, { value: number }> }).uniforms
    u.uNight.value = on
    const fov = camera instanceof PerspectiveCamera ? camera.fov : 50
    u.uScale.value = gl.domElement.height / (2 * Math.tan((fov * Math.PI) / 360))
  })
  return <primitive object={points} />
}
