/**
 * The platforms' tube lights after dark, as light on the platforms themselves.
 * Each built Station gets a light map once (tubeLightMap): a top-down grid over
 * its tubes, every cell holding the light all of them shed on the floor below,
 * falling off with the square of the distance. Each material given
 * withTubeLight() reads the map of the Station it stands in and adds that light
 * to its diffuse, turned by the surface's facing and its height against the
 * tubes'. So every platform of a Station shown is lit end to end, at the cost
 * of a texture read, where real point lights would be evaluated by every
 * material in the scene, the city and the terrain too (measured: a 17 ms frame
 * became 90 ms with 16 of them). Up to LIT_MAPS Stations' maps are bound at
 * once, the nearest the camera (PlatformKit chooses them).
 */
import { COACH_HW_M, TRAIN_REACH_M, TRAIN_RUNS, TRAIN_UNIFORMS } from './train-glow'
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat, Vector4, type Material, type MeshStandardMaterial } from 'three'

/** How many Stations' light maps are bound at once. */
export const LIT_MAPS = 4
/** A light map's cell, metres. */
const CELL_M = 0.5
/** A tube lights the floor out to this, falling to nothing at the edge. */
const REACH_M = 16
/** How far below a tube the floor lies, for the map (the roof's height over the platform). */
const FLOOR_BELOW_M = 3.5
/** How much of the light on the floor comes back up off it (a platform's pale paving, about a third). */
const BOUNCE = 0.35
/** A coach's windows' middle over the rail (scripts/coach/layout.json's WIN_LO–WIN_HI). */
const WINDOW_Y_M = 2.45
/** The windows' light, warmer than the tubes'. */
const WINDOW_COLOUR = '1.0, 0.95, 0.85'

/** A Station's light map, and where it lies: its corner (x, z), the inverse of its size, and the tubes' height. */
export interface TubeLightMap {
  texture: DataTexture
  rect: Vector4
  tubeY: number
}

const blank = new DataTexture(new Uint16Array([0]), 1, 1, RedFormat, HalfFloatType)
blank.needsUpdate = true

/** Shared by every lit material: the light maps bound, where each lies, the tubes' heights, and the strength (0 by day). */
export const TUBE_UNIFORMS = {
  uLitMap: { value: Array.from({ length: LIT_MAPS }, () => blank as DataTexture) },
  uLitRect: { value: Array.from({ length: LIT_MAPS }, () => new Vector4(0, 0, 0, 0)) },
  uLitY: { value: new Vector4(0, 0, 0, 0) },
  uTubeLight: { value: 0 },
  /** With farGlow: the light on a platform's top where no Station's map reaches (0 by day). */
  uFarGlow: { value: 0 },
  /** The light under a foot-over-bridge's roof from its own tubes, all along it (0 by day). */
  uFobGlow: { value: 0 },
}

/** The light map of a Station's tubes (x, y, z in turn); null if it has none. */
export function tubeLightMap(tubes: Float32Array): TubeLightMap | null {
  if (!tubes.length) return null
  let x0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let z1 = -Infinity
  let ySum = 0
  for (let i = 0; i < tubes.length; i += 3) {
    x0 = Math.min(x0, tubes[i])
    x1 = Math.max(x1, tubes[i])
    z0 = Math.min(z0, tubes[i + 2])
    z1 = Math.max(z1, tubes[i + 2])
    ySum += tubes[i + 1]
  }
  x0 -= REACH_M
  z0 -= REACH_M
  x1 += REACH_M
  z1 += REACH_M
  const w = Math.ceil((x1 - x0) / CELL_M) + 1
  const d = Math.ceil((z1 - z0) / CELL_M) + 1
  const light = new Float32Array(w * d)
  const h2 = FLOOR_BELOW_M * FLOOR_BELOW_M
  const r = Math.ceil(REACH_M / CELL_M)
  for (let i = 0; i < tubes.length; i += 3) {
    const cx = (tubes[i] - x0) / CELL_M
    const cz = (tubes[i + 2] - z0) / CELL_M
    for (let j = Math.max(0, Math.floor(cz - r)); j <= Math.min(d - 1, Math.ceil(cz + r)); j++)
      for (let k = Math.max(0, Math.floor(cx - r)); k <= Math.min(w - 1, Math.ceil(cx + r)); k++) {
        const dd = ((k - cx) ** 2 + (j - cz) ** 2) * CELL_M * CELL_M
        if (dd >= REACH_M * REACH_M) continue
        const edge = 1 - dd / (REACH_M * REACH_M)
        light[j * w + k] += (edge * edge) / (dd + h2 + 1)
      }
  }
  const half = new Uint16Array(light.length)
  for (let i = 0; i < light.length; i++) half[i] = DataUtils.toHalfFloat(light[i])
  const texture = new DataTexture(half, w, d, RedFormat, HalfFloatType)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return { texture, rect: new Vector4(x0, z0, 1 / (w * CELL_M), 1 / (d * CELL_M)), tubeY: ySum / (tubes.length / 3) }
}

