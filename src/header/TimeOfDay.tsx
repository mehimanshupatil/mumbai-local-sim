import { useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Slider } from '@base-ui/react/slider'
import { MoonStarsIcon, SunHorizonIcon, SunIcon, SunDimIcon } from '@phosphor-icons/react'
import { formatSimTime, SECONDS_PER_DAY } from '../sim/clock'
import { sunTimes } from '../sim/sun'
import { simClock } from '../scene/sim-clock'

/** Dawn is this long before sunrise: the sky already pink, the sun not yet up. */
const DAWN_BEFORE_S = 15 * 60
/** Sunset is shown this long before the sun goes down: low and orange, still above the skyline. */
const SUNSET_BEFORE_S = 12 * 60
const MIDDAY_S = 12.5 * 3600
const NIGHT_S = 21.5 * 3600
const MINUTE = 60

const dayStart = () => Math.floor(simClock.t / SECONDS_PER_DAY) * SECONDS_PER_DAY

/** Moves the sim clock to `s` seconds into the day it stands on, keeping its speed. */
function setTimeOfDay(s: number) {
  simClock.t = dayStart() + s
}

/** The four presets on the sim's own day: dawn and sunset move with the season. */
function presets(epochDay: number): { label: string; at: number; icon: ReactNode }[] {
  const { sunrise, sunset } = sunTimes(epochDay)
  return [
    { label: 'Dawn', at: sunrise - DAWN_BEFORE_S, icon: <SunHorizonIcon aria-hidden /> },
    { label: 'Midday', at: MIDDAY_S, icon: <SunIcon aria-hidden /> },
    { label: 'Sunset', at: sunset - SUNSET_BEFORE_S, icon: <SunDimIcon aria-hidden /> },
    { label: 'Night', at: NIGHT_S, icon: <MoonStarsIcon aria-hidden /> },
  ]
}

const preset =
  'focus-ring press flex flex-col items-center gap-0.5 rounded-key py-1.5 text-label font-semibold text-muted ring-1 ring-line hover:text-ink data-[on=true]:bg-ink data-[on=true]:text-surface data-[on=true]:ring-ink'

/**
 * The clock opens the time of day (#234): a slider through the whole day and
 * four presets. It moves the one sim clock, so the trains, the boards and the
 * light all go to that time together; the speed is left as it was.
 */
export function TimeOfDay({ t, children }: { t: number; children: ReactNode }) {
  const inDay = ((t % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY
  const day = simClock.epochDay + Math.floor(t / SECONDS_PER_DAY)
  const marks = presets(day)
  const [dragged, setDragged] = useState<number | null>(null)
  const shown = dragged ?? inDay
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`Time ${formatSimTime(t)}: set the time of day`}
        title="Set the time of day"
        data-tour="clock"
        className="focus-ring flex items-center gap-3 rounded-key text-left outline-none"
      >
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={10} align="start" className="z-30 outline-none">
          <Popover.Popup className="w-80 origin-(--transform-origin) rounded-board bg-surface p-3 font-sans text-ink shadow-pop ring-1 ring-line outline-none transition-[scale,opacity] duration-150 ease-(--ease-out-strong) data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-starting-style:scale-[0.97] data-starting-style:opacity-0 motion-reduce:transition-none">
            <Popover.Title className="mb-2 flex items-baseline justify-between bg-sign px-2 py-1 text-caption font-extrabold tracking-wider text-sign-ink uppercase">
              Time of day
              <span className="tabular-nums">{formatSimTime(shown)}</span>
            </Popover.Title>
            <Slider.Root
              aria-label="Time of day"
              min={0}
              max={SECONDS_PER_DAY - MINUTE}
              step={MINUTE}
              largeStep={15 * MINUTE}
              value={dragged ?? inDay - (inDay % MINUTE)}
              // Mid-drag only the light follows: moving every train each frame stutters.
              onValueChange={(v) => {
                setDragged(v as number)
                simClock.preview = dayStart() + (v as number)
              }}
              onValueCommitted={(v) => {
                setTimeOfDay(v as number)
                simClock.preview = null
                setDragged(null)
              }}
              format={{ style: 'unit', unit: 'minute' }}
              className="px-1 py-2"
            >
              <Slider.Control className="flex h-6 touch-none items-center select-none">
                <Slider.Track className="h-2 w-full rounded-full bg-[linear-gradient(to_right,#0a1830,#3d4a78_22%,#e8a07a_29%,#8fc0de_40%,#8fc0de_62%,#f0a35a_73%,#3d4a78_80%,#0a1830)] ring-1 ring-line">
                  <Slider.Thumb
                    getAriaValueText={(_, v) => formatSimTime(v)}
                    className="size-5 rounded-full bg-surface shadow-board ring-2 ring-ink outline-none focus-visible:ring-4"
                  />
                </Slider.Track>
              </Slider.Control>
            </Slider.Root>
            <div className="mt-1 mb-3 flex justify-between px-1 text-caption text-muted tabular-nums" aria-hidden>
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>24:00</span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {marks.map((m) => (
                <button
                  key={m.label}
                  type="button"
                  title={`${m.label}, ${formatSimTime(m.at)}`}
                  data-on={Math.abs(inDay - m.at) < MINUTE}
                  onClick={() => setTimeOfDay(m.at)}
                  className={preset}
                >
                  <span className="text-lg">{m.icon}</span>
                  {m.label}
                  <span className="text-caption tabular-nums opacity-70">{formatSimTime(m.at)}</span>
                </button>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
