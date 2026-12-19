/**
 * The disc around the camera where real track is drawn (TrackKit.tsx): the
 * textured rail ribbon (RailwayContext.tsx) is not drawn inside it and the
 * real track not outside, so the two meet at its edge and never show at once.
 * TrackKit moves it with the camera; radius 0 is no disc.
 */
import { Vector2, type Material } from 'three'

export const nearTrackDisc = {
  uNearCentre: { value: new Vector2() },
  uNearRadius: { value: 0 },
}

/**
 * A material that discards its fragments inside the disc (`inside`: the ribbon)
 * or outside it (`outside`: the real track).
 */
export function holedForNearTrack<M extends Material>(m: M, keep: 'outside' | 'inside' = 'outside'): M {
  const test = keep === 'outside' ? '<' : '>='
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNearCentre = nearTrackDisc.uNearCentre
    shader.uniforms.uNearRadius = nearTrackDisc.uNearRadius
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vNearXZ;').replace(
      '#include <project_vertex>',
      `#include <project_vertex>
vec4 nearWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
nearWorld = instanceMatrix * nearWorld;
#endif
vNearXZ = (modelMatrix * nearWorld).xz;`,
    )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vNearXZ;\nuniform vec2 uNearCentre;\nuniform float uNearRadius;')
      .replace('void main() {', `void main() {\n  if (distance(vNearXZ, uNearCentre) ${test} uNearRadius) discard;`)
  }
  m.customProgramCacheKey = () => `near-track-${keep}`
  return m
}
