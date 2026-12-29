import { type CSSProperties, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { useHotkeys, useWindowEvent } from '@mantine/hooks'
import { loading } from '../loading/progress'
import { TOUR_STEPS, useTour } from './tour-state'

/** After the loading board lifts, so the first step isn't under it. */
const START_AFTER_MS = 1500
const GAP = 12
const CARD_W = 288
/** About the card's height, to see where it fits. */
const CARD_H = 180

/**
 * The tour (#236): a ring round one control at a time and a card beside it
 * saying what it does, Skip and Next. Starts by itself on a first visit once
 * the scene is drawn.
 */
export function Tour() {
  const { seen, step, start, next, end } = useTour()
  const ready = useSyncExternalStore(loading.subscribe, () => loading.snapshot().ready)
  useEffect(() => {
    if (seen || !ready) return
    const id = setTimeout(start, START_AFTER_MS)
    return () => clearTimeout(id)
  }, [seen, ready, start])

  const [rect, setRect] = useState<DOMRect | null>(null)
  const [tick, setTick] = useState(0)
  useWindowEvent('resize', () => setTick((n) => n + 1))
  const current = step === null ? null : TOUR_STEPS[step]
  useLayoutEffect(() => {
    if (!current) return
    const el = document.querySelector(`[data-tour="${current.target}"]`)
    // A control not on screen (folded away on a phone) is skipped.
    if (!el) return next()
    setRect(el.getBoundingClientRect())
  }, [current, tick, next])
  useHotkeys([['Escape', () => step !== null && end()]])

  if (!current || !rect || step === null) return null
  // Below the control, else above, else (a tall panel) beside it.
  const W = window.innerWidth, H = window.innerHeight
  const fit = (x: number) => Math.min(Math.max(GAP, x), W - CARD_W - GAP)
  const place: CSSProperties =
    rect.bottom + GAP + CARD_H < H
      ? { left: fit(rect.left), top: rect.bottom + GAP }
      : rect.top - GAP - CARD_H > 0
        ? { left: fit(rect.left), bottom: H - rect.top + GAP }
        : { left: rect.right + GAP + CARD_W < W ? rect.right + GAP : fit(rect.left - GAP - CARD_W), top: Math.min(rect.top + GAP, H - CARD_H - GAP) }
  const last = step === TOUR_STEPS.length - 1
  return (
    <div className="pointer-events-none fixed inset-0 z-50 font-sans">
      <div
        aria-hidden
        className="absolute rounded-board ring-4 ring-sign shadow-[0_0_0_9999px_rgb(0_0_0/0.35)] transition-[left,top,width,height] duration-200 ease-(--ease-out-strong) motion-reduce:transition-none"
        style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }}
      />
      <div
        key={step}
        role="dialog"
        aria-label={`Tour: ${current.title}`}
        className="pointer-events-auto absolute rounded-board bg-surface p-4 text-ink shadow-pop ring-1 ring-line transition-[opacity,translate] duration-200 ease-(--ease-out-strong) starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
        style={{ width: CARD_W, ...place }}
      >
        <div className="text-caption font-semibold text-muted tabular-nums">
          {step + 1} of {TOUR_STEPS.length}
        </div>
        <h2 className="mt-0.5 text-sub font-extrabold">{current.title}</h2>
        <p className="mt-1 text-body text-muted">{current.text}</p>
        <div className="mt-3 flex justify-end gap-2">
          {!last && (
            <button type="button" onClick={end} className="focus-ring press h-9 rounded-key px-3 text-row font-semibold text-muted hover:text-ink">
              Skip
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={next}
            className="focus-ring press h-9 rounded-key bg-ink px-4 text-row font-bold text-surface"
          >
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  )
}
