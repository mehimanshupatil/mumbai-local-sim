/**
 * A Rake as the Fleet draws it: the Rake Plan (src/data/western-rake-plan.json) turned
 * into the coaches of a 12- or 15-coach Rake, Churchgate end first, each with the model
 * it is drawn with, whether it stands turned round, its door styles and where it stands.
 * Pure: no three.js, so the step from the plan is unit-tested on its own.
 */
import rakePlan from '../data/western-rake-plan.json'
import type { RakeLength } from '../sim/types'
import { BASE_COACH_TYPES, type BaseCoachType, baseOf, COACH_TYPES, type CoachModelType } from './coach-model'

type PlanType = 'A' | 'B' | 'C'
type Kind = keyof typeof rakePlan.kinds
interface PlanCoach {
  type: PlanType
  south: Kind[]
  north: Kind[]
}

/**
 * Each model's length along Z in its own frame (rail level, the cab or south end toward
 * +Z), coupler face to coupler face, or to the nose on a cab coach. coach-model.test.ts
 * holds these to the baked models.
 */
const BASE_EXTENT: Record<BaseCoachType, { minZ: number; maxZ: number }> = {
  A: { minZ: -10.67, maxZ: 10.67 },
  B: { minZ: -10.67, maxZ: 10.67 },
  C: { minZ: -11.82, maxZ: 12.943 },
  'C-plain': { minZ: -11.82, maxZ: 11.82 },
}
/** An AC coach is coupled as its base coach is (its deeper gangway bellows meet the next one's). */
export const COACH_EXTENT = Object.fromEntries(COACH_TYPES.map((t) => [t, BASE_EXTENT[baseOf(t)]])) as Record<
  CoachModelType,
  { minZ: number; maxZ: number }
>

/**
 * How many of a type's doorways (per side, in its own order from the +Z end) are in its
 * south half and how many in its north half, when it stands the right way round.
 * coach-model.test.ts holds these to scripts/coach/layout.json.
 */
export const DOOR_HALVES: Record<PlanType, [south: number, north: number]> = {
  A: [2, 2],
  B: [1, 2],
  C: [2, 2],
}

/** The livery's style per Compartment kind (`Door k style` in coach.py, 0–8). */
export const DOOR_STYLE: Record<Kind, number> = {
  general: 0,
  first: 1,
  divyangjan: 2,
  'ladies-second': 3,
  'ladies-first': 6,
  senior: 7,
  luggage: 8,
}

/**
 * An AC Rake runs the same Plan, but an AC local has no classes: only its ladies' and
 * divyangjan compartments are marked (textures.mjs AC_STYLES); the rest are plain.
 */
export const AC_DOOR_STYLE: Record<Kind, number> = {
  general: 0,
  first: 0,
  divyangjan: 2,
  'ladies-second': 3,
  'ladies-first': 3,
  senior: 0,
  luggage: 0,
}

export interface RakeCoach {
  /** The model: an inner C is drawn as C-plain, with no cab (an AC Rake draws each as its `-ac` twin). */
  type: BaseCoachType
  /** Stands with its +Z end toward Virar (the Virar-end Unit runs A B C). */
  turned: boolean
  /** Style of each doorway in the model's own order, four per coach, 0 past its last. */
  doorStyles: [number, number, number, number]
  /** Metres from the Rake's Churchgate end to the model's origin. */
  originM: number
  /**
   * Which of its ends are shut, in its own frame (1 its +Z end, 2 its −Z end): an AC coach
   * is open through its bellows to the next, but not into a motor coach's equipment-room
   * end, which is closed (the B model's +Z end), nor that end itself, whose coach is built
   * so. coach-fleet.ts draws each end open or shut by it.
   */
  shutEnds: number
}

const UNIT = 3

