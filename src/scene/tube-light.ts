/**
 * The platforms' tube lights after dark, as light on the platforms themselves:
 * each material given withTubeLight() adds, to its diffuse light, the light of
 * the TUBES tubes nearest the camera (PlatformKit moves them), falling off with
 * the square of the distance and turned by the surface's facing. Real point
 * lights would be evaluated by every material in the scene, the city and the
 * terrain too (measured: a 17 ms frame became 90 ms with 16 of them); this
 * costs only the platform's own fragments, a few lines a tube.
 */
import { Vector3, type Material, type MeshStandardMaterial } from 'three'

/** How many tubes light the platforms at once. */
export const TUBES = 8

/** Shared by every lit material: the tubes' world positions, and their strength (0 by day). */
export const TUBE_UNIFORMS = {
  uTubes: { value: Array.from({ length: TUBES }, () => new Vector3(0, -1e4, 0)) },
  uTubeLight: { value: 0 },
}

/** A material lit by the tubes too, in place (chained onto its own onBeforeCompile). Idempotent. */
export function withTubeLight<M extends Material>(m: M): M {
  const std = m as unknown as MeshStandardMaterial
  if (!std.isMeshStandardMaterial || m.userData.tubeLit) return m
  m.userData.tubeLit = true
  const prev = m.onBeforeCompile.bind(m)
  const prevKey = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = (shader, renderer) => {
    prev(shader, renderer)
    shader.uniforms.uTubes = TUBE_UNIFORMS.uTubes
    shader.uniforms.uTubeLight = TUBE_UNIFORMS.uTubeLight
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTubeWorld;\nvarying vec3 vTubeNormal;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 tw = vec4(transformed, 1.0);
          vec3 tn = objectNormal;
          #ifdef USE_INSTANCING
            tw = instanceMatrix * tw;
            tn = mat3(instanceMatrix) * tn;
          #endif
          vTubeWorld = (modelMatrix * tw).xyz;
          vTubeNormal = mat3(modelMatrix) * tn;
        }`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTubeWorld;\nvarying vec3 vTubeNormal;\nuniform vec3 uTubes[${TUBES}];\nuniform float uTubeLight;`)
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (uTubeLight > 0.0) {
          vec3 n = normalize(vTubeNormal);
          float lit = 0.0;
          for (int i = 0; i < ${TUBES}; i++) {
            vec3 l = uTubes[i] - vTubeWorld;
            float d2 = dot(l, l);
            // Light from below reaches the roof's underside too: half-facing for surfaces facing away.
            lit += (0.15 + 0.85 * max(dot(n, l * inversesqrt(d2)), 0.0)) / (d2 + 1.0);
          }
          reflectedLight.directDiffuse += diffuseColor.rgb * uTubeLight * lit;
        }`,
      )
  }
  m.customProgramCacheKey = () => `${prevKey()}|tube-lit`
  m.needsUpdate = true
  return m
}
