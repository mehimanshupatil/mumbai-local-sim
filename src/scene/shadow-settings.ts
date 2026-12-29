/**
 * Whether the sun casts shadows (#234), as the visitor set it: on by default,
 * off on a phone or tablet, where the shadow pass costs too much of the frame.
 * Remembered between visits.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { IS_COARSE_POINTER } from './config'

interface ShadowSettings {
  shadows: boolean
  setShadows: (on: boolean) => void
}

export const useShadowSettings = create<ShadowSettings>()(
  persist((set) => ({ shadows: !IS_COARSE_POINTER, setShadows: (shadows) => set({ shadows }) }), {
    name: 'mumbai-local-sim:shadows',
  }),
)
