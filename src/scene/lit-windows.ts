/**
 * Lit windows on the city's buildings at night (#117), drawn in the building
 * material's shader rather than modelled: each wall is cut into storeys of
 * LEVEL_M and bays of BAY_M, each bay a window, about a third of them lit, by a
 * hash of the bay, its storey and the wall's facing, a warm tube light or now
 * and then a cool one. Faded in with `userData.night.value` (0 day … 1 night).
 * Where a bay shrinks under a pixel the pattern gives way to its average, so
 * distant walls glow evenly instead of shimmering.
 */
import type { MeshStandardMaterial } from 'three'
import { LEVEL_M } from './city-geometry'

const BAY_M = 3
/** Share of windows lit. */
const LIT = 0.32
/** A lit window's brightness. */
const GLOW = 0.9

export function litWindows(material: MeshStandardMaterial): MeshStandardMaterial {
  const night = { value: 0 }
  material.userData.night = night
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWinPos;\nvarying vec3 vWinNormal;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvWinPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWinNormal = normalize(mat3(modelMatrix) * objectNormal);',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWinPos;\nvarying vec3 vWinNormal;\nuniform float uNight;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        if (uNight > 0.0) {
          vec3 n = normalize(vWinNormal);
          float wall = 1.0 - smoothstep(0.25, 0.4, abs(n.y));
          vec2 t = normalize(vec2(-n.z, n.x) + 1e-6);
          vec2 g = vec2(dot(vWinPos.xz, t) / ${BAY_M.toFixed(1)}, vWinPos.y / ${LEVEL_M.toFixed(2)});
          vec2 f = fract(g);
          vec3 id = vec3(floor(g), floor(atan(n.z, n.x) * 4.0));
          float h = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float win = step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.78) * step(h, ${LIT.toFixed(2)});
          vec2 w = fwidth(g);
          float far = smoothstep(0.25, 0.7, max(w.x, w.y));
          float glow = mix(win, ${(LIT * 0.56 * 0.48).toFixed(4)}, far);
          vec3 warm = mix(vec3(1.0, 0.74, 0.45), vec3(0.78, 0.88, 1.0), step(0.85, fract(h * 7.13)));
          totalEmissiveRadiance += warm * glow * wall * uNight * ${GLOW.toFixed(2)};
        }`,
      )
  }
  material.customProgramCacheKey = () => 'lit-windows'
  return material
}
