/**
 * The live controls in the followed Rake's leading cab (#131): the speedometer's needle
 * shows the train's speed, the master controller leans forward as it powers, the brake
 * handle comes back as it brakes and the brake gauge's needle rises with it. The parts
 * are left out of every other coach (coach-fleet.ts draws only the static cab), so this
 * draws them once, posed in the leading cab as Fleet drew it this frame
 * (followed-rake.ts), each turned about its own pivot (cab.py writes them, cab-live.json).
 * Fleet must stay mounted before this, as before CameraRig.
 */
import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import { Group, Matrix4, Mesh, Vector3, MathUtils } from 'three'
import { CAB_LIVE_PARTS, type CabLivePart, type CoachModel, type CoachModelType } from './coach-model'
import { followedRake } from './followed-rake'

/** The speedometer's scale: 0 to this, over SWEEP of the dial. */
const FULL_KMH = 120
const SWEEP = (270 * Math.PI) / 180
/** How far the controller leans at full power and the brake handle comes back at full brake. */
const CONTROLLER_TILT = (25 * Math.PI) / 180
const BRAKE_TILT = (30 * Math.PI) / 180
/** The brake gauge's needle at full brake. */
const PRESSURE_SWEEP = (180 * Math.PI) / 180
/** Accelerations, m/s², read as full power and full brake. */
const FULL_POWER = 0.8
const FULL_BRAKE = 1.0
/** How quickly the handles follow (per second): a driver's hand, not a switch. */
const FOLLOW = 3

interface Built {
  group: Group
  parts: Map<CabLivePart, { group: Group; pivot: Vector3; axis: Vector3 }>
}

function build(model: CoachModel): Built | null {
  if (!model.live) return null
  const group = new Group()
  group.matrixAutoUpdate = false
  const parts: Built['parts'] = new Map()
  for (const name of CAB_LIVE_PARTS) {
    const pieces = model.parts.get(name)
    const at = model.live[name]
    if (!pieces || !at) continue
    const g = new Group()
    g.matrixAutoUpdate = false
    for (const p of pieces) g.add(new Mesh(p.geometry, p.material))
    group.add(g)
    parts.set(name, { group: g, pivot: new Vector3(...at.pivot), axis: new Vector3(...at.axis).normalize() })
  }
  return { group, parts }
}

const toPivot = new Matrix4()
const turn = new Matrix4()
const back = new Matrix4()

export function CabControls() {
  const root = useMemo(() => new Group(), [])
  const built = useMemo(() => new Map<CoachModelType, Built | null>(), [])
  const state = useMemo(() => ({ speed: 0, power: 0, brake: 0, shown: null as Built | null }), [])

  useFrame((_, delta) => {
    const coaches = followedRake.coaches
    const lead = coaches.length ? (followedRake.dirSign === 1 ? coaches[coaches.length - 1] : coaches[0]) : undefined
    const model = lead ? followedRake.cabModels.get(lead.type) : undefined
    let b: Built | null | undefined = model ? built.get(model.type) : null
    if (model && b === undefined) {
      b = build(model)
      built.set(model.type, b)
    }
    if (state.shown !== (b ?? null)) {
      if (state.shown) root.remove(state.shown.group)
      if (b) root.add(b.group)
      state.shown = b ?? null
    }
    if (!b || !lead) return
    b.group.matrix.copy(lead.matrix)
    b.group.matrixWorldNeedsUpdate = true

    // Power and brake from the change in speed; standing at a platform, the brake held on.
    const dt = Math.max(delta, 1e-3)
    const accel = (followedRake.speedMps - state.speed) / dt
    state.speed = followedRake.speedMps
    const stopped = followedRake.dwelling || followedRake.speedMps < 0.1
    const power = stopped ? 0 : MathUtils.clamp(accel / FULL_POWER, 0, 1)
    const brake = stopped ? 0.4 : MathUtils.clamp(-accel / FULL_BRAKE, 0, 1)
    const k = 1 - Math.exp(-FOLLOW * dt)
    state.power += (power - state.power) * k
    state.brake += (brake - state.brake) * k

    const kmh = followedRake.speedMps * 3.6
    const angles: Record<CabLivePart, number> = {
      cab_speed: -Math.min(1, kmh / FULL_KMH) * SWEEP,
      cab_pressure: -state.brake * PRESSURE_SWEEP,
      cab_controller: -state.power * CONTROLLER_TILT,
      cab_brake: state.brake * BRAKE_TILT,
    }
    for (const [name, p] of b.parts) {
      toPivot.makeTranslation(p.pivot.x, p.pivot.y, p.pivot.z)
      turn.makeRotationAxis(p.axis, angles[name])
      back.makeTranslation(-p.pivot.x, -p.pivot.y, -p.pivot.z)
      p.group.matrix.multiplyMatrices(toPivot, turn).multiply(back)
      p.group.matrixWorldNeedsUpdate = true
    }
  })

  return <primitive object={root} />
}
