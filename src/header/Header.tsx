import type { Focus } from '../app-data'
import { SearchDialog } from '../search/SearchDialog'
import { formatSimTime } from '../sim/clock'
import { ControlsCard } from './ControlsCard'
import { SettingsMenu } from './SettingsMenu'
import { SpeedControl } from './SpeedControl'
import { StationClock } from './StationClock'
import { TimeOfDay } from './TimeOfDay'
import { useSimClock } from './use-sim-clock'

/**
 * The top of the screen, as station signage: the platform clock with the
 * sim's speed beside it, the yellow name board, the search, and the settings.
 */
export function Header({ onFocus }: { onFocus: (f: Focus) => void }) {
  const { t, speed } = useSimClock()
  return (
    <header className="pointer-events-none absolute inset-x-3 top-3 z-10 flex items-start gap-3 font-sans text-ink">
      <div className="pointer-events-auto flex items-stretch overflow-hidden rounded-board bg-surface shadow-board ring-1 ring-line">
        <div className="flex items-center gap-3 px-3 py-2">
          <TimeOfDay t={t}>
            <StationClock t={t} className="size-[52px] narrow:size-11" />
          </TimeOfDay>
          <div className="leading-none">
            <div className="text-clock font-bold tracking-tight tabular-nums narrow:text-clock-sm" aria-hidden>
              {formatSimTime(t)}
            </div>
            <div className="mt-1.5">
              <SpeedControl speed={speed} />
            </div>
          </div>
        </div>
        <div className="flex flex-col justify-center bg-sign px-3 text-sign-ink narrow:hidden">
          <h1 className="text-sub leading-tight font-extrabold tracking-wide uppercase">Mumbai Local</h1>
          <div lang="mr" className="text-row leading-tight font-semibold">
            मुंबई लोकल · पश्चिम मार्ग
          </div>
        </div>
      </div>
      <div className="pointer-events-auto ml-auto flex gap-2">
        <SearchDialog onFocus={onFocus} />
        <ControlsCard />
        <SettingsMenu />
      </div>
    </header>
  )
}
