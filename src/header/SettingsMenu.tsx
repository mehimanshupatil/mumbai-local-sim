import { useEffect, useState, type ReactNode } from 'react'
import { Menu } from '@base-ui/react/menu'
import {
  CalendarBlankIcon,
  ChartLineIcon,
  CloudRainIcon,
  CubeIcon,
  DesktopIcon,
  GaugeIcon,
  GearSixIcon,
  ImageSquareIcon,
  MoonIcon,
  SpeakerHighIcon,
  SunHorizonIcon,
  SunIcon,
} from '@phosphor-icons/react'
import type { WeatherChoice } from '../sim/weather'
import { sound } from '../scene/audio'
import { coachSettings } from '../scene/coach-settings'
import { usePerfStats } from '../scene/perf-stats'
import { useShadowSettings } from '../scene/shadow-settings'
import { useResolutionSettings } from '../scene/AdaptiveResolution'
import { weatherState } from '../scene/weather-state'
import { useTheme, type ThemeChoice } from '../ui/theme'

const WEATHER: { value: WeatherChoice; label: string; title: string; icon: ReactNode }[] = [
  { value: 'auto', label: 'Season', title: "The season's weather: rain June to September", icon: <CalendarBlankIcon aria-hidden /> },
  { value: 'sunny', label: 'Sun', title: 'Sunny', icon: <SunIcon aria-hidden /> },
  { value: 'rain', label: 'Rain', title: 'Monsoon rain', icon: <CloudRainIcon aria-hidden /> },
]

const THEMES: { value: ThemeChoice; label: string; icon: ReactNode }[] = [
  { value: 'system', label: 'System', icon: <DesktopIcon aria-hidden /> },
  { value: 'light', label: 'Light', icon: <SunIcon aria-hidden /> },
  { value: 'dark', label: 'Dark', icon: <MoonIcon aria-hidden /> },
]

const heading = 'mb-1 bg-sign px-2 py-1 text-caption font-extrabold uppercase tracking-wider text-sign-ink'
const segment =
  'flex cursor-default items-center justify-center gap-1 rounded-key py-1.5 text-label font-semibold text-muted ring-1 ring-line outline-none select-none data-highlighted:ring-2 data-highlighted:ring-ink data-highlighted:not-data-checked:text-ink data-checked:bg-ink data-checked:text-surface data-checked:ring-ink'
const row =
  'group flex cursor-default items-center gap-3 rounded-key px-2.5 py-2 text-sm text-ink outline-none select-none data-highlighted:bg-surface-2'

function Switch() {
  return (
    <span className="relative h-5 w-9 shrink-0 rounded-full bg-line transition-colors duration-150 group-data-checked:bg-ink">
      <span className="absolute top-0.5 left-0.5 size-4 rounded-full bg-surface shadow-sm transition-transform duration-200 ease-(--ease-out-strong) group-data-checked:translate-x-4 motion-reduce:transition-none" />
    </span>
  )
}

/** Weather, sound, the coaches' ads, shadows, the performance stats and the theme, behind the gear. */
export function SettingsMenu() {
  const [weather, setWeather] = useState(weatherState.choice)
  const [muted, setMuted] = useState(sound.muted)
  const [ads, setAds] = useState(coachSettings.showAds)
  const { choice, setChoice } = useTheme()
  const { shadows, setShadows } = useShadowSettings()
  const { adaptive, setAdaptive } = useResolutionSettings()
  const { on: stats, setOn: setStats } = usePerfStats()
  useEffect(() => sound.watch(() => setMuted(sound.muted)), [])
  useEffect(() => coachSettings.watch(() => setAds(coachSettings.showAds)), [])

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="Settings"
        title="Settings"
        data-tour="settings"
        className="focus-ring press grid size-11 place-items-center rounded-board bg-surface text-title text-ink shadow-board ring-1 ring-line data-popup-open:bg-ink data-popup-open:text-surface"
      >
        <GearSixIcon aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={8} align="end" className="z-30 outline-none">
          <Menu.Popup className="w-72 origin-(--transform-origin) rounded-board bg-surface p-2 font-sans text-ink shadow-pop ring-1 ring-line outline-none transition-[scale,opacity] duration-150 ease-(--ease-out-strong) data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-starting-style:scale-[0.97] data-starting-style:opacity-0 motion-reduce:transition-none">
            <Menu.Group>
              <Menu.GroupLabel className={heading}>Weather</Menu.GroupLabel>
              <Menu.RadioGroup
                value={weather}
                onValueChange={(v: WeatherChoice) => {
                  weatherState.choice = v
                  setWeather(v)
                }}
                className="mb-2 grid grid-cols-3 gap-1"
              >
                {WEATHER.map((w) => (
                  <Menu.RadioItem key={w.value} value={w.value} title={w.title} closeOnClick={false} className={segment}>
                    {w.icon}
                    {w.label}
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.CheckboxItem checked={!muted} onCheckedChange={(on) => sound.setMuted(!on)} closeOnClick={false} className={row}>
              <SpeakerHighIcon aria-hidden className="text-lg text-muted" />
              <span className="flex-1">Sound</span>
              <Switch />
            </Menu.CheckboxItem>
            <Menu.CheckboxItem checked={ads} onCheckedChange={(on) => coachSettings.setShowAds(on)} closeOnClick={false} className={row}>
              <ImageSquareIcon aria-hidden className="text-lg text-muted" />
              <span className="flex-1">Ads on coaches</span>
              <Switch />
            </Menu.CheckboxItem>
            <Menu.CheckboxItem checked={shadows} onCheckedChange={(on) => setShadows(on)} closeOnClick={false} className={row}>
              <SunHorizonIcon aria-hidden className="text-lg text-muted" />
              <span className="flex-1">Shadows</span>
              <Switch />
            </Menu.CheckboxItem>
            <Menu.CheckboxItem checked={adaptive} onCheckedChange={(on) => setAdaptive(on)} closeOnClick={false} className={row}>
              <GaugeIcon aria-hidden className="text-lg text-muted" />
              <span className="flex-1">Faster, softer image</span>
              <Switch />
            </Menu.CheckboxItem>
            <Menu.CheckboxItem checked={stats} onCheckedChange={(on) => setStats(on)} closeOnClick={false} className={row}>
              <ChartLineIcon aria-hidden className="text-lg text-muted" />
              <span className="flex-1">Performance stats</span>
              <Switch />
            </Menu.CheckboxItem>
            <Menu.Group>
              <Menu.GroupLabel className={`${heading} mt-2`}>Appearance</Menu.GroupLabel>
              <Menu.RadioGroup value={choice} onValueChange={(v: ThemeChoice) => setChoice(v)} className="grid grid-cols-3 gap-1">
                {THEMES.map((t) => (
                  <Menu.RadioItem key={t.value} value={t.value} closeOnClick={false} className={segment}>
                    {t.icon}
                    {t.label}
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator className="my-2 h-px bg-line" />
            <Menu.LinkItem href={`${import.meta.env.BASE_URL}assets.html`} className={row}>
              <CubeIcon aria-hidden className="text-lg text-muted" />
              <span className="flex-1">The assets we built</span>
            </Menu.LinkItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
