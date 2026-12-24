/**
 * Western Railway's notices changing the PTT after it was printed, laid over
 * it by `pnpm bake:realtimetable`. A notice's train numbers need not be the
 * PTT's, so each run is found by where and when it starts and where it ends,
 * across the pieces the bake splits a round-trip diagram into (93033 runs
 * Dadar-Virar fast, then 93033-2 Virar-Dahanu Road slow). There is one
 * timetable, not one per date: a notice applies from the bake on.
 */
export interface Amendment {
  /** The notice, and the train number it gives. */
  notice: string
  from: string
  /** Departure from `from`, HH:MM, 24-hour. */
  departs: string
  to: string
  cars: 12 | 15
}

const FIFTEEN_FROM_25_DEC_2026 = 'WR: four services run with 15 coaches from 25 December 2026'

export const AMENDMENTS: Amendment[] = [
  { notice: `${FIFTEEN_FROM_25_DEC_2026}, train 92246`, from: 'virar', departs: '15:40', to: 'dadar', cars: 15 },
  { notice: `${FIFTEEN_FROM_25_DEC_2026}, train 93209`, from: 'dadar', departs: '17:22', to: 'dahanuroad', cars: 15 },
  { notice: `${FIFTEEN_FROM_25_DEC_2026}, train 93210`, from: 'dahanuroad', departs: '19:45', to: 'churchgate', cars: 15 },
  { notice: `${FIFTEEN_FROM_25_DEC_2026}, train 92247`, from: 'churchgate', departs: '22:05', to: 'nallasopara', cars: 15 },
]
