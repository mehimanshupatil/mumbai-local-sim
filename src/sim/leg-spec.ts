/**
 * A day's Timetables as plain data and back: each leg's motion is a closure
 * (`LegProfile.at`), which cannot leave the worker that builds the day
 * (`scene-worker.ts`), so it goes as the data it was made from (`LegProfile.spec`)
 * and is made again here by the same makers, the same leg exactly.
 */
import { heldLegOf, type HeldData } from './block-working'
import { easedLegProfile, legProfile, type LegProfile, type LegSpec } from './kinematics'
import type { Timetable } from './simulate'
import { eased, stretched } from './stop-cabs'

/** A Timetable whose legs are their specs. */
export type TimetableData = Omit<Timetable, 'legs'> & { legs: LegSpec[] }

export const dayToData = (day: Timetable[]): TimetableData[] => day.map((tt) => ({ ...tt, legs: tt.legs.map((l) => l.spec) }))

export function dayFromData(data: TimetableData[]): Timetable[] {
  // One leg wrapped by several is one spec object in the copy too: made once.
  const made = new Map<LegSpec, LegProfile>()
  const legOf = (spec: LegSpec): LegProfile => {
    let leg = made.get(spec)
    if (!leg) made.set(spec, (leg = make(spec, legOf)))
    return leg
  }
  return data.map((tt) => ({ ...tt, legs: tt.legs.map(legOf) }))
}

function make(spec: LegSpec, legOf: (spec: LegSpec) => LegProfile): LegProfile {
  const a = spec.a ?? []
  switch (spec.k) {
    case 'phys':
      return legProfile(a[0], a[1], a[2], a[3])
    case 'eased':
      return easedLegProfile(a[0], a[1])
    case 'stretch':
      return stretched(legOf(spec.base!), a[0])
    case 'ease':
      return eased(legOf(spec.base!), a[0], a[1], a[2])
    case 'held':
      return heldLegOf(legOf(spec.base!), spec.h as HeldData)
  }
}
