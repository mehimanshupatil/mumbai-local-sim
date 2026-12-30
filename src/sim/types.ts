/**
 * Pure simulation core types. This module and everything under src/sim/
 * must stay free of React and three.js imports — the rendering layer
 * consumes TrainState[] and nothing else crosses the seam.
 */
import type { SimTime } from './clock'

export type ServiceType = 'slow' | 'fast' | 'ac' | 'express'

/** Indian Railways convention: up = toward Churchgate, down = away. */
export type Direction = 'up' | 'down'

/**
 * The Lines a Service can be booked on — Slow / Fast / Through by Up / Down,
 * real WR usage. Shared by every scheduler implementation. How many physical
 * Tracks a Section has decides which Track a Line is drawn on there; that
 * mapping is trackForLine (src/sim/lines.ts), not this.
 */
export const LINE_SLOW_DOWN = 0
export const LINE_SLOW_UP = 1
export const LINE_FAST_DOWN = 2
export const LINE_FAST_UP = 3
export const LINE_THROUGH_DOWN = 4
export const LINE_THROUGH_UP = 5
/**
 * The Harbour line's own pair (#205): Central Railway's Harbour trains share
 * the corridor from Mahim to Goregaon on rails of their own, which cross over
 * the Western line on a flyover between Bandra and Khar Road. Never a Western
 * Track (trackForLine), and no Western signals.
 */
export const LINE_HARBOUR_DOWN = 6
export const LINE_HARBOUR_UP = 7
/** The Western Route's own Lines are below this; the Harbour's from it. */
export const WESTERN_LINES = 6
export const isHarbourLine = (lineId: number) => lineId >= WESTERN_LINES

/** How many Coaches a Rake has: the real timetable books each Service's. */
export type RakeLength = 12 | 15

export interface TrainState {
  id: string
  serviceType: ServiceType
  /** Coaches in the Rake working this Service. */
  cars: RakeLength
  direction: Direction
  /** The Line it is on here — one of the LINE_* constants: the one it is booked on, but where it crosses over (`switches`). */
  lineId: number
  /** The Line this Service is booked on. */
  bookedLineId: number
  /** Where it runs on the other Line of its direction (src/sim/line-switch.ts, #205); null if nowhere. */
  switches: readonly { fromM: number; toM: number; lineId: number; out: number; back: number }[] | null
  /** Position along the corridor, metres from Churchgate. */
  chainageM: number
  /** Stopped at a station with doors open. */
  dwelling: boolean
  /** Station id of the next (or current, while dwelling) stop. */
  nextStopId: string
  /** Station id of the stop it last left (the current one while dwelling). */
  lastStopId: string
  speedMps: number
  /**
   * Metres covered since departing the previous stop (0 while dwelling or at
   * the very start of a leg). Lets the render layer unwind a platform-nose
   * offset by distance travelled rather than by speed — speed-based unwind
   * regresses visibly, since a stopped train's speed rises from 0 far slower
   * than any reasonable offset can shrink (see Fleet.tsx's platformBlend).
   */
  legDistanceM: number
  /**
   * Set once a service's run has ended and it's within its bounded parking
   * window at a real yard (ticket #17); null while running, and null again
   * once the window has passed (the rake is considered stabled out of view)
   * or the yard was already at capacity when this service arrived.
   */
  parkedYardId: string | null
  /** Which siding slot (0 = nearest the junction) this rake occupies while
   * parked; null unless parkedYardId is set. */
  parkedSlot: number | null
  /**
   * The Rake working this Service: the id of the first Service in its chain
   * of turnbacks (src/sim/turnback.ts), the Service's own id if none. Stays
   * the same as a Rake turns round at a terminus and works its next run.
   */
  rakeId: string
  /** Standing at its last stop past its run, waiting to work its next run. */
  turning: boolean
  /**
   * For a Service whose Rake turned round at its first stop: that Station and
   * the Line the Rake arrived on (it leaves from where it stands there and
   * crosses to its own Line on the real crossovers); null otherwise.
   */
  turnedFrom: { stationId: string; lineId: number } | null
  /** The road it leaves from at its first stop and arrives at at its last, at termini that have roads of their own (src/sim/terminal-roads.ts); null elsewhere. */
  fromRoad: string | null
  toRoad: string | null
}

/** A single scheduled run. The synthetic scheduler emits these (ticket #6). */
export interface ServiceDef {
  id: string
  serviceType: ServiceType
  direction: Direction
  /** The Line this Service is booked on — one of the LINE_* constants. */
  lineId: number
  /** Departure from the first stop. */
  departureTime: SimTime
  /** Ordered station ids the service halts at. */
  stopIds: string[]
  /** Seconds spent at each halt; defaults to the standard 30 s. 0 = nonstop passage points. */
  dwellS?: number
  /** Coaches in the Rake; 12 unless booked otherwise. */
  cars?: RakeLength
}
