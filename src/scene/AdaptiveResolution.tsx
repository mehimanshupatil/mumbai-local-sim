/**
 * Dynamic resolution: the canvas draws at the screen's own pixel ratio (up to
 * 2) while the frame rate keeps up, and lowers it, a step at a time down to 1,
 * while it does not, as games do. The scene's cost is mostly its pixels: in
 * the cab looking up the line a render took 44 ms at 2x and 22 ms at 1x on an
 * M5, so a retina screen running under 40 fps gets its frames back at the
 * price of a softer image, and sharp again once it runs smooth. drei's
 * PerformanceMonitor measures (10 samples of 250 ms) and decides: down when
 * most are under the lower bound, up only when most reach the upper one, so
 * a frame rate between them holds the ratio where it is.
 *
 * Off unless the visitor turns it on (the settings' Faster, softer image): at
 * 1x on a retina screen the track and everything fine read blurry, and on a
 * machine that never reaches 60 fps it never came back sharp.
 */
import { PerformanceMonitor } from '@react-three/drei'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { frameInfo } from './perf-stats'

/** The most the canvas draws at: the screen's own ratio, up to 2. */
export const maxDpr = () => Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2)

export const useResolutionSettings = create<{ adaptive: boolean; setAdaptive: (on: boolean) => void }>()(
  persist((set) => ({ adaptive: false, setAdaptive: (adaptive) => set({ adaptive }) }), { name: 'mumbai-local-sim:adaptive-resolution' }),
)

/** How far one decision moves between 1 and the screen's ratio: 2x to 1x takes four, about 10 s. */
const STEP = 0.25

/** The pixel ratio for a monitor factor, 0 (1x) to 1 (the screen's own), in quarter steps. */
export function dprFor(factor: number, max = maxDpr()): number {
  return Math.max(1, Math.round((1 + (max - 1) * factor) * 4) / 4)
}

export function AdaptiveResolution({ onDpr }: { onDpr: (dpr: number) => void }) {
  // onIncline and onDecline, not onChange: the monitor keeps the factor it
  // last reported in a variable its every render resets to 0, and each new
  // ratio renders it again, so the step down to 0 (1x) was never reported.
  const apply = ({ factor }: { factor: number }) => {
    const dpr = dprFor(factor)
    frameInfo.dpr = dpr
    onDpr(dpr)
  }
  return <PerformanceMonitor factor={1} step={STEP} onIncline={apply} onDecline={apply} />
}
