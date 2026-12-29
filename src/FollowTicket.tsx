import { useEffect, useRef, useState } from 'react'
import { CaretDownIcon, CaretUpIcon } from '@phosphor-icons/react'
import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { FOLLOW_VIEWS, network, type FollowView } from './app-data'
import { dayTimetables } from './scene/day-timetables'
import { SERVICE_TYPE_LABEL } from './service-labels'
import { etaMinutes, formatSimTime } from './sim/clock'
import { simClock } from './scene/sim-clock'
import { IS_COARSE_POINTER } from './scene/config'
import { padLine, printTicket, type Printer, type TicketLine } from './ticket-printer'
import { emblemSvg, watermarkTile } from './emblem'

// SVG attributes can't read CSS variables: these are the band and paper tokens (theme.css), as values.
const BAND_EMBLEM = emblemSvg({ ink: '#7d4527', paper: '#f3f2ec', size: 30, id: 'band' })
const WATERMARK = watermarkTile()

const LOOK_VIEWS = new Set<FollowView>(['cab', 'window-left', 'window-right', 'side', 'lineside'])
const station = (id: string) => network.stations.find((s) => s.id === id)

/** dd/mm/yy of the sim's IST day. */
function ticketDate(epochDay: number): string {
  const d = new Date(epochDay * 86_400_000)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${two(d.getUTCFullYear() % 100)}`
}

/** A made-up number, the same for a train all day: the ticket's serials and codes come from it. */
function ticketHash(trainId: string, epochDay: number, salt: number): number {
  let h = (epochDay * 2654435761 + salt) >>> 0
  for (const ch of trainId) h = (Math.imul(h ^ ch.charCodeAt(0), 16777619) + salt) >>> 0
  return h
}
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789'
function ticketCode(h: number, n: number): string {
  let out = ''
  for (let i = 0; i < n; i++) {
    out += CODE_CHARS[h % CODE_CHARS.length]
    h = Math.floor(h / CODE_CHARS.length) || (h * 7 + 13) >>> 0
  }
  return out
}
const SERVICE_WORD = { slow: 'SLOW', fast: 'FAST', ac: 'AC', express: 'EXPRESS' } as const

/** The ticket's lines for the followed train, now; null if it has no timetable. */
function ticketLines(trainId: string): TicketLine[] | null {
  const tt = dayTimetables().find((t) => t.def.id === trainId)
  if (!tt) return null
  const first = station(tt.stops[0].id)
  const last = station(tt.stops[tt.stops.length - 1].id)
  if (!first || !last) return null
  const t = simClock.t
  const next = tt.stops.find((s) => s.arriveT > t)
  const nextName = (next ? station(next.id)?.name : last.name) ?? ''
  const eta = !next ? 'ARRIVED' : etaMinutes(next.arriveT, t) === 0 ? 'NOW' : `IN ${etaMinutes(next.arriveT, t)} MIN`
  const totalKm = Math.round(Math.abs(last.chainageM - first.chainageM) / 1000)
  const clock = formatSimTime(t)
  const day = simClock.epochDay
  const date = ticketDate(day).replace(/(\d\d)$/, '20$1')
  const type = tt.def.serviceType
  const ac = type === 'ac'
  const h = (salt: number) => ticketHash(trainId, day, salt)
  // Laid out as a UTS ticket is: the counter's codes, journey type and date,
  // the UTS number, the stations in Marathi and English with the class, the
  // route and distance, passengers, then (where a return ticket has its Ret
  // line) the followed train's next stop, the conditions, and the issue line.
  return [
    { text: padLine(`${trainId}  ${tt.def.cars}CAR  ${SERVICE_WORD[type]}`, 'A') },
    { text: padLine('^SINGLE', `${date}^`) },
    { text: padLine(`UTS: ${ticketCode(h(1), 10)}`, String(h(2) % 10_000).padStart(4, '0')) },
    { text: `${first.nameMr} ${last.nameMr} ${ac ? 'एसी' : 'दु स'}`, deva: true },
    { text: padLine(`${first.name.toUpperCase()} To ${last.name.toUpperCase()}`, ac ? 'AC' : 'II ORD') },
    { text: padLine('VIA ------', `KM ${totalKm}`) },
    { text: padLine('AD: 1  CH: 0', `ARR ${formatSimTime(tt.stops[tt.stops.length - 1].arriveT)}`) },
    { text: padLine(`Next:${nextName.toUpperCase()}`, eta === 'ARRIVED' ? 'Arrived' : eta === 'NOW' ? 'Now' : eta.toLowerCase()) },
    { text: 'Journey Should Commence within 1 hour' },
    { text: `Valid Till Mid Night Of ${date}` },
    { text: padLine(`R${String(h(3) % 100_000).padStart(5, '0')} ${date} ${clock}`, `${ticketCode(h(4), 3)} W ${(h(5) % 40) + 1}`) },
  ]
}

/**
 * Following a train: a UTS ticket for it, printed dot by dot out of a ticket
 * machine's slot (ticket-printer.ts) when the follow starts, its lines struck
 * again as the next stop and the minutes change; and on the machine, the
 * camera views (also on the C key, see App) and the way off the train.
 */

/** The machine's display: the next stop and the minutes to it, as an LED board says it. */
function nextStopLed(trainId: string): string {
  const tt = dayTimetables().find((t) => t.def.id === trainId)
  if (!tt) return ''
  const t = simClock.t
  const next = tt.stops.find((s) => s.arriveT > t)
  if (!next) return 'ARRIVED'
  const mins = etaMinutes(next.arriveT, t)
  return `${(station(next.id)?.name ?? '').toUpperCase()} ${mins === 0 ? 'NOW' : `${mins}M`}`
}

/** A physical key: raised on a shadow that it presses into. */
const KEY =
  'focus-ring press h-10 rounded-board text-label font-bold tracking-wide uppercase shadow-[0_3px_0_var(--key-edge)] active:translate-y-[2px] active:shadow-[0_1px_0_var(--key-edge)] focus-visible:ring-led focus-visible:ring-offset-machine pointer-coarse:h-11'

/** The roll's pre-printed stock number for the train's ticket. */
function stockNumber(trainId: string, epochDay: number): string {
  const h = ticketHash(trainId, epochDay, 6)
  return `${String(h % 100).padStart(2, '0')}${ticketCode(h, 1)}${String(Math.floor(h / 100) % 100_000).padStart(5, '0')}`
}

export function FollowTicket({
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
  const ticketRef = useRef<HTMLDivElement>(null)
  const bandRef = useRef<HTMLDivElement>(null)
  const printRef = useRef<HTMLDivElement>(null)
  const [label, setLabel] = useState('')
  const [led, setLed] = useState(() => nextStopLed(trainId))
  // Folded down to the LED strip, for the whole view; H on a keyboard folds and unfolds it.
  const [folded, setFolded] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, [role="menu"], [role="dialog"]')) return
      if (e.key === 'h' || e.key === 'H') setFolded((f) => !f)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // A new ticket each time a train is followed; a change of view keeps the one already out.
  useEffect(() => {
    const ticket = ticketRef.current
    const band = bandRef.current
    const print = printRef.current
    const lines = ticketLines(trainId)
    if (!ticket || !band || !print || !lines) return
    const printer: Printer = printTicket(ticket, band, print, lines)
    setLabel(lines.map((l) => l.text.replace(/ {2,}/g, ' ')).join(', '))
    setLed(nextStopLed(trainId))
    const id = setInterval(() => {
      const now = ticketLines(trainId)
      if (!now) return
      printer.update(now)
      setLabel(now.map((l) => l.text.replace(/ {2,}/g, ' ')).join(', '))
      setLed(nextStopLed(trainId))
    }, 1000)
    return () => {
      clearInterval(id)
      printer.cancel()
    }
  }, [trainId])

  return (
    <section
      className="absolute right-6 bottom-5 z-20 flex w-[448px] flex-col items-center narrow:right-auto narrow:bottom-2.5 narrow:left-1/2 narrow:-translate-x-1/2 max-[470px]:[zoom:0.84] max-[390px]:[zoom:0.76]"
      aria-label={`Following train ${trainId}`}
    >
      {/* Kept mounted while folded, so the ticket already printed stays printed. */}
      <div className="ticket-chute" hidden={folded}>
        <div className="ticket" ref={ticketRef} role="img" aria-label={label} style={{ backgroundImage: WATERMARK }}>
          {/* Pre-printed on the roll: the band, the series box, the stock
              number, and the issuer and print date up the edges. */}
          <span className="ticket-edge ticket-edge-left" aria-hidden="true">MUMBAI LOCAL (UTS)</span>
          <span className="ticket-edge ticket-edge-right" aria-hidden="true">12/2026</span>
          <div className="ticket-head" ref={bandRef}>
            <div className="ticket-band">
              <span className="ticket-band-words">
                <span>HAPPY JOURNEY</span>
                <span lang="mr">शुभ यात्रा</span>
              </span>
              {/* Our own emblem (emblem.ts), static markup. */}
              <span className="ticket-mark" aria-hidden="true" dangerouslySetInnerHTML={{ __html: BAND_EMBLEM }} />
            </div>
            <span className="ticket-series">{SERVICE_TYPE_LABEL[dayTimetables().find((t) => t.def.id === trainId)?.def.serviceType ?? 'slow'][0]}</span>
            <span className="ticket-stock">{stockNumber(trainId, simClock.epochDay)}</span>
          </div>
          <div className="ticket-print" ref={printRef} />
        </div>
      </div>
      <div className="relative z-[1] -mt-0.5 w-full rounded-[6px] bg-linear-to-b from-machine-top to-machine px-3 pt-2.5 pb-3 font-sans shadow-machine ring-1 ring-black">
        {!folded && <div className="ticket-slot" aria-hidden="true" />}
        <div className={`flex items-stretch gap-1.5 ${folded ? '' : 'mb-2'}`}>
          <div
            role="status"
            className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-key bg-board px-2.5 py-1.5 font-dot text-sub font-bold text-led text-shadow-led"
          >
            <span className="shrink-0">FOLLOWING {trainId}</span>
            <span className="truncate" aria-label={`Next stop ${led}`}>
              {led}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFolded((f) => !f)}
            aria-expanded={!folded}
            aria-label={folded ? 'Show the ticket and views' : 'Hide the ticket and views'}
            title={folded ? 'Show (H)' : 'Hide (H)'}
            className={`${KEY} w-9 shrink-0 bg-linear-to-b from-key to-key-low text-key-ink [--key-edge:var(--color-key-edge)]`}
          >
            {folded ? <CaretUpIcon weight="bold" /> : <CaretDownIcon weight="bold" />}
          </button>
          {folded && (
            <button type="button" onClick={onRelease} className={`${KEY} shrink-0 bg-linear-to-b from-stop to-stop-low px-3 text-white [--key-edge:var(--color-stop-edge)]`}>
              Stop
            </button>
          )}
        </div>
        <div className="grid grid-cols-4 gap-1.5" hidden={folded}>
          <ToggleGroup
            aria-label="Camera view"
            value={[view]}
            onValueChange={(v) => v[0] && onView(v[0] as FollowView)}
            className="contents"
          >
            {FOLLOW_VIEWS.map((v) => (
              <Toggle
                key={v.id}
                value={v.id}
                className={`${KEY} bg-linear-to-b from-key to-key-low text-key-ink [--key-edge:var(--color-key-edge)] data-pressed:from-sign data-pressed:to-sign-low data-pressed:[--key-edge:var(--color-sign-edge)]`}
              >
                {v.label}
              </Toggle>
            ))}
          </ToggleGroup>
          <button
              type="button"
              onClick={onRelease}
              className={`${KEY} bg-linear-to-b from-stop to-stop-low text-white [--key-edge:var(--color-stop-edge)]`}
            >
              Stop
            </button>
        </div>
        {/* Name the gestures this device actually has: a phone has no C key and
            no Esc, but the keys above are the cycle and the last one stops
            following. The views that put the viewer somewhere look around under
            a drag (CameraRig). */}
        <div className="mt-2 text-center text-caption text-machine-hint" hidden={folded}>
          {[
            LOOK_VIEWS.has(view) && 'drag to look around',
            (view === 'chase' || view === 'orbit') && (IS_COARSE_POINTER ? 'drag to turn · pinch to zoom' : 'drag to turn · scroll to zoom'),
            !IS_COARSE_POINTER && 'C to cycle view · H to hide · Esc to stop',
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
    </section>
  )
}
