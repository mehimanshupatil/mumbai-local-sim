/**
 * Where the followed Rake was drawn this frame, coach by coach, for the camera to ride
 * it. Fleet works out each coach's pose (the pull-up to the platform, the room the train
 * ahead leaves) and is the only place that does, so it writes them here and CameraRig
 * reads them. Fleet is mounted before CameraRig in Scene.tsx, so its frame runs first
 * and the camera sits on this frame's train, not last frame's.
 */
import { Matrix4 } from 'three'
import type { CoachModel, CoachModelType } from './coach-model'

export interface FollowedCoach {
  type: CoachModelType
  turned: boolean
  /** The coach's model frame in the world: +Z its cab or south end. */
  matrix: Matrix4
}

export const followedRake = {
  /** The Service CameraRig wants posed; null when not following one. */
  id: null as string | null,
  /** Coaches as drawn this frame, Churchgate end first; empty if the Rake was not drawn. */
  coaches: [] as FollowedCoach[],
  /** 1 running down (toward Virar), -1 up; parked Rakes count as down. */
  dirSign: 1,
  parked: false,
  /** The driver's eye in a cab coach's own frame, once the models are loaded. */
  cabCamera: null as Matrix4 | null,
  /** The cab camera's vertical field of view, degrees. */
  cabFovDeg: 60,
  /** Its speed this frame, and whether it stands at a platform with its doors open. */
  speedMps: 0,
  dwelling: false,
  /** The cab coach models with live controls, by type (CabControls draws them in the leading cab). */
  cabModels: new Map<CoachModelType, CoachModel>(),
}

const pool: Matrix4[] = []

/** Fleet: the followed Rake's coaches for this frame. */
export function publishFollowed(i: number, type: CoachModelType, turned: boolean, matrix: Matrix4): void {
  const m = (pool[i] ??= new Matrix4()).copy(matrix)
  followedRake.coaches[i] = { type, turned, matrix: m }
}
