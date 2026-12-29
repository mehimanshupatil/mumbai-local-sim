import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useInterval, useTimeout } from '@mantine/hooks'
import { inFlight, loading, totalOwed } from './progress'

/** The first visit's screen lifts this long after the ground is drawn, downloads or not. */
const READY_GRACE_MS = 3000
/** After a jump, the pill waits this long for the camera to arrive and the near pieces to be asked for. */
const ARRIVE_MIN_MS = 2500
/** The camera has nearly arrived by then (CameraRig eases in): only from here is what is owed the place's. */
const MEASURE_FROM_MS = 1000
/** Nothing owed for this long: the place is built. */
const SETTLED_MS = 800
/** The pill gives up after this, whatever is still owed. */
const ARRIVE_MAX_MS = 30000
const FADE_MS = 400

/**
 * What is still loading (#225): on a first visit, a screen in the look of a
 * Station's name board until the ground and the line are drawn, with the
 * downloads' progress; after a jump to a Station or a train, a small board
 * saying how much of the place round it is still being built, until it is.
 */
export function LoadingOverlay() {
  const s = useSyncExternalStore(loading.subscribe, loading.snapshot)
  const [now, setNow] = useState(() => performance.now())
  // Ticks while anything shows, for the grace and settle timers.
  const [screenGone, setScreenGone] = useState(false)
  const [pillDone, setPillDone] = useState<number>(0)
  const readyAt = useRef<number | null>(null)
  const clearSince = useRef<number | null>(null)
  // After a jump: the most owed at once, and how far along the bar has got (never back).
  const peak = useRef({ seq: 0, owed: 0, done: 0 })
  // Downloads' progress only moves forward, though new ones start as the scene asks.
  const shown = useRef(0)

  if (s.ready && readyAt.current === null) readyAt.current = now
  const screenUp = !s.ready || (inFlight(s) > 0 && now - (readyAt.current ?? now) < READY_GRACE_MS)

  const owed = totalOwed(s) + inFlight(s)
  const arrival = s.arrival
  if (arrival && peak.current.seq !== arrival.seq) peak.current = { seq: arrival.seq, owed: 0, done: 0 }
  const since = arrival ? now - arrival.at : Infinity
  if (arrival && !arrival.flying && since >= MEASURE_FROM_MS) peak.current.owed = Math.max(peak.current.owed, owed)
  const settled = owed === 0 ? (clearSince.current ??= now) : (clearSince.current = null)
  const pillUp =
    !screenUp &&
    arrival !== null &&
    // Somewhere already built shows nothing.
    (arrival.flying || (since < MEASURE_FROM_MS ? owed > 0 : peak.current.owed > 0)) &&
    pillDone !== arrival.seq &&
    since < (arrival.maxMs ?? ARRIVE_MAX_MS) &&
    (arrival.flying || !(since > ARRIVE_MIN_MS && settled !== null && now - settled > SETTLED_MS))

  const tick = useInterval(() => setNow(performance.now()), 200)
  useEffect(() => {
    if (screenUp || pillUp) tick.start()
    else tick.stop()
    // Keyed on the state alone: the hook's controls are not promised to keep their identity.
  }, [screenUp, pillUp])
  const fade = useTimeout(() => setScreenGone(true), FADE_MS)
  useEffect(() => {
    if (!screenUp) fade.start()
    return fade.clear
  }, [screenUp])
  useEffect(() => {
    if (arrival && !arrival.flying && !pillUp && since >= ARRIVE_MIN_MS) setPillDone(arrival.seq)
  }, [arrival, pillUp, since])

  const fraction = s.started ? s.finished / s.started : 0
  shown.current = Math.max(shown.current, Math.min(0.95, fraction), s.ready ? 0.9 : 0)
  if (peak.current.owed) peak.current.done = Math.max(peak.current.done, 1 - owed / peak.current.owed)
  const nearDone = peak.current.done

  return (
    <>
      {!screenGone && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 z-30 flex items-center justify-center bg-night transition-opacity motion-reduce:transition-none"
          style={{ opacity: screenUp ? 1 : 0, transitionDuration: `${FADE_MS}ms`, pointerEvents: screenUp ? 'auto' : 'none' }}
        >
          <div className="w-[min(22rem,86vw)] overflow-hidden rounded-board bg-sign text-sign-ink shadow-board">
            <div className="px-5 pt-4 pb-3">
              <div className="text-sub leading-tight font-extrabold tracking-wide uppercase">Mumbai Local</div>
              <div lang="mr" className="text-row leading-tight font-semibold">
                मुंबई लोकल · पश्चिम मार्ग
              </div>
            </div>
            <div className="bg-board px-5 py-3 font-mono text-led">
              <div className="flex justify-between text-row tabular-nums">
                <span>{s.ready ? 'Laying the line' : 'Loading the city'}</span>
                <span>{Math.round(shown.current * 100)}%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-led/20">
                <div className="h-full origin-left rounded-full bg-led transition-transform duration-300 ease-out motion-reduce:transition-none" style={{ transform: `scaleX(${shown.current})` }} />
              </div>
            </div>
          </div>
        </div>
      )}
      {pillUp && arrival && (
        <div role="status" aria-live="polite" className="pointer-events-none absolute bottom-6 left-1/2 z-20 -translate-x-1/2">
          <div className="flex items-center gap-3 rounded-board bg-board px-4 py-2 font-mono text-row text-led shadow-board tabular-nums">
            <span>Loading {arrival.label}</span>
            <div className="h-1 w-24 overflow-hidden rounded-full bg-led/20">
              {peak.current.owed && !arrival.flying ? (
                <div className="h-full origin-left rounded-full bg-led transition-transform duration-300 ease-out motion-reduce:transition-none" style={{ transform: `scaleX(${Math.max(0.05, nearDone)})` }} />
              ) : (
                <div className="boot-slide h-full w-1/3 rounded-full bg-led" />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
