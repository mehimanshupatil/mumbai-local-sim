/**
 * `window.benchFrame` — a DEV-only affordance (or `?bench`, bench-mode.ts) for timing whole frames in a
 * frozen view (#336), driven by `scripts/bench-views.ts`.
 *
 * Watching the frame rate while a train runs measures a different view every
 * second: the same cab ride read 25 to 68 ms from run to run. Here the caller
 * freezes the view (clock stopped, camera parked), and each timed frame is one
 * `advance()` — every useFrame, the effects, the render — followed by a
 * one-pixel read-back, which waits for the GPU to finish it.
 *
 * The sun's shadow map is redrawn on every timed frame: Sun.tsx redraws it
 * only when the camera, sun or sim time moves, and riding a train moves the
 * camera every frame.
 */
import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { inFlight, loading, totalOwed } from '../loading/progress'
import { benchHooks } from './bench-mode'

export type BenchResult = {
  /** Median frame time, ms. */
  median: number
  /** 90th percentile frame time, ms. */
  p90: number
  /** Median time to hand the frame to the GPU (every useFrame, and the draw calls issued), ms: the rest is waiting for it to draw. */
  cpu: number
  /** Every timed frame, ms, in order. */
  frames: number[]
  /** Draw calls and triangles of the last timed frame, shadow pass included. */
  calls: number
  triangles: number
  /** The drawing buffer, device pixels. */
  width: number
  height: number
}

declare global {
  interface Window {
    benchFrame?: (frames?: number) => BenchResult
    /** Whether the view has nothing left to download or build near the camera. */
    benchSettled?: () => boolean
    /** Stop drawing (true) or draw every frame again (false): a comparison holds the page it is not timing, so the two don't share the GPU. */
    benchHold?: (hold: boolean) => void
  }
}

export function DevBench() {
  const get = useThree((s) => s.get)
  useEffect(() => {
    if (!benchHooks) return
    window.benchSettled = () => {
      const snap = loading.snapshot()
      return snap.ready && totalOwed(snap) === 0 && inFlight(snap) === 0
    }
    window.benchHold = (hold) => get().setFrameloop(hold ? 'never' : 'always')
    window.benchFrame = (frames = 15) => {
      const st = get()
      const { gl } = st
      const before = st.frameloop
      st.setFrameloop('never')
      const pixel = new Uint8Array(4)
      const ctx = gl.getContext()
      const times: number[] = []
      const cpu: number[] = []
      const autoReset = gl.info.autoReset
      gl.info.autoReset = false
      try {
        // One untimed frame first: anything the view still had to build or compile lands here.
        for (let i = 0; i <= frames; i++) {
          gl.info.reset()
          gl.shadowMap.needsUpdate = true
          const t0 = performance.now()
          st.advance(t0)
          const t1 = performance.now()
          ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel)
          if (i > 0) {
            times.push(performance.now() - t0)
            cpu.push(t1 - t0)
          }
        }
      } finally {
        gl.info.autoReset = autoReset
        st.setFrameloop(before)
      }
      const order = times.map((t) => +t.toFixed(1))
      const at = (xs: number[], q: number) => {
        const s = [...xs].sort((a, b) => a - b)
        return +s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(1)
      }
      return {
        median: at(times, 0.5),
        p90: at(times, 0.9),
        cpu: at(cpu, 0.5),
        frames: order,
        calls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        width: ctx.drawingBufferWidth,
        height: ctx.drawingBufferHeight,
      }
    }
    return () => {
      delete window.benchFrame
      delete window.benchSettled
      delete window.benchHold
    }
  }, [get])
  return null
}
