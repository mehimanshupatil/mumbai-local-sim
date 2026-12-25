import type { SimTime } from '../sim/clock'

const TICKS = Array.from({ length: 12 }, (_, i) => i)

/** The round platform clock: black hands on a white face, red centre. */
export function StationClock({ t, className }: { t: SimTime; className?: string }) {
  const hour = ((t % 43200) / 3600) * 30
  const minute = ((t % 3600) / 60) * 6
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <circle cx="50" cy="50" r="47" className="fill-surface stroke-ink" strokeWidth="5" />
      {TICKS.map((i) => (
        <rect key={i} x="48.5" y="8" width="3" height={i % 3 ? 6 : 10} className="fill-ink" transform={`rotate(${i * 30} 50 50)`} />
      ))}
      <rect x="47" y="24" width="6" height="30" rx="2" className="fill-ink" transform={`rotate(${hour} 50 50)`} />
      <rect x="48" y="13" width="4" height="41" rx="2" className="fill-ink" transform={`rotate(${minute} 50 50)`} />
      <circle cx="50" cy="50" r="4" className="fill-fast" />
    </svg>
  )
}