function build(cars: RakeLength, ac: boolean): RakeCoach[] {
  const style = ac ? AC_DOOR_STYLE : DOOR_STYLE
  const plan = (rakePlan.plans as Record<string, PlanCoach[]>)[String(cars)]
  if (!plan) throw new Error(`no Rake Plan for ${cars} coaches`)
  let cursor = 0
  const coaches: RakeCoach[] = plan.map((c, i) => {
    // An AC Rake's motor coach stands the other way round: its closed equipment-room end
    // (its +Z end) toward the trailer, so that is the end shut, while the cab coach's
    // coupled end stays open through to the motor coach (the maintainer, #179).
    const turned = i >= plan.length - UNIT !== (ac && c.type === 'B')
    const end = i === 0 || i === plan.length - 1
    const type: BaseCoachType = c.type === 'C' && !end ? 'C-plain' : c.type
    // Doors from the coach's south end, split into its halves; a half with fewer kinds
    // than doors gives the rest of its doors its last kind.
    // Turned, the coach's own south half faces Virar.
    const [ownSouth, ownNorth] = DOOR_HALVES[c.type]
    const [nSouth, nNorth] = turned ? [ownNorth, ownSouth] : [ownSouth, ownNorth]
    const fromSouth = [
      ...Array.from({ length: nSouth }, (_, j) => c.south[Math.min(j, c.south.length - 1)]),
      ...Array.from({ length: nNorth }, (_, j) => c.north[Math.min(j, c.north.length - 1)]),
    ].map((k) => style[k])
    // The model counts from its +Z end, which faces south unless it is turned.
    const own = turned ? fromSouth.reverse() : fromSouth
    const doorStyles = [0, 1, 2, 3].map((k) => own[k] ?? 0) as RakeCoach['doorStyles']
    const { minZ, maxZ } = COACH_EXTENT[type]
    const southReach = turned ? -minZ : maxZ
    const originM = cursor + southReach
    cursor += maxZ - minZ
    return { type, turned, doorStyles, originM, shutEnds: 0 }
  })
  // The end of each coach that faces a motor coach's closed end: a coach's +Z end faces
  // south (toward i - 1) unless it is turned; the motor coach's closed end is its +Z end.
  const south = (c: RakeCoach) => (c.turned ? 2 : 1)
  const north = (c: RakeCoach) => (c.turned ? 1 : 2)
  coaches.forEach((c, i) => {
    const s = coaches[i - 1]
    const n = coaches[i + 1]
    if (s?.type === 'B' && south(s) !== 1) c.shutEnds |= south(c)
    if (n?.type === 'B' && south(n) === 1) c.shutEnds |= north(c)
  })
  return coaches
}

const RAKES: Record<RakeLength, readonly RakeCoach[]> = { 12: build(12, false), 15: build(15, false) }
const AC_RAKES: Record<RakeLength, readonly RakeCoach[]> = { 12: build(12, true), 15: build(15, true) }

/** The coaches of a Rake, Churchgate end first; an AC Rake's with only its ladies' and divyangjan doors marked. */
export function rakeCoaches(cars: RakeLength, ac = false): readonly RakeCoach[] {
  return (ac ? AC_RAKES : RAKES)[cars]
}

/** A Rake's length, nose to nose. */
export function rakeLengthM(cars: RakeLength): number {
  const last = RAKES[cars][RAKES[cars].length - 1]
  return last.originM + (last.turned ? COACH_EXTENT[last.type].maxZ : -COACH_EXTENT[last.type].minZ)
}

/** The most coaches of each model any Rake holds: the Fleet's instance capacity per Rake. */
export const MOST_PER_RAKE: Record<CoachModelType, number> = (() => {
  const most: Record<BaseCoachType, number> = { A: 0, B: 0, C: 0, 'C-plain': 0 }
  for (const coaches of Object.values(RAKES)) {
    const n: Record<BaseCoachType, number> = { A: 0, B: 0, C: 0, 'C-plain': 0 }
    for (const c of coaches) n[c.type]++
    for (const t of BASE_COACH_TYPES) most[t] = Math.max(most[t], n[t])
  }
  // An AC Rake is the same Plan in the AC models.
  return Object.fromEntries(COACH_TYPES.map((t) => [t, most[baseOf(t)]])) as Record<CoachModelType, number>
})()
