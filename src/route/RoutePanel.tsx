/**
 * Live route board: the whole Western line as one vertical strip, with every
 * running service on it as a marker, styled as a station's route board.
 *
 * The 3D scene can only ever show one part of a 124 km corridor at a time, so
 * nothing in the app showed the *operation* — how many trains are out, where
 * they bunch, how up and down services interleave. This is that view, and it
 * doubles as navigation: choose a station or a train to fly the camera there.
 *
 * Reads the sim directly, like StationCard does. Nothing here touches the 3D
 * layer; trainStates is pure, so polling it is just arithmetic.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useInterval } from '@mantine/hooks'
import { CaretLeftIcon, PathIcon } from '@phosphor-icons/react'
import { network, type Focus } from '../app-data'
import { dayTimetables } from '../scene/day-timetables'
import { isNarrowViewport, useIsNarrow } from '../viewport'
import { simClock } from '../scene/sim-clock'
import { trainStates } from '../sim/simulate'
import type { ServiceType } from '../sim/types'

/** Refresh rate. Fast enough to read as motion, far below the frame rate. */
const REFRESH_MS = 250
/** Percent of the strip left empty above the first station and below the last. */
const END_PAD = 2

const SERVICE_NAME: Record<ServiceType, string> = { slow: 'Slow', fast: 'Fast', ac: 'AC', express: 'Express' }
/** Whole class names per service, so Tailwind finds them. A dwelling train is hollow. */
const MARKER: Record<ServiceType, { moving: string; dwelling: string }> = {
  slow: { moving: 'bg-slow', dwelling: 'bg-surface shadow-[inset_0_0_0_2px_var(--slow)]' },
  fast: { moving: 'bg-fast', dwelling: 'bg-surface shadow-[inset_0_0_0_2px_var(--fast)]' },
  ac: { moving: 'bg-ac', dwelling: 'bg-surface shadow-[inset_0_0_0_2px_var(--ac)]' },
  express: { moving: 'bg-express', dwelling: 'bg-surface shadow-[inset_0_0_0_2px_var(--express)]' },
}

interface Marker {
  id: string
  serviceType: ServiceType
  direction: 'up' | 'down'
  /** 0 = Churchgate … 100 = Dahanu Road, as a percentage down the strip. */
  pct: number
  dwelling: boolean
}

/**
 * Schematic spacing, not distance: stations sit at even intervals down the
 * strip the way a printed line diagram draws them. Scaled by chainage, half
 * the line's 37 stations pile into the first quarter of the strip. Trains
 * interpolate within whichever station gap they're in, so a marker still
 * moves smoothly and still sits between the right two stations.
 */
const stationPct = (i: number) => END_PAD + (i / (network.stations.length - 1)) * (100 - 2 * END_PAD)

function pctOf(chainageM: number): number {
  const stations = network.stations
  if (chainageM <= stations[0].chainageM) return stationPct(0)
  for (let i = 1; i < stations.length; i++) {
    if (chainageM > stations[i].chainageM) continue
    const span = stations[i].chainageM - stations[i - 1].chainageM || 1
    const t = (chainageM - stations[i - 1].chainageM) / span
    return stationPct(i - 1) + t * (stationPct(i) - stationPct(i - 1))
  }
  return stationPct(stations.length - 1)
}

const readMarkers = (): Marker[] =>
  trainStates(dayTimetables(), simClock.t)
    .filter((s) => !s.parkedYardId)
    .map((s) => ({
      id: s.id,
      serviceType: s.serviceType,
      direction: s.direction,
      pct: pctOf(s.chainageM),
      dwelling: s.dwelling,
    }))

const panelTop = 'top-below-header narrow:top-below-header-narrow'

