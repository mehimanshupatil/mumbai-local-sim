/**
 * The first visit's tour of the controls (#236): which step is showing, and
 * whether this visitor has seen it, remembered between visits. The controls
 * card starts it again.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** Each step points at the control marked `data-tour={target}`. */
export const TOUR_STEPS = [
  { target: 'clock', title: 'Time of day', text: 'Tap the clock to set the time: dawn, midday, sunset or night. The trains running are that hour’s.' },
  { target: 'speed', title: 'Speed', text: 'Pause, or run the day at 1×, 10× or 60×. IST jumps back to Mumbai’s time now.' },
  { target: 'search', title: 'Go anywhere', text: 'Search for a station or a train, or press /. Pick a train to ride along with it.' },
  { target: 'route', title: 'The route', text: 'Every station from Churchgate to Dahanu Road, with the trains between them. Tap one to go there.' },
  { target: 'settings', title: 'Settings', text: 'Weather, sound, shadows, light or dark, and the frame rate.' },
  { target: 'help', title: 'Controls', text: 'Every control and key is here, and this tour again. Drag to look around, scroll or pinch to zoom.' },
] as const

interface TourState {
  seen: boolean
  /** The step showing, or null. */
  step: number | null
  start: () => void
  next: () => void
  end: () => void
}

export const useTour = create<TourState>()(
  persist(
    (set, get) => ({
      seen: false,
      step: null,
      start: () => set({ step: 0 }),
      next: () => {
        const step = get().step
        if (step === null) return
        set(step + 1 < TOUR_STEPS.length ? { step: step + 1 } : { step: null, seen: true })
      },
      end: () => set({ step: null, seen: true }),
    }),
    { name: 'mumbai-local-sim:tour', partialize: (s) => ({ seen: s.seen }) },
  ),
)
