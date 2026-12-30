/**
 * The simulation core seam: (network, services, simTime) → TrainState[].
 * Pure and deterministic; no React or three.js.
 *
 * A ServiceDef expands once into a Timetable (per-stop arrive/depart times
 * from the motion profile plus dwell); trainStates() then answers any
 * simTime from it. Same inputs always give the same states.
 */
import { haversineM } from '../data/geo'
import { lineAt, type LineSwitch } from './line-switch'
import type { NetworkData } from '../data/network-types'
import type { SimTime } from './clock'
import { easedLegProfile, legProfile, type LegProfile } from './kinematics'
import { isHarbourLine, type Direction, type RakeLength, type ServiceDef, type ServiceType, type TrainState } from './types'

/**
 * EMU performance — one profile for all v1 service types. Calibrated against
 * real WR inter-station runtimes (data/Mumbai Local Train Dataset.csv):
 * effective cruise below the stock's 80 km/h top speed, gentle curves and
 * signal caution folded in. Total Churchgate→Dahanu within ~5% of published.
 */
const VMAX_MPS = 15.5 // ~56 km/h effective
const ACCEL_MPS2 = 0.5
const DECEL_MPS2 = 0.7
export const DWELL_S = 30

/**
 * Terminated-rake parking at a real yard (ticket #17), instead of vanishing
 * the instant a service ends. Bounded rather than for the rest of the sim
 * day: real yards cycle through far more stock than they can hold at once
 * (this line runs ~1,321 daily services through 4 yards), so an unbounded
 * park would eventually try to render nearly every service that ever ran
 * simultaneously. Capacity is resolved per yard in trainStates() — freshest
 * arrival first, same "vanish" fate as before ticket #17 for anything past
 * capacity, just delayed by up to PARK_DURATION_S.
 */
export const PARK_DURATION_S = 50 * 60
/**
 * Stabling roads per car shed, each holding one Rake (#128): what the bake
 * picks from OSM's yard tracks, the shed's own roads first.
 */
export const YARD_CAPACITY = 10
/**
 * A Rake's night at its shed (#128): one whose run ends from NIGHT_FROM_S on
 * (and goes on to no other) stays parked there for the rest of the sim day;
 * one whose first run of the day starts by MORNING_BY_S stood there since
 * midnight. Unbounded by PARK_DURATION_S, still bounded by YARD_CAPACITY.
 */
export const NIGHT_FROM_S = 21 * 3600
export const MORNING_BY_S = 7 * 3600

/** The real yard nearest a station, for routing a terminated service. */
function nearestYardId(network: NetworkData, stationId: string): string | null {
  const station = network.stations.find((s) => s.id === stationId)
  if (!station || network.yards.length === 0) return null
  let bestId: string | null = null
  let bestD = Infinity
  for (const y of network.yards) {
    const d = haversineM([station.lon, station.lat], [y.lon, y.lat])
    if (d < bestD) {
      bestD = d
      bestId = y.id
    }
  }
  return bestId
}

export interface TimetableStop {
  id: string
  /** Its Station's chainage. */
  chainageM: number
  /**
   * Where the train's cab stands there (#256): its stop mark on the Line it is
   * on, a terminal road's nose, or where a Rake turned round stood
   * (src/sim/stop-cabs.ts); the Station's chainage where none is set. The
   * train runs between these, so where it is in the sim is where it is drawn.
   */
  cabM?: number
  arriveT: SimTime
  departT: SimTime
}

/** Where a train's cab stands at a halt (TimetableStop.cabM). */
export const cabOf = (stop: TimetableStop): number => stop.cabM ?? stop.chainageM

/**
 * The only fields a built Timetable actually reads back out of its source
 * (see stateOf below) — deliberately narrower than ServiceDef so a
 * Timetable can be built from something that isn't one (a real schedule
 * already carries its own per-stop times, not a single departureTime +
 * stopIds to expand via kinematics).
 */