/** Bind these Stations' maps, nearest first, at most LIT_MAPS. */
export function bindTubeLightMaps(maps: TubeLightMap[]) {
  for (let i = 0; i < LIT_MAPS; i++) {
    const m = maps[i]
    TUBE_UNIFORMS.uLitMap.value[i] = m?.texture ?? blank
    if (m) TUBE_UNIFORMS.uLitRect.value[i].copy(m.rect)
    else TUBE_UNIFORMS.uLitRect.value[i].set(0, 0, 0, 0)
    TUBE_UNIFORMS.uLitY.value.setComponent(i, m?.tubeY ?? 0)
  }
}

/**
 * A material lit by the tubes too, in place (chained onto its own onBeforeCompile). Idempotent.
 * With farGlow, its upward faces outside every bound map glow by uFarGlow, as a Station's
 * platforms seen from afar, whose kit and map are not built (the platforms' ribbons).
 * Without trains, it takes no light from the trains' windows (the coaches: they fill the view
 * from beside a train, and the loop over the runs cost a quarter of such a frame).
 */
export function withTubeLight<M extends Material>(m: M, { farGlow = false, trains = true } = {}): M {
  const std = m as unknown as MeshStandardMaterial
  if (!std.isMeshStandardMaterial || m.userData.tubeLit) return m
  m.userData.tubeLit = true
  const prev = m.onBeforeCompile.bind(m)
  const prevKey = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = (shader, renderer) => {
    prev(shader, renderer)
    shader.uniforms.uLitMap = TUBE_UNIFORMS.uLitMap
    shader.uniforms.uLitRect = TUBE_UNIFORMS.uLitRect
    shader.uniforms.uLitY = TUBE_UNIFORMS.uLitY
    shader.uniforms.uTubeLight = TUBE_UNIFORMS.uTubeLight
    shader.uniforms.uFarGlow = TUBE_UNIFORMS.uFarGlow
    shader.uniforms.uTrainRun = TRAIN_UNIFORMS.uTrainRun
    shader.uniforms.uTrainY = TRAIN_UNIFORMS.uTrainY
    shader.uniforms.uTrainMid = TRAIN_UNIFORMS.uTrainMid
    shader.uniforms.uTrainLight = TRAIN_UNIFORMS.uTrainLight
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
    // Each map read only inside its own rectangle (sampler arrays take constant indices).
    const reads = Array.from(
      { length: LIT_MAPS },
      (_, i) => `
          {
            vec2 uv = (vTubeWorld.xz - uLitRect[${i}].xy) * uLitRect[${i}].zw;
            if (uLitRect[${i}].z > 0.0 && all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)))) {
              floorLit = texture2D(uLitMap[${i}], uv).r;
              tubeY = uLitY[${i}];
            }
          }`,
    ).join('')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vTubeWorld;\nvarying vec3 vTubeNormal;\nuniform sampler2D uLitMap[${LIT_MAPS}];\nuniform vec4 uLitRect[${LIT_MAPS}];\nuniform vec4 uLitY;\nuniform float uTubeLight;\nuniform float uFarGlow;\nuniform vec4 uTrainRun[${TRAIN_RUNS}];\nuniform float uTrainY[${TRAIN_RUNS}];\nuniform vec3 uTrainMid[${TRAIN_RUNS}];\nuniform float uTrainLight;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (uTubeLight > 0.0) {
          float floorLit = 0.0;
          float tubeY = 0.0;
          ${reads}
          vec3 n = normalize(vTubeNormal);
          // The light on the floor here: the tubes', and with farGlow (a platform, and the people on it)
          // never under the glow a platform keeps past its roof's tubes from its own lamps.
          float floorHere = uTubeLight * floorLit;${farGlow ? `
          floorHere = max(floorHere, uFarGlow);` : ''}
          float lit = 0.0;
          if (floorLit > 0.0) {
            float dy = tubeY - vTubeWorld.y;
            // Facing the tubes (up below them, down above them) takes it all; a wall, which the light
            // from overhead strikes at a slant, about a third (the floor's bounce adds to it below).
            // A face turned away (a roof's top, above its tubes) none.
            float toward = n.y * sign(dy);
            float facing = toward < -0.5 ? 0.0 : 0.2 + 0.8 * max(toward, 0.0) + 0.15 * (1.0 - abs(n.y));
            // Nearer the tubes' height than the floor is, brighter, as the falloff would make it.
            // Only a little: a stall's top near the roof glared white at 1.4.
            float near = clamp((${(FLOOR_BELOW_M * FLOOR_BELOW_M + 1).toFixed(2)}) / (dy * dy + 1.0), 0.0, 1.1);
            lit = uTubeLight * floorLit * facing * near;
          }${farGlow ? `
          // A platform's top is lit at least as the floor is.
          if (n.y > 0.5) lit = max(lit, floorHere);` : ''}
          // And the light the lit floor throws back up: a hemisphere light whose ground is the floor
          // here, so sides and undersides take a soft fill (people's legs, a coach's skirt, the rails'
          // webs) and nothing beside a lit floor stands black against it.
          lit += floorHere * ${BOUNCE.toFixed(2)} * (0.6 - 0.4 * n.y);
          reflectedLight.directDiffuse += diffuseColor.rgb * lit;
        }
        // The trains' lit windows (train-glow.ts): each run of coaches a line of light along each
        // side at window height, thrown outward, onto whatever stands beside it; a coach's own
        // body takes none of its own, and nothing inside a coach any (a saloon lit by the train
        // alongside glared white through its windows).
        ${trains ? '' : '#if 0'}
        if (uTrainLight > 0.0) {
          vec3 tn = normalize(vTubeNormal);
          float trainLit = 0.0;
          float outside = 1.0;
          for (int i = 0; i < ${TRAIN_RUNS}; i++) {
            vec2 fromMid = vTubeWorld.xz - uTrainMid[i].xy;
            if (dot(fromMid, fromMid) > uTrainMid[i].z) continue;
            float dy = uTrainY[i] + ${WINDOW_Y_M.toFixed(2)} - vTubeWorld.y;
            if (abs(dy) > ${TRAIN_REACH_M.toFixed(1)}) continue;
            vec4 run = uTrainRun[i];
            vec2 ab = run.zw - run.xy;
            float t = clamp(dot(vTubeWorld.xz - run.xy, ab) / max(dot(ab, ab), 1e-3), 0.0, 1.0);
            vec2 off = vTubeWorld.xz - (run.xy + t * ab);
            float d = length(off);
            float out_ = d - ${COACH_HW_M.toFixed(2)};
            if (out_ < -0.05 && abs(dy) < 2.6) outside = 0.0;
            if (out_ < 0.1 || out_ > ${TRAIN_REACH_M.toFixed(1)}) continue;
            vec3 v = vec3(-off.x / d * out_, dy, -off.y / d * out_);
            float dist2 = dot(v, v);
            if (dist2 > ${(TRAIN_REACH_M * TRAIN_REACH_M).toFixed(1)}) continue;
            float inv = inversesqrt(dist2);
            // Facing the windows, and how square on to them (a window throws its light outward).
            float edge = 1.0 - dist2 / ${(TRAIN_REACH_M * TRAIN_REACH_M).toFixed(1)};
            trainLit += max(dot(tn, v * inv), 0.0) * (out_ * inv) * edge * edge / (dist2 + 3.0);
          }
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(${WINDOW_COLOUR}) * uTrainLight * trainLit * outside;
        }
        ${trains ? '' : '#endif'}`,
      )
  }
  m.customProgramCacheKey = () => `${prevKey()}|tube-lit-map${farGlow ? '-far' : ''}${trains ? '-trains' : ''}`
  m.needsUpdate = true
  return m
}

/**
 * A foot-over-bridge's material lit by its own tubes, which hang under its roof
 * all along it, so evenly (withFobGlow, after withTubeLight, whose world normal
 * it reads): a face turned up or sideways takes the light, one turned down none,
 * but the roof's underside (`under`), which faces the tubes' glow below it.
 */
export function withFobGlow<M extends Material>(m: M, { under = false } = {}): M {
  if (!m.userData.tubeLit || m.userData.fobLit) return m
  m.userData.fobLit = true
  const prev = m.onBeforeCompile.bind(m)
  const prevKey = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = (shader, renderer) => {
    prev(shader, renderer)
    shader.uniforms.uFobGlow = TUBE_UNIFORMS.uFobGlow
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uFobGlow;')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (uFobGlow > 0.0) {
          float ny = normalize(vTubeNormal).y;
          float fobFacing = ${under ? '1.0' : 'ny < -0.5 ? 0.0 : 0.35 + 0.65 * max(ny, 0.0)'};
          reflectedLight.directDiffuse += diffuseColor.rgb * uFobGlow * fobFacing;
        }`,
      )
  }
  m.customProgramCacheKey = () => `${prevKey()}|fob-glow${under ? '-under' : ''}`
  m.needsUpdate = true
  return m
}
