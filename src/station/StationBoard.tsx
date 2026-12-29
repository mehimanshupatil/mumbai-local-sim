/**
 * Station board: the station's yellow name board over an LED departure board,
 * the next trains each way, split by direction like a WR platform indicator
 * (each platform serves one). A row whose train is already out on the line
 * is a button that follows it; one still waiting to start its run is not,
 * since there is no train yet to follow.
 *
 * Read straight from the timetables the trains run (nextArrivals), so the
 * board cannot disagree with the scene. The board is black in both themes:
 * it is a lit indicator, not a panel.
 */
import { useState } from 'react'
import { useInterval } from '@mantine/hooks'
import { XIcon } from '@phosphor-icons/react'
import { network, type Focus } from '../app-data'
import { dayTimetables } from '../scene/day-timetables'
import { nextArrivals, type Arrival } from '../sim/arrivals'
import { etaMinutes, formatSimTime, type SimTime } from '../sim/clock'
import type { Direction } from '../sim/types'
import { simClock } from '../scene/sim-clock'
import { trainStates } from '../sim/simulate'
import { SERVICE_TYPE_LABEL } from '../service-labels'

const ARRIVALS_PER_DIRECTION = 4

const stationName = (id: string) => network.stations.find((s) => s.id === id)?.name ?? id

const readArrivals = (stationId: string, direction: Direction) =>
  nextArrivals(dayTimetables(), stationId, simClock.t, ARRIVALS_PER_DIRECTION, direction)

/** The trains among these already out on the line, which can be followed. */
function runningIds(arrivals: Arrival[], t: SimTime): Set<string> {
  const ids = new Set(arrivals.map((a) => a.serviceId))
  return new Set(trainStates(dayTimetables().filter((tt) => ids.has(tt.def.id)), t).map((s) => s.id))
}

/** Time · service · destination · coaches · due: one grid for every row so the columns line up. */
const ROW_GRID =
  'grid grid-cols-[4.3rem_2.6rem_1fr_3.4rem_3.4rem] gap-1.5 narrow:grid-cols-[3.8rem_2.2rem_1fr_3rem_3rem]'

function DepartureRow({ a, now, running, onFollow }: { a: Arrival; now: SimTime; running: boolean; onFollow: (trainId: string) => void }) {
  const eta = etaMinutes(a.arriveT, now)
  const destination = stationName(a.terminusId)
  const cells = (
    <>
      <span className="tabular-nums">{formatSimTime(a.arriveT)}</span>
      <span>{SERVICE_TYPE_LABEL[a.serviceType]}</span>
      <span className="truncate">{destination}</span>
      <span className="text-right">{a.cars}C</span>
      <span className="text-right tabular-nums">{eta === 0 ? 'NOW' : `${eta}M`}</span>
    </>
  )
  const row = `w-full items-center rounded-key px-2 py-1 text-left text-lead font-bold uppercase narrow:text-sub ${ROW_GRID}`
  return (
    <li>
      {running ? (
        <button
          type="button"
          onClick={() => onFollow(a.serviceId)}
          aria-label={`Follow ${a.serviceType} train ${a.serviceId} to ${destination}, ${a.cars} coaches, ${eta === 0 ? 'due now' : `in ${eta} minutes`}`}
          className={`focus-ring press hover:bg-white/5 focus-visible:ring-led focus-visible:ring-offset-board ${row}`}
        >
          {cells}
        </button>
      ) : (
        <div className={row}>{cells}</div>
      )}
    </li>
  )
}

function DirectionHeading({ children, clock }: { children: string; clock?: string }) {
  return (
    <h3 className="flex items-center justify-between border-y border-white/10 px-3.5 pt-2 pb-1.5 font-sans text-caption font-bold tracking-widest text-white/55 uppercase first:border-t-0 first:pt-2.5">
      <span>{children}</span>
      {clock && <span className="tabular-nums">{clock}</span>}
    </h3>
  )
}

function Departures({ arrivals, now, onFollow }: { arrivals: Arrival[]; now: SimTime; onFollow: (trainId: string) => void }) {
  const running = runningIds(arrivals, now)
  return (
    <ol className="px-1.5 pb-1.5">
      {arrivals.map((a) => (
        <DepartureRow key={a.serviceId} a={a} now={now} running={running.has(a.serviceId)} onFollow={onFollow} />
      ))}
      {arrivals.length === 0 && <li className="px-2 py-1 text-sub font-bold uppercase">No more trains today</li>}
    </ol>
  )
}

export function StationBoard({ stationId, onFocus }: { stationId: string; onFocus: (f: Focus) => void }) {
  const station = network.stations.find((s) => s.id === stationId)
  const read = () => ({ now: simClock.t, down: readArrivals(stationId, 'down'), up: readArrivals(stationId, 'up') })
  const [board, setBoard] = useState(read)
  // Re-read at once on a new station, rather than showing the last one's
  // trains for up to a second.
  const [shownFor, setShownFor] = useState(stationId)
  if (shownFor !== stationId) {
    setShownFor(stationId)
    setBoard(read())
  }
  useInterval(() => setBoard(read()), 1000, { autoInvoke: true })

  if (!station) return null
  const follow = (trainId: string) => onFocus({ mode: 'follow', trainId })
  return (
    <aside
      aria-label={`${station.name} station`}
      className="pointer-events-auto absolute top-below-header right-3 z-20 flex max-h-[calc(100dvh-var(--spacing-below-header)-12px)] w-[420px] flex-col overflow-hidden rounded-board bg-board font-sans shadow-pop ring-1 ring-black transition-[opacity,translate] duration-280 ease-(--ease-out-strong) starting:translate-y-4 starting:opacity-0 motion-reduce:transition-none narrow:top-auto narrow:bottom-3 narrow:left-3 narrow:max-h-[46dvh] narrow:w-auto"
    >
      <header className="flex shrink-0 items-center gap-3 bg-sign py-2 pr-2 pl-3.5 text-sign-ink">
        <div className="min-w-0 leading-tight">
          <h2 className="truncate text-title font-extrabold tracking-wide uppercase">{station.name}</h2>
          <div lang="mr" className="text-body font-semibold">
            {station.nameMr}
          </div>
        </div>
        <span className="ml-auto shrink-0 rounded-key bg-sign-ink px-1.5 py-0.5 text-tag font-bold tracking-wider text-sign uppercase">
          {station.fastHalt ? 'Fast halt' : 'Slow only'}
        </span>
        <button
          type="button"
          onClick={() => onFocus({ mode: 'free' })}
          aria-label="Close"
          className="focus-ring press grid size-8 shrink-0 place-items-center rounded-key hover:bg-black/10 pointer-coarse:size-10"
        >
          <XIcon aria-hidden className="text-icon" />
        </button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain font-dot text-led text-shadow-led">
        <DirectionHeading clock={formatSimTime(board.now)}>↓ Down · from Churchgate</DirectionHeading>
        <Departures arrivals={board.down} now={board.now} onFollow={follow} />
        <DirectionHeading>↑ Up · to Churchgate</DirectionHeading>
        <Departures arrivals={board.up} now={board.now} onFollow={follow} />
      </div>
    </aside>
  )
}