interface TrainIdentity {
  id: string
  serviceType: ServiceType
  /** Coaches in the Rake (see src/sim/types.ts RakeLength). */
  cars: RakeLength
  direction: Direction
  /** The Line this Service is booked on — see src/sim/types.ts LINE_*. */
  lineId: number
  /** Real yard nearest this service's terminating station, for parking once
   * the run ends (ticket #17); null if no yard is within a sane distance. */
  homeYardId: string | null
  /** Real yard nearest this service's originating station, for parking
   * before departure (ticket #17) instead of teleporting onto the line. */
  originYardId: string | null
}

export interface Timetable {
  def: TrainIdentity
  stops: TimetableStop[]
  /** Motion profile of the leg leaving stop i. */
  legs: LegProfile[]
  endT: SimTime
  /** The turnback chain (linkTimetables): set only where the Rake carries on or came from another run. */
  chain?: TurnbackChain
  /** The roads it leaves from and arrives at, at termini that have them (src/sim/terminal-roads.ts). */
  roads?: { from: string | null; to: string | null }
  /** Where it runs on the other Line of its direction (src/sim/line-switch.ts, #205). */
  switches?: LineSwitch[]
}

/** How a Timetable's Rake links to the runs before and after it (src/sim/turnback.ts). */
export interface TurnbackChain {
  /** The first Service of the Rake's chain. */
  rakeId: string
  /** The Line of the run this Rake worked before, which it arrived on; null if none. */
  fromLineId: number | null
  /** When the next run's Rake comes alive at its origin (its first stop's arriveT); null if none. */
  nextArriveT: SimTime | null
}

/**
 * Link each Timetable to the run its Rake works next (`next`, arriving id →
 * departing id, from linkTurnbacks): the Rake stands at its last stop until
 * the next run takes it over, never going to the yard in between; the next
 * run never waits in its origin yard, since its Rake is already standing at
 * the platform.
 */
export function linkTimetables(timetables: Timetable[], next: Map<string, string>): Timetable[] {
  const byId = new Map(timetables.map((tt) => [tt.def.id, tt]))
  const prev = new Map([...next].map(([a, d]) => [d, a]))
  const head = (id: string) => {
    let h = id
    for (let p = prev.get(h); p !== undefined; p = prev.get(h)) h = p
    return h
  }
  return timetables.map((tt) => {
    const id = tt.def.id
    const before = prev.get(id)
    const after = next.get(id)
    if (before === undefined && after === undefined) return tt
    const p = before === undefined ? undefined : byId.get(before)
    const n = after === undefined ? undefined : byId.get(after)
    return {
      ...tt,
      chain: { rakeId: head(id), fromLineId: p ? p.def.lineId : null, nextArriveT: n ? n.stops[0].arriveT : null },
    }
  })
}

export function buildTimetable(network: NetworkData, def: ServiceDef): Timetable {
  const byId = new Map(network.stations.map((s) => [s.id, s]))
  const stops: TimetableStop[] = []
  const legs: LegProfile[] = []
  const dwellS = def.dwellS ?? DWELL_S
  // The rake dwells at the origin platform before departureTime, so the
  // actual departure from the first stop is exactly def.departureTime.
  let t = def.departureTime - dwellS
  for (let i = 0; i < def.stopIds.length; i++) {
    const station = byId.get(def.stopIds[i])
    if (!station) throw new Error(`unknown station id: ${def.stopIds[i]}`)
    const arriveT = t
    const departT = arriveT + dwellS
    stops.push({ id: station.id, chainageM: station.chainageM, arriveT, departT })
    if (i < def.stopIds.length - 1) {
      const next = byId.get(def.stopIds[i + 1])
      if (!next) throw new Error(`unknown station id: ${def.stopIds[i + 1]}`)
      const leg = legProfile(
        Math.abs(next.chainageM - station.chainageM),
        VMAX_MPS,
        ACCEL_MPS2,
        DECEL_MPS2,
      )
      legs.push(leg)
      t = departT + leg.durationS
    }
  }
  const identity: TrainIdentity = {
    id: def.id,
    serviceType: def.serviceType,
    cars: def.cars ?? 12,
    direction: def.direction,
    lineId: def.lineId,
    homeYardId: nearestYardId(network, def.stopIds[def.stopIds.length - 1]),
    originYardId: nearestYardId(network, def.stopIds[0]),
  }
  return { def: identity, stops, legs, endT: stops[stops.length - 1].departT }
}

