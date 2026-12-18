import { useEffect, useState } from 'react'
import { FOLLOW_VIEWS, network, timetables, type FollowView } from './app-data'
import { SERVICE_TYPE_LABEL } from './service-labels'
import { etaMinutes } from './sim/clock'
import type { ServiceType } from './sim/types'
import { simClock } from './scene/sim-clock'
import { IS_COARSE_POINTER } from './scene/config'

const LOOK_VIEWS = new Set<FollowView>(['cab', 'window-left', 'window-right', 'side', 'lineside'])

const stationName = (id: string) => network.stations.find((s) => s.id === id)?.name ?? id

interface FollowInfo {
  serviceType: ServiceType
  terminusName: string
  nextStopName: string | null
  etaMin: number | null
}


/** Follow-cam hint: service type, destination, and next-stop ETA for the
 * train the camera is locked onto — same data shape as the arrivals board —
 * plus the camera-view switch (also on the C key, see App). */
export function FollowHint({
  trainId,
  view,
  onView,
  onRelease,
}: {
  trainId: string
  view: FollowView
  onView: (v: FollowView) => void
  /** Stop following: the only way off a train besides Esc (a click on the scene keeps it). */
  onRelease: () => void
}) {
  const [info, setInfo] = useState<FollowInfo | null>(null)

  useEffect(() => {
    const update = () => {
      const tt = timetables.find((t) => t.def.id === trainId)
      if (!tt) {
        setInfo(null)
        return
      }
      const next = tt.stops.find((s) => s.arriveT > simClock.t)
      setInfo({
        serviceType: tt.def.serviceType,
        terminusName: stationName(tt.stops[tt.stops.length - 1].id),
        nextStopName: next ? stationName(next.id) : null,
        etaMin: next ? etaMinutes(next.arriveT, simClock.t) : null,
      })
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [trainId])

  return (
    <div className="follow-hint">
      <span className="follow-views">
        {FOLLOW_VIEWS.map((v) => (
          <button
            key={v.id}
            className={`follow-view${v.id === view ? ' follow-view-on' : ''}`}
            onClick={() => onView(v.id)}
          >
            {v.label}
          </button>
        ))}
        <button className="follow-view follow-release" onClick={onRelease}>
          Stop following
        </button>
      </span>
      {info && (
        <>
          <span className={`svc svc-${info.serviceType}`}>{SERVICE_TYPE_LABEL[info.serviceType]}</span>{' '}
          {trainId} → {info.terminusName}
          {info.nextStopName && (
            <>
              {' '}
              · next {info.nextStopName} in {info.etaMin === 0 ? 'now' : `${info.etaMin} min`}
            </>
          )}
          {' · '}
        </>
      )}
      {/* Name the gestures this device actually has: a phone has no C key and
          no Esc, but the view buttons above are the cycle and the last one
          stops following. The views that put the viewer somewhere look
          around under a drag (CameraRig). */}
      {[LOOK_VIEWS.has(view) && 'drag to look around', !IS_COARSE_POINTER && 'C to cycle view · Esc to stop']
        .filter(Boolean)
        .join(' · ')}
    </div>
  )
}
