/**
 * Go to a station or a train: the header's search box, or `/` anywhere,
 * opens a palette (Base UI Dialog + an inline Autocomplete, so the input is
 * a combobox over a listbox). Enter or a click goes to the station or
 * follows the train.
 */
import { useMemo, useState } from 'react'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { Dialog } from '@base-ui/react/dialog'
import { useHotkeys } from '@mantine/hooks'
import { MagnifyingGlassIcon, MapPinIcon, TrainIcon } from '@phosphor-icons/react'
import { network, type Focus } from '../app-data'
import { dayTimetables } from '../scene/day-timetables'
import { simClock } from '../scene/sim-clock'
import { trainStates } from '../sim/simulate'
import { searchItems, type SearchItem, type SearchTrain } from './search-items'

const SERVICE_NAME = { slow: 'Slow', fast: 'Fast', ac: 'AC', express: 'Express' } as const

const stationName = (id: string) => network.stations.find((s) => s.id === id)?.name ?? id

/** The station nearest a chainage, for "near Dadar". */
function nearestStationName(chainageM: number): string {
  let best = network.stations[0]
  for (const s of network.stations) if (Math.abs(s.chainageM - chainageM) < Math.abs(best.chainageM - chainageM)) best = s
  return best.name
}

/** The trains out on the line now, read when the palette opens. */
function runningTrains(): SearchTrain[] {
  const terminus = new Map(dayTimetables().map((tt) => [tt.def.id, tt.stops[tt.stops.length - 1].id]))
  return trainStates(dayTimetables(), simClock.t)
    .filter((s) => !s.parkedYardId)
    .map((s) => ({
      id: s.id,
      serviceType: s.serviceType,
      terminusName: stationName(terminus.get(s.id) ?? ''),
      nearName: nearestStationName(s.chainageM),
    }))
}

const itemLabel = (item: SearchItem) => (item.kind === 'station' ? item.station.name : item.train.id)

function Palette({ onChoose }: { onChoose: (item: SearchItem) => void }) {
  const [query, setQuery] = useState('')
  const [trains] = useState(runningTrains)
  const items = useMemo(() => searchItems(query, network.stations, trains), [query, trains])
  return (
    <Autocomplete.Root
      inline
      open
      autoHighlight
      items={items}
      filter={null}
      value={query}
      onValueChange={setQuery}
      itemToStringValue={itemLabel}
    >
      <label className="flex items-center gap-2.5 border-b border-line px-4">
        <MagnifyingGlassIcon aria-hidden className="shrink-0 text-icon text-muted" />
        <Autocomplete.Input
          aria-label="Station or train number"
          placeholder="Station or train number…"
          className="h-13 min-w-0 flex-1 bg-transparent text-input text-ink outline-none placeholder:text-muted"
        />
        <kbd className="rounded-key px-1.5 py-0.5 font-sans text-caption font-bold text-muted ring-1 ring-line pointer-coarse:hidden">Esc</kbd>
      </label>
      <Autocomplete.Empty className="px-3 py-6 text-center text-body text-muted empty:hidden">
        Nothing matches “{query.trim()}”
      </Autocomplete.Empty>
      <Autocomplete.List className="max-h-[52dvh] overflow-y-auto overscroll-contain p-1.5 empty:hidden">
        {(item: SearchItem) => (
          <Autocomplete.Item
            key={item.kind === 'station' ? item.station.id : `train-${item.train.id}`}
            value={item}
            onClick={() => onChoose(item)}
            className="flex cursor-default items-center gap-3 rounded-key px-3 py-2 text-ink select-none data-highlighted:bg-sign data-highlighted:text-sign-ink pointer-coarse:py-3"
          >
            {item.kind === 'station' ? (
              <>
                <MapPinIcon aria-hidden className="shrink-0 text-icon" />
                <span className="min-w-0 flex-1 truncate text-body font-semibold">
                  {item.station.name}{' '}
                  <span lang="mr" className="font-normal opacity-60">
                    {item.station.nameMr}
                  </span>
                </span>
                <span className="text-caption font-bold tracking-wide uppercase opacity-60">
                  {item.station.fastHalt ? 'Fast halt' : 'Slow'}
                </span>
              </>
            ) : (
              <>
                <TrainIcon aria-hidden className="shrink-0 text-icon" />
                <span className="min-w-0 flex-1 truncate text-body font-semibold">
                  {item.train.id} · {SERVICE_NAME[item.train.serviceType]} to {item.train.terminusName}{' '}
                  <span className="font-normal opacity-60">near {item.train.nearName}</span>
                </span>
                <span className="text-caption font-bold tracking-wide uppercase opacity-60">Follow</span>
              </>
            )}
          </Autocomplete.Item>
        )}
      </Autocomplete.List>
    </Autocomplete.Root>
  )
}

export function SearchDialog({ onFocus }: { onFocus: (f: Focus) => void }) {
  const [open, setOpen] = useState(false)
  // `/` from anywhere but a text field, as on GitHub and YouTube.
  useHotkeys([['/', () => setOpen(true)]])

  const choose = (item: SearchItem) => {
    setOpen(false)
    onFocus(item.kind === 'station' ? { mode: 'station', stationId: item.station.id } : { mode: 'follow', trainId: item.train.id })
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        aria-label="Go to a station or train"
        aria-keyshortcuts="/"
        data-tour="search"
        className="focus-ring press flex h-11 w-[min(340px,30vw)] items-center gap-2.5 rounded-board bg-surface px-3.5 text-left text-body text-muted shadow-board ring-1 ring-line hover:text-ink narrow:w-11 narrow:justify-center narrow:px-0 narrow:text-ink"
      >
        <MagnifyingGlassIcon aria-hidden className="shrink-0 text-icon" />
        <span className="flex-1 narrow:hidden">Go to a station or train…</span>
        <kbd className="rounded-key px-1.5 py-0.5 font-sans text-caption font-bold ring-1 ring-line narrow:hidden">/</kbd>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/30 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <Dialog.Popup className="fixed top-[14dvh] left-1/2 z-50 w-[min(560px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-board bg-surface font-sans text-ink shadow-pop ring-1 ring-line transition-[opacity,scale] duration-150 ease-(--ease-out-strong) outline-none data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0 motion-reduce:transition-none">
          <Dialog.Title className="sr-only">Go to a station or train</Dialog.Title>
          <Palette onChoose={choose} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
