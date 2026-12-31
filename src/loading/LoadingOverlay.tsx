import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useInterval, useTimeout } from '@mantine/hooks'
import { inFlight, loading, totalOwed } from './progress'
import network from '../data/western.json'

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

/** The strip map's Stations, Churchgate to Virar, placed by chainage; names shown at the fast halts. */
/** The coach's width on the strip (h-4 of a 600 × 107 render): it starts with its tail at Churchgate, then its nose leads the progress. */
const COACH_W_PX = 84
const STRIP = (() => {
  const all = network.stations
  const stations = all.slice(0, all.findIndex((s) => s.id === 'virar') + 1)
  const last = stations[stations.length - 1].chainageM
  return stations.map((s) => ({ id: s.id, name: s.name, nameMr: s.nameMr, at: s.chainageM / last, major: s.fastHalt }))
})()

/**
 * What is still loading (#225): on a first visit, the Western line as a strip
 * map over the sim at sunset, our coach running down it with the downloads'
 * progress, until the ground and the line are drawn (#268); after a jump to
 * a Station or a train, a small board saying how much of the place round it
 * is still being built, until it is.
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
          className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-8 overflow-hidden bg-night px-6 text-ink transition-opacity motion-reduce:transition-none"
          style={{ opacity: screenUp ? 1 : 0, transitionDuration: `${FADE_MS}ms`, pointerEvents: screenUp ? 'auto' : 'none' }}
        >
          <BootBackdrop />
          <div className="relative rounded-board bg-sign px-4 py-2 text-sign-ink shadow-board">
            <span className="text-sub font-extrabold tracking-wide uppercase">Mumbai Local</span>
            <span lang="mr" className="ml-3 text-row font-semibold">
              मुंबई लोकल · पश्चिम मार्ग
            </span>
          </div>
          <StripBoard fraction={shown.current} words={s.ready ? 'Laying the line' : 'Loading the city'} />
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

/** Behind the first visit's board: the sim itself at sunset over Bandra (`public/loading/sunset.webp`, a shot of our own scene), shaded toward the theme. index.html draws the same. */
function BootBackdrop() {
  return (
    <>
      <img src="/loading/sunset.webp" alt="" className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-white/10 to-surface-2/70 dark:from-night/10 dark:via-night/35 dark:to-night/85" />
    </>
  )
}

/**
 * The first visit's progress as the Western line from Churchgate to Virar, our
 * own coach (`public/loading/coach-side.webp`, a render of `pnpm bake:coach`'s
 * cab coach) running down it as far as the loading has got, never back.
 */
function StripBoard({ fraction, words }: { fraction: number; words: string }) {
  const here = STRIP.reduce((b, st) => (st.at <= fraction ? st : b), STRIP[0])
  return (
    <div className="relative w-[min(64rem,94vw)] rounded-board bg-surface/95 px-8 pt-6 pb-10 shadow-pop dark:bg-board/90 narrow:px-4 narrow:pb-6">
      <div className="mb-8 flex items-baseline justify-between">
        <div>
          <div className="text-caption font-semibold tracking-wider text-muted uppercase dark:text-led/60">Now at</div>
          <div className="text-title font-extrabold dark:font-dot dark:text-led dark:[text-shadow:var(--text-shadow-led)]">{here.name}</div>
          <div lang="mr" className="text-row text-muted dark:text-led/70">
            {here.nameMr}
          </div>
        </div>
        <div className="text-right text-row text-muted tabular-nums dark:text-led/70">
          <div>{words}</div>
          <div className="text-lead font-bold text-ink dark:font-dot dark:text-led">{Math.round(fraction * 100)}%</div>
        </div>
      </div>
      <div className="relative h-10">
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line dark:bg-led/20" />
        <div className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-slow transition-[width] duration-300 ease-out motion-reduce:transition-none dark:bg-led" style={{ width: `${fraction * 100}%` }} />
        {STRIP.map((st) => {
          const passed = st.at <= fraction
          return (
            <div key={st.id} className={`absolute top-1/2 ${st.major ? '' : 'narrow:hidden'}`} style={{ left: `${st.at * 100}%` }}>
              <div className={`-translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${st.major ? 'size-3.5' : 'size-2.5'} ${passed ? 'border-slow bg-slow dark:border-led dark:bg-led' : 'border-line bg-surface dark:border-led/30 dark:bg-board'}`} />
              {st.major && (
                <div className={`absolute top-4 left-0 origin-top-left rotate-45 text-caption whitespace-nowrap narrow:hidden ${passed ? 'font-semibold text-ink dark:text-led' : 'text-muted dark:text-led/40'}`}>{st.name}</div>
              )}
            </div>
          )
        })}
        <div className="absolute bottom-1/2 -translate-x-full transition-[left] duration-300 ease-out motion-reduce:transition-none" style={{ left: `max(${fraction * 100}%, ${COACH_W_PX}px)` }}>
          <img src="/loading/coach-side.webp" alt="" className="h-4 max-w-none translate-x-1.5 drop-shadow-[0_2px_2px_rgb(0_0_0/0.3)]" />
        </div>
      </div>
    </div>
  )
}
