/**
 * The disc around the camera where the track kit lays real track
 * (TrackKit.tsx): the textured rail ribbon (RailwayContext.tsx) is not drawn
 * inside it, so the two never show at once. TrackKit moves it; radius 0 is no
 * disc (the camera too high for the near track to matter).
 */
import { Vector2, type Material } from 'three'

export const nearTrackDisc = {
  uNearCentre: { value: new Vector2() },
  uNearRadius: { value: 0 },
}

/** A material that discards its fragments inside the near-track disc. */
export function holedForNearTrack<M extends Material>(m: M): M {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNearCentre = nearTrackDisc.uNearCentre
    shader.uniforms.uNearRadius = nearTrackDisc.uNearRadius
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vNearXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvNearXZ = (modelMatrix * vec4(transformed, 1.0)).xz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vNearXZ;\nuniform vec2 uNearCentre;\nuniform float uNearRadius;')
      .replace('void main() {', 'void main() {\n  if (distance(vNearXZ, uNearCentre) < uNearRadius) discard;')
  }
  m.customProgramCacheKey = () => 'near-track-hole'
  return m
}