export function RoutePanel({ focus, onFocus }: { focus: Focus; onFocus: (f: Focus) => void }) {
  /**
   * Open by default on a desktop, closed on a phone. The board is a second
   * view of what the scene already shows, and at 393px it covers most of the
   * scene — landing on a train simulator whose trains are behind a panel is
   * the wrong first impression, and the panel is one tap away.
   */
  const [open, setOpen] = useState(() => !isNarrowViewport())
  const [markers, setMarkers] = useState<Marker[]>(readMarkers)
  const narrow = useIsNarrow()
  const focusedRef = useRef<HTMLButtonElement>(null)
  useInterval(() => open && setMarkers(readMarkers()), REFRESH_MS, { autoInvoke: true })

  // Choosing a station elsewhere (in the scene, say) should not leave its row
  // scrolled out of sight in a board too short to show the whole line.
  const focusedStation = focus.mode === 'station' ? focus.stationId : null
  const focusedTrain = focus.mode === 'follow' ? focus.trainId : null
  useEffect(() => {
    focusedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [focusedStation, open])

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-tour="route"
        className={`focus-ring press pointer-events-auto absolute left-3 z-10 flex h-10 items-center gap-2 rounded-board bg-sign px-3 font-sans text-row font-extrabold tracking-wide text-sign-ink uppercase shadow-board pointer-coarse:h-12 pointer-coarse:px-4 ${panelTop}`}
      >
        <PathIcon aria-hidden className="text-icon" />
        Route <span className="font-semibold tabular-nums">{markers.length}</span>
      </button>
    )
  }

  /** On a phone the board covers the scene, so choosing something closes it:
   * the point of the choice is to look at what was chosen. */
  const select = (f: Focus) => {
    onFocus(f)
    if (narrow) setOpen(false)
  }

  return (
    <aside
      aria-label="Route"
      data-tour="route"
      className={`pointer-events-auto absolute bottom-3 left-3 z-10 flex w-[268px] flex-col overflow-hidden rounded-board bg-surface font-sans text-ink shadow-board ring-1 ring-line transition-[opacity,translate] duration-200 ease-(--ease-out-strong) starting:-translate-x-3 starting:opacity-0 motion-reduce:transition-none narrow:w-[calc(100%-24px)] ${panelTop}`}
    >
      <header className="flex items-center gap-2 bg-sign py-2 pr-1.5 pl-3 text-sign-ink">
        <h2 className="text-row font-extrabold tracking-wide uppercase">Route</h2>
        <span className="text-label font-semibold tabular-nums">{markers.length} trains running</span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Hide route"
          className="focus-ring press ml-auto grid size-7 place-items-center rounded-key hover:bg-black/10 pointer-coarse:size-10"
        >
          <CaretLeftIcon aria-hidden className="text-icon-sm" />
        </button>
      </header>
      {/* Laid out at a fixed pitch per station, scrolling when the panel is
          shorter than that: positioned purely as a percentage of the panel, 37
          rows squeezed into a short window and the names overlapped. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-color:var(--line)_transparent] [scrollbar-width:thin]">
        <div
          className="relative mx-2 my-2 h-[calc(var(--rows)*28px)] pointer-coarse:h-[calc(var(--rows)*40px)]"
          style={{ '--rows': network.stations.length } as CSSProperties}
        >
          <span aria-hidden className="absolute top-[2%] bottom-[2%] left-[21px] w-[6px] bg-ink" />
          {network.stations.map((s, i) => {
            const on = focusedStation === s.id
            return (
              <button
                key={s.id}
                type="button"
                ref={on ? focusedRef : undefined}
                aria-current={on ? 'location' : undefined}
                onClick={() => select({ mode: 'station', stationId: s.id })}
                style={{ top: `${stationPct(i)}%` }}
                className="focus-ring group absolute inset-x-0 flex -translate-y-1/2 items-center gap-[22px] rounded-key py-0.5 pl-4 text-left hover:bg-surface-2 aria-[current]:bg-sign aria-[current]:text-sign-ink pointer-coarse:py-2"
              >
                <span
                  aria-hidden
                  className={`shrink-0 rounded-full border-[3px] border-ink bg-surface group-aria-[current]:border-sign-ink ${s.fastHalt ? 'size-4' : 'ml-0.5 size-3'}`}
                />
                <span className={`min-w-0 truncate text-row ${s.fastHalt ? 'font-bold tracking-wide uppercase' : 'font-medium'}`}>
                  {s.name}
                </span>
                {s.fastHalt && (
                  <span lang="mr" className="ml-auto shrink-0 pr-2 text-caption whitespace-nowrap text-muted group-aria-[current]:text-sign-ink">
                    {s.nameMr}
                  </span>
                )}
              </button>
            )
          })}
          {markers.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => select({ mode: 'follow', trainId: m.id })}
              aria-label={`${SERVICE_NAME[m.serviceType]} train ${m.id}, ${m.direction === 'up' ? 'up to Churchgate' : 'down from Churchgate'}${m.dwelling ? ', at a platform' : ''}`}
              title={`${m.id} · ${SERVICE_NAME[m.serviceType]} ${m.direction === 'up' ? '↑ Churchgate' : '↓ Dahanu'}`}
              style={{ top: `${m.pct}%` }}
              className={`focus-ring absolute h-3 w-2 -translate-y-1/2 rounded-[2px] ring-1 ring-surface transition-[top,scale] duration-250 ease-linear hover:scale-150 motion-reduce:transition-none pointer-coarse:h-4 pointer-coarse:w-3 ${m.direction === 'up' ? 'left-[6px]' : 'left-[36px]'} ${m.dwelling ? MARKER[m.serviceType].dwelling : MARKER[m.serviceType].moving} ${focusedTrain === m.id ? 'outline-2 outline-offset-2 outline-ink' : ''}`}
            />
          ))}
        </div>
      </div>
    </aside>
  )
}
