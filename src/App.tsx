import { useEffect, useState } from 'react'
import { FOLLOW_VIEWS, type Focus } from './app-data'

declare global {
  interface Window {
    setFocus?: (f: Focus) => void
  }
}
import { ClockControls } from './ClockControls'
import { FollowTicket } from './FollowTicket'
import { Scene } from './scene/Scene'
import { StationCard } from './StationCard'
import { StripMap } from './StripMap'

export function App() {
  const [focus, setFocus] = useState<Focus>({ mode: 'free' })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocus({ mode: 'free' })
      if (e.key === 'c' || e.key === 'C') {
        setFocus((f) => {
          if (f.mode !== 'follow') return f
          const order = FOLLOW_VIEWS.map((v) => v.id)
          const next = order[(order.indexOf(f.view ?? 'chase') + 1) % order.length]
          return { ...f, view: next }
        })
      }
    }
    window.addEventListener('keydown', onKey)
    // Dev affordance, like window.simClock: drive focus from the console.
    if (import.meta.env.DEV) window.setFocus = setFocus
    return () => {
      window.removeEventListener('keydown', onKey)
      delete window.setFocus
    }
  }, [])

  return (
    <div className="app">
      <header className="header">
        <h1>Mumbai Local</h1>
        <span className="line-badge">Western Line</span>
        <a className="assets-link" href={`${import.meta.env.BASE_URL}assets.html`} title="The coach, track kit and rails we built">
          Assets
        </a>
        <ClockControls />
      </header>
      <Scene focus={focus} onFocus={setFocus} />
      <StripMap focus={focus} onFocus={setFocus} />
      {focus.mode === 'station' && (
        <StationCard stationId={focus.stationId} onClose={() => setFocus({ mode: 'free' })} />
      )}
      {focus.mode === 'follow' && (
        <FollowTicket
          trainId={focus.trainId}
          view={focus.view ?? 'chase'}
          onView={(view) => setFocus({ mode: 'follow', trainId: focus.trainId, view })}
          onRelease={() => setFocus({ mode: 'free' })}
        />
      )}
    </div>
  )
}
