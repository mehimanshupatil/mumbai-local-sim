import { formatClock, istEpochDayAt, istSecondsAt } from './days'

/** Simulation time is seconds since midnight IST on the sim day. */
export type SimTime = number

export const SECONDS_PER_DAY = 86400

export const SIM_START: SimTime = 8.5 * 3600 // 08:30, morning peak

export function formatSimTime(t: SimTime): string {
  return formatClock(((t % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY)
}

/** Minutes until a future sim time, floored at 0 for anything already due. */
export function etaMinutes(targetT: SimTime, simTime: SimTime): number {
  return Math.max(0, Math.round((targetT - simTime) / 60))
}

/** IST wall-clock seconds since midnight for a Unix epoch in milliseconds. */
export const istSecondsSinceMidnight = (epochMs: number): SimTime => istSecondsAt(epochMs)

/** The IST calendar day of a Unix epoch in milliseconds, as days since 1970-01-01. */
export const istEpochDay = (epochMs: number): number => istEpochDayAt(epochMs)