export interface RealStop {
  stationId: string
  /** Departure at the origin / arrival everywhere else, from the real PTT. */
  t: SimTime
}

/**
 * Build a Timetable directly from a real timetable's known per-stop times
 * (src/data/western-real-timetable.json) — no kinematics involved, since we
 * already have the true inter-station duration for every leg. Follows the
 * same dwell convention as buildTimetable: the origin dwells before its
 * printed time (treated as departure); every other stop dwells after its
 * printed time (treated as arrival).
 */
export function buildRealTimetable(
  network: NetworkData,
  identity: Omit<TrainIdentity, 'homeYardId' | 'originYardId' | 'cars'> & { cars?: number | null },
  realStops: RealStop[],
  dwellS = DWELL_S,
): Timetable {
  const byId = new Map(network.stations.map((s) => [s.id, s]))
  const stops: TimetableStop[] = realStops.map((s, i) => {
    const station = byId.get(s.stationId)
    if (!station) throw new Error(`unknown station id: ${s.stationId}`)
    return i === 0
      ? { id: station.id, chainageM: station.chainageM, arriveT: s.t - dwellS, departT: s.t }
      : { id: station.id, chainageM: station.chainageM, arriveT: s.t, departT: s.t + dwellS }
  })
  const legs = stops.slice(0, -1).map((stop, i) => {
    const next = stops[i + 1]
    // Guard only — PTT times are printed to the minute, so a tight real gap
    // is possible in principle, but none of the 19,494 legs in the current
    // baked data actually reach this floor (checked directly against
    // src/data/western-real-timetable.json).
    const durationS = Math.max(5, next.arriveT - stop.departT)
    return easedLegProfile(Math.abs(next.chainageM - stop.chainageM), durationS)
  })
  const def: TrainIdentity = {
    ...identity,
    // The PTT books 12 or 15; a Service it is silent on runs 12.
    cars: identity.cars === 15 ? 15 : 12,
    // A Harbour Rake comes from and goes back to its own Route, beyond ours: it
    // appears at its first stop and leaves after its last, never in our sheds.
    homeYardId: isHarbourLine(identity.lineId) ? null : nearestYardId(network, realStops[realStops.length - 1].stationId),
    originYardId: isHarbourLine(identity.lineId) ? null : nearestYardId(network, realStops[0].stationId),
  }
  return { def, stops, legs, endT: stops[stops.length - 1].departT }
}

/**
 * All trains' states at simTime. Services outside their run window vanish —
 * unless they end within reach of a real yard, in which case they park for
 * up to PARK_DURATION_S (see stateOf), bounded per yard to YARD_CAPACITY
 * concurrent rakes: this second pass resolves that capacity across every
 * timetable at once (stateOf only sees its own), freshest arrival first.
 */
export function trainStates(timetables: Timetable[], simTime: SimTime): TrainState[] {
  const raw: { state: TrainState; parkedAt: SimTime }[] = []
  for (const tt of timetables) {
    const state = stateOf(tt, simTime)
    if (!state) continue
    // The moment this rake entered the yard: for a terminated run that's
    // when it stopped running (tt.endT); for a not-yet-departed run it's
    // the start of its bounded pre-departure window. Either way, higher =
    // more recently parked.
    const parkedAt = simTime < tt.stops[0].arriveT ? tt.stops[0].arriveT - PARK_DURATION_S : tt.endT
    raw.push({ state, parkedAt })
  }

  const byYard = new Map<string, typeof raw>()
  for (const r of raw) {
    if (!r.state.parkedYardId) continue
    const group = byYard.get(r.state.parkedYardId)
    if (group) group.push(r)
    else byYard.set(r.state.parkedYardId, [r])
  }
  const slotById = new Map<string, number>()
  for (const group of byYard.values()) {
    group.sort((a, b) => b.parkedAt - a.parkedAt) // most recently parked first
    group.slice(0, YARD_CAPACITY).forEach((r, i) => slotById.set(r.state.id, i))
  }

  const out: TrainState[] = []
  for (const { state } of raw) {
    if (!state.parkedYardId) {
      out.push(state)
      continue
    }
    const slot = slotById.get(state.id)
    if (slot === undefined) continue // past yard capacity — vanishes, as before #17
    out.push({ ...state, parkedSlot: slot })
  }
  return out
}

