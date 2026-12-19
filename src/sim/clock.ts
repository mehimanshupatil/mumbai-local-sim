/** Simulation time is seconds since midnight IST on the sim day. */
export type SimTime = number

export const SECONDS_PER_DAY = 86400

export const SIM_START: SimTime = 8.5 * 3600 // 08:30, morning peak

export function formatSimTime(t: SimTime): string {
  const day = ((t % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY
  const h = Math.floor(day / 3600)
  const m = Math.floor((day % 3600) / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** Minutes until a future sim time, floored at 0 for anything already due. */
export function etaMinutes(targetT: SimTime, simTime: SimTime): number {
  return Math.max(0, Math.round((targetT - simTime) / 60))
}

const IST_OFFSET_S = 5.5 * 3600

/** IST wall-clock seconds since midnight for a Unix epoch in milliseconds. */
export function istSecondsSinceMidnight(epochMs: number): SimTime {
  const s = (Math.floor(epochMs / 1000) + IST_OFFSET_S) % SECONDS_PER_DAY
  return (s + SECONDS_PER_DAY) % SECONDS_PER_DAY
}

/** The IST calendar day of a Unix epoch in milliseconds, as days since 1970-01-01. */
export function istEpochDay(epochMs: number): number {
  return Math.floor((Math.floor(epochMs / 1000) + IST_OFFSET_S) / SECONDS_PER_DAY)
}
