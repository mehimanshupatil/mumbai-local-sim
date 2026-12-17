/**
 * The Rake body's material: the model's own vertex colours, lit like the
 * rest of the scene, with its window glass (tagged `_WINDOW` by
 * `pnpm bake:rake`) dark by day and lit after dark.
 *
 * The supplied model paints its windows lit orange around the clock. Here the
 * glass takes a dark tint, and `uNight` brings the painted light back as
 * emission — not every window, and not the same ones coach to coach: each
 * window is hashed off its place along the body and the vehicle's own seed,
 * so a night Rake is not twelve identical glowing bars.
 */
import { DoubleSide, InstancedBufferAttribute, type BufferGeometry, MeshStandardMaterial } from 'three'

/** Per-instance attribute: a vehicle's own seed, set by Fleet. */
export const SEED_ATTRIBUTE = 'aSeed'
/** Window glass by day, before the scene's light. */
const GLASS = 'vec3(0.035, 0.045, 0.055)'
/** Window pitch along a body, roughly: one hash cell per window. */
const WINDOW_PITCH_M = 1.2
/** Share of windows dark at night, and how much a lit one varies in brightness. */
const DARK_SHARE = 0.2
const LIT_SPREAD = 0.35
/** How bright a lit window is at full night, against the painted colour. */
const LIT_GAIN = 1.4

export function buildBodyMaterial(): {
  material: MeshStandardMaterial
  uniforms: { uNight: { value: number } }
} {
  const uniforms = { uNight: { value: 0 } }
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, side: DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uniforms.uNight
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float _window;
attribute float ${SEED_ATTRIBUTE};
varying float vWindow;
varying float vLit;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vWindow = _window;
// One cell per window along the body, a separate row each side.
float cell = floor(position.z / ${WINDOW_PITCH_M.toFixed(2)}) + 97.0 * step(0.0, position.x);
float h = fract(sin(cell * 12.9898 + ${SEED_ATTRIBUTE} * 78.233) * 43758.5453);
vLit = step(${DARK_SHARE.toFixed(2)}, h) * (${(1 - LIT_SPREAD).toFixed(2)} + ${LIT_SPREAD.toFixed(2)} * fract(h * 7.0));`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNight;
varying float vWindow;
varying float vLit;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 windowLight = diffuseColor.rgb;
diffuseColor.rgb = mix(diffuseColor.rgb, ${GLASS}, vWindow);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += windowLight * vWindow * vLit * uNight * ${LIT_GAIN.toFixed(1)};`,
      )
  }
  return { material, uniforms }
}

/** Give a vehicle geometry its per-instance seed slot, for `capacity` instances. */
export function addSeedAttribute(geometry: BufferGeometry, capacity: number): InstancedBufferAttribute {
  const seeds = new InstancedBufferAttribute(new Float32Array(capacity), 1)
  geometry.setAttribute(SEED_ATTRIBUTE, seeds)
  return seeds
}
