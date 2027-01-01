/**
 * The performance stats overlay: whether it is on (a settings switch,
 * remembered), and what the scene measured each frame for it to show.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const usePerfStats = create<{ on: boolean; setOn: (on: boolean) => void }>()(
  persist((set) => ({ on: false, setOn: (on) => set({ on }) }), { name: 'mumbai-local-sim:perf-stats' }),
)

/** A frame this long or longer is a dropped frame (under 20 fps). */
export const SLOW_FRAME_MS = 50
/** How far back the slow frames are counted. */
export const SLOW_WINDOW_MS = 10_000

/** Filled by `PerfProbe` inside the canvas, read by `PerfPanel` outside it. */
export const frameInfo = {
  /** Draw calls and triangles of the last whole frame: every render in it, shadow pass and effects included. */
  calls: 0,
  triangles: 0,
  geometries: 0,
  textures: 0,
  programs: 0,
  /** Frames drawn, and of them how many redrew the sun's shadow maps (Sun.tsx counts those). */
  frames: 0,
  shadowPasses: 0,
  /** The pixel ratio the canvas draws at now (AdaptiveResolution), 0 until it first moves. */
  dpr: 0,
  /** When each slow frame ended, newest last, within `SLOW_WINDOW_MS`. */
  slow: [] as number[],
}