function stateOf(tt: Timetable, simTime: SimTime): TrainState | null {
  const { def, stops, legs } = tt
  const sign = def.direction === 'down' ? 1 : -1
  const chain = tt.chain
  const base = {
    id: def.id,
    serviceType: def.serviceType,
    cars: def.cars,
    direction: def.direction,
    lineId: def.lineId,
    bookedLineId: def.lineId,
    switches: tt.switches ?? null,
    rakeId: chain?.rakeId ?? def.id,
    turning: false,
    turnedFrom: chain && chain.fromLineId !== null ? { stationId: stops[0].id, lineId: chain.fromLineId } : null,
    fromRoad: tt.roads?.from ?? null,
    toRoad: tt.roads?.to ?? null,
  }
  if (simTime < stops[0].arriveT) {
    // A Rake turned round here stands at the platform as its last run until now.
    if (chain && chain.fromLineId !== null) return null
    const first = stops[0]
    const overnight = first.arriveT <= MORNING_BY_S
    if (!def.originYardId || (!overnight && simTime < first.arriveT - PARK_DURATION_S)) return null
    return {
      ...base,
      chainageM: cabOf(first),
      dwelling: true,
      nextStopId: first.id,
      lastStopId: first.id,
      speedMps: 0,
      legDistanceM: 0,
      parkedYardId: def.originYardId,
      parkedSlot: null, // resolved across services by trainStates()
    }
  }
  if (simTime >= tt.endT) {
    const last = stops[stops.length - 1]
    // Turning round: standing at the platform until the next run takes it over.
    if (chain && chain.nextArriveT !== null)
      return simTime < chain.nextArriveT
        ? {
            ...base,
            chainageM: cabOf(last),
            dwelling: true,
            turning: true,
            nextStopId: last.id,
            lastStopId: last.id,
            speedMps: 0,
            legDistanceM: 0,
            parkedYardId: null,
            parkedSlot: null,
          }
        : null
    const overnight = tt.endT >= NIGHT_FROM_S
    if (!def.homeYardId || (!overnight && simTime >= tt.endT + PARK_DURATION_S)) return null
    return {
      ...base,
      chainageM: cabOf(last),
      dwelling: true,
      nextStopId: last.id,
      lastStopId: last.id,
      speedMps: 0,
      legDistanceM: 0,
      parkedYardId: def.homeYardId,
      parkedSlot: null, // resolved across services by trainStates()
    }
  }
  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i]
    if (simTime < stop.departT) {
      // Dwelling (or waiting to depart the origin) at stop i.
      return {
        ...base,
        lineId: lineAt(def.lineId, tt.switches, stop.chainageM),
        chainageM: cabOf(stop),
        dwelling: simTime >= stop.arriveT,
        nextStopId: stop.id,
        lastStopId: i > 0 && simTime < stop.arriveT ? stops[i - 1].id : stop.id,
        speedMps: 0,
        legDistanceM: 0,
        parkedYardId: null,
        parkedSlot: null,
      }
    }
    const isLast = i === stops.length - 1
    if (!isLast && simTime < stops[i + 1].arriveT) {
      // On the leg between stop i and stop i+1.
      const { distanceM, speedMps } = legs[i].at(simTime - stop.departT)
      const chainageM = cabOf(stop) + sign * distanceM
      return {
        ...base,
        lineId: lineAt(def.lineId, tt.switches, chainageM),
        chainageM,
        dwelling: false,
        nextStopId: stops[i + 1].id,
        lastStopId: stop.id,
        speedMps,
        legDistanceM: distanceM,
        parkedYardId: null,
        parkedSlot: null,
      }
    }
  }
  return null
}
