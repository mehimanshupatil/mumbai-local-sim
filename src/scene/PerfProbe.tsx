/**
 * Measures the scene for the performance stats (`perf-stats.ts`): stats-gl's
 * FPS, CPU and GPU graphs, and each frame's draw calls and triangles summed
 * over every render in it, since the shadow pass and the effects render too
 * and three's counters otherwise keep only the last.
 */
import { useEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { StatsGl } from '@react-three/drei'
import { frameInfo, SLOW_FRAME_MS, SLOW_WINDOW_MS } from './perf-stats'

export function PerfProbe() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    gl.info.autoReset = false
    gl.info.reset()
    return () => {
      gl.info.autoReset = true
    }
  }, [gl])

  useFrame((_, delta) => {
    // Runs before this frame's renders: what the counters hold is the whole last frame.
    const { render, memory, programs } = gl.info
    frameInfo.calls = render.calls
    frameInfo.triangles = render.triangles
    frameInfo.geometries = memory.geometries
    frameInfo.textures = memory.textures
    frameInfo.programs = programs?.length ?? 0
    frameInfo.frames++
    gl.info.reset()
    const now = performance.now()
    if (delta * 1000 >= SLOW_FRAME_MS && document.visibilityState === 'visible') frameInfo.slow.push(now)
    while (frameInfo.slow.length && frameInfo.slow[0] < now - SLOW_WINDOW_MS) frameInfo.slow.shift()
  })

  return <StatsGl className="pointer-events-none fixed left-1/2 bottom-3 z-20 flex -translate-x-1/2 gap-1" trackGPU />
}
