import { useEffect, useRef, useState } from 'react'
import { FOLLOW_VIEWS, network, timetables, type FollowView } from './app-data'
import { SERVICE_TYPE_LABEL } from './service-labels'
import { etaMinutes, formatSimTime } from './sim/clock'
import { simClock } from './scene/sim-clock'
import { IS_COARSE_POINTER } from './scene/config'
import { padLine, printTicket, type Printer, type TicketLine } from './ticket-printer'
import { emblemSvg, watermarkTile } from './emblem'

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
  const tt = timetables.find((t) => t.def.id === trainId)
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

  // A new ticket each time a train is followed; a change of view keeps the one already out.
  useEffect(() => {
    const ticket = ticketRef.current
    const band = bandRef.current
    const print = printRef.current
    const lines = ticketLines(trainId)
    if (!ticket || !band || !print || !lines) return
    const printer: Printer = printTicket(ticket, band, print, lines)
    setLabel(lines.map((l) => l.text.replace(/ {2,}/g, ' ')).join(', '))
    const id = setInterval(() => {
      const now = ticketLines(trainId)
      if (!now) return
      printer.update(now)
      setLabel(now.map((l) => l.text.replace(/ {2,}/g, ' ')).join(', '))
    }, 1000)
    return () => {
      clearInterval(id)
      printer.cancel()
    }
  }, [trainId])

  return (
    <section className="follow-ticket" aria-label={`Following train ${trainId}`}>
      <div className="ticket-chute">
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
            <span className="ticket-series">{SERVICE_TYPE_LABEL[timetables.find((t) => t.def.id === trainId)?.def.serviceType ?? 'slow'][0]}</span>
            <span className="ticket-stock">{stockNumber(trainId, simClock.epochDay)}</span>
          </div>
          <div className="ticket-print" ref={printRef} />
        </div>
      </div>
      <div className="ticket-machine">
        <div className="ticket-slot" aria-hidden="true" />
        <div className="ticket-machine-top">
          <span>UTS · VIEW</span>
          <span className="ticket-lamp" aria-hidden="true" />
        </div>
        <div className="ticket-keys">
          {FOLLOW_VIEWS.map((v) => (
            <button key={v.id} className="ticket-key" aria-pressed={v.id === view} onClick={() => onView(v.id)}>
              {v.label}
            </button>
          ))}
          <button className="ticket-key ticket-key-stop" onClick={onRelease}>
            Stop following
          </button>
        </div>
        {/* Name the gestures this device actually has: a phone has no C key and
            no Esc, but the keys above are the cycle and the last one stops
            following. The views that put the viewer somewhere look around under
            a drag (CameraRig). */}
        <div className="ticket-hint">
          {[LOOK_VIEWS.has(view) && 'drag to look around', !IS_COARSE_POINTER && 'C to cycle view · Esc to stop']
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
    </section>
  )
}
