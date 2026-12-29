import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { PauseIcon } from '@phosphor-icons/react'
import { istEpochDay, istSecondsSinceMidnight } from '../sim/clock'
import { simClock } from '../scene/sim-clock'

const SPEEDS = [
  { value: 0, label: 'Pause', text: <PauseIcon weight="bold" aria-hidden /> },
  { value: 1, label: 'Real time', text: '1×' },
  { value: 10, label: '10 times', text: '10×' },
  { value: 60, label: '60 times', text: '60×' },
]

const key =
  'focus-ring press grid h-6 min-w-7 place-items-center rounded-key px-1.5 text-caption font-bold tabular-nums text-muted ring-1 ring-line hover:text-ink pointer-coarse:h-9 pointer-coarse:min-w-9 pointer-coarse:text-row'

/** Pause, 1×, 10×, 60×, and IST to jump to Mumbai's time now. */
export function SpeedControl({ speed }: { speed: number }) {
  return (
    <div className="flex gap-0.5" data-tour="speed">
      <ToggleGroup
        aria-label="Speed"
        value={[String(speed)]}
        onValueChange={(v) => {
          // One speed is always chosen: pressing the current one keeps it.
          if (v.length) simClock.speed = Number(v[0])
        }}
        className="flex gap-0.5"
      >
        {SPEEDS.map((s) => (
          <Toggle
            key={s.value}
            value={String(s.value)}
            aria-label={s.label}
            title={s.label}
            className={`${key} data-pressed:bg-ink data-pressed:text-surface data-pressed:ring-ink`}
          >
            {s.text}
          </Toggle>
        ))}
      </ToggleGroup>
      <button
        type="button"
        title="Jump to Mumbai time now"
        className={key}
        onClick={() => {
          simClock.t = istSecondsSinceMidnight(Date.now())
          simClock.epochDay = istEpochDay(Date.now())
        }}
      >
        IST
      </button>
    </div>
  )
}
