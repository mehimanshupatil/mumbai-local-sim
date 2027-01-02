import { useEffect, useState } from 'react'
import { useHotkeys } from '@mantine/hooks'
import { FOLLOW_VIEWS, network, type Focus } from './app-data'
import { LoadingOverlay } from './loading/LoadingOverlay'
import { PerfPanel } from './ui/PerfPanel'
import { loading } from './loading/progress'
import { benchHooks } from './scene/bench-mode'

declare global {
  interface Window {
    setFocus?: (f: Focus) => void
  }
}
import { FollowTicket } from './FollowTicket'
import { Header } from './header/Header'
import { RoutePanel } from './route/RoutePanel'
import { StationBoard } from './station/StationBoard'
import { Scene } from './scene/Scene'
import { useApplyTheme } from './ui/theme'
import { Tour } from './tour/Tour'

/** Riding a train, there is always more to build ahead: the loading board (#225) gives up after this. */
const FOLLOW_LOADING_MS = 8000

export function App() {
  const [focus, setFocus] = useState<Focus>({ mode: 'free' })
  useApplyTheme()
  // The loading overlay (#225) follows the camera to each new place it is sent.
  const arriveAt = focus.mode === 'station' ? focus.stationId : focus.mode === 'follow' ? focus.trainId : null
  useEffect(() => {
    if (focus.mode === 'station') loading.arrive(network.stations.find((s) => s.id === focus.stationId)?.name ?? 'the station')
    else if (focus.mode === 'follow') loading.arrive(`around ${focus.trainId}`, FOLLOW_LOADING_MS)
  }, [arriveAt])

  // Keys inside a popup (the settings menu) are the popup's: Esc closes it
  // without also dropping the followed train.
  const outsidePopup = (e: KeyboardEvent) => !(e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"]'))
  useHotkeys([
    ['Escape', (e) => outsidePopup(e) && setFocus({ mode: 'free' })],
    [
      'c',
      (e) =>
        outsidePopup(e) &&
        setFocus((f) => {
          if (f.mode !== 'follow') return f
          const order = FOLLOW_VIEWS.map((v) => v.id)
          const next = order[(order.indexOf(f.view ?? 'chase') + 1) % order.length]
          return { ...f, view: next }
        }),
    ],
  ])
  // Dev affordance, like window.simClock: drive focus from the console (and `pnpm bench`, bench-mode.ts).
  useEffect(() => {
    if (!benchHooks) return
    window.setFocus = setFocus
    return () => {
      delete window.setFocus
    }
  }, [])

  return (
    <div className="app">
      <Header onFocus={setFocus} />
      <Scene focus={focus} onFocus={setFocus} />
      <RoutePanel focus={focus} onFocus={setFocus} />
      {focus.mode === 'station' && (
        <StationBoard key={focus.stationId} stationId={focus.stationId} onFocus={setFocus} />
      )}
      {focus.mode === 'follow' && (
        <FollowTicket
          trainId={focus.trainId}
          view={focus.view ?? 'chase'}
          onView={(view) => setFocus({ mode: 'follow', trainId: focus.trainId, view })}
          onRelease={() => setFocus({ mode: 'free' })}
        />
      )}
      <PerfPanel />
      <LoadingOverlay />
      <Tour />
    </div>
  )
}
