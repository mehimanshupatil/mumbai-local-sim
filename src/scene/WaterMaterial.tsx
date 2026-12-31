import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { MathUtils } from 'three'
import type { Daylight } from './daylight'
import { RIPPLE_MAX, rippleTexture } from './sea-ripples'
import { surfaceWetness } from './surface-weather'
import { WATER_GLSL, type WaterMask } from './water-mask'

/**
 * The sea and the creeks (#269): a flat plane whose pixels are cut to the
 * shore by the water mask (water-mask.ts), shaded as water.
 *
 * - Waves: a few long swells worked out per pixel, warped so their fronts
 *   bend, and the chop from a tile of small waves' slopes made once at load
 *   (sea-ripples.ts) laid twice at two sizes; their slopes bend the normal (the
 *   plane itself stays flat). What is too small to draw (a swell under a few
 *   pixels, the tile's mips) widens the glint instead, so the sea keeps its
 *   sparkle far off without shimmering.
 * - Colour: the water's body by depth and kind, then the sky it mirrors
 *   (Schlick's fresnel, the horizon below the zenith by the reflected ray), the
 *   sun's or moon's glint on top.
 * - Depth and kind, from the mask's own blurred levels: near the shore (a
 *   level of ~100 m) breakers and foam, within a few hundred metres (~400 m)
 *   shallow, silty water, and where there is land both sides a couple of kilometres out, a
 *   creek: murky, calm, no breakers, as the tidal creeks and mangroves are.
 * - Weather: in rain greyer, calmer and the glint dulled; the haze is the
 *   scene's own fog, as on the land, so the two fade alike.
 */

/** The long swells: direction (unit, x east, z south), wavelength in metres, height over length. */
const SWELLS = [
  { dir: [0.94, 0.34], len: 74, slope: 0.012 },
  { dir: [0.8, -0.6], len: 41, slope: 0.0147 },
  { dir: [0.99, 0.12], len: 23, slope: 0.0173 },
  { dir: [0.62, 0.78], len: 15, slope: 0.02 },
]
function swellGlsl({ dir, len }: (typeof SWELLS)[number]): string {
  const k = (2 * Math.PI) / len
  return `vec4(${(dir[0] * k).toFixed(5)}, ${(dir[1] * k).toFixed(5)}, ${Math.sqrt(9.81 * k).toFixed(5)}, ${len.toFixed(1)})`
}

const VERT = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }
`

const FRAG = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunI;
  uniform vec3 uGlintDir;
  uniform vec3 uGlint;
  uniform float uNight;
  uniform float uWet;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uAmbient;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uCreek;
  uniform sampler2D uCreekMap;
  uniform sampler2D uRipples;
  varying vec3 vWorldPos;
  ${WATER_GLSL}

  // How much of a blurred level of the mask round xz is water (0 to 1), carried
  // on past the mask's edge as waterAt is.
  float coverAt(vec2 xz, float lod) {
    vec2 uv = (xz - uWaterBox.xy) * uWaterBox.zw;
    if (uv.x > 1.0) return 0.0;
    if (uv.y < 0.0 || uv.y > 1.0) lod = max(lod, 6.0);
    return textureLod(uWater, clamp(uv, 0.0, 1.0), lod).r;
  }

  // The long swells, mostly from the west-south-west, onshore (the chop is the ripple
  // tile, sea-ripples.ts): per swell its wavenumber along x and z, its deep-water angular
  // speed sqrt(g k) and its wavelength in metres; SWELL_SLOPE its steepest slope.
  const int WAVES = ${SWELLS.length};
  const vec4 WAVE[WAVES] = vec4[](
    ${SWELLS.map(swellGlsl).join(',\n    ')}
  );
  // The ripple tile's size in metres; uRippleMax maps its texels back to slopes.
  const float RIPPLE_M = 23.0;
  // The size the tile's noise channel is laid at, for the swells' warp.
  const float WARP_M = 2400.0;
  const float SWELL_SLOPE[WAVES] = float[](${SWELLS.map((w) => (w.slope * 2 * Math.PI).toFixed(4)).join(', ')});
  uniform float uRippleMax;

  void main() {
    // Off the plate, only over water: the skirt's land lies below the plane (water-mask.ts).
    if (!onPlate(vWorldPos.xz) && waterAt(vWorldPos.xz) < 0.5) discard;
    #include <logdepthbuf_fragment>
    vec2 p = vWorldPos.xz;
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    // Metres a pixel covers here, larger at a grazing look.
    float foot = length(fwidth(p));

    float shore = coverAt(p, 1.5);
    float cover = coverAt(p, 3.5);
    float shallow = 1.0 - smoothstep(0.55, 1.0, cover);
    // A creek (sea-creek.ts): land on both sides a couple of kilometres out. Past the mask's east edge, land.
    vec2 cuv = (p - uWaterBox.xy) * uWaterBox.zw;
    float creek = cuv.x > 1.0 ? 0.0 : texture2D(uCreekMap, clamp(cuv, 0.0, 1.0)).r;
    float calm = mix(1.0, 0.35, creek) * mix(1.0, 0.6, uWet) * mix(1.0, 0.55, shallow * (1.0 - creek) * 0.6);

    // Slopes of the waves too big to blur away, and how much detail was lost to it.
    vec2 slope = vec2(0.0);
    float lost = 0.0;
    // A warp bending the swells' fronts, so they don't line up into stripes: the tile's smooth
    // noise, a few hundred metres across.
    float warp = texture2D(uRipples, p / WARP_M).b * 11.0;
    for (int i = 0; i < WAVES; i++) {
      vec4 wv = WAVE[i];
      // Faded out where it is smaller than a few pixels, its slope going to the glint's width.
      float seen = 1.0 - smoothstep(wv.w * 0.06, wv.w * 0.25, foot);
      float a = SWELL_SLOPE[i] * calm;
      slope += wv.xy * (a / length(wv.xy) * cos(dot(wv.xy, p) - wv.z * uTime + float(i) * 1.7 + warp)) * seen;
      lost += (1.0 - seen) * a;
    }
    // The chop: the ripple tile drifting downwind, turned off the swells' line, its repeat
    // broken by the swells' warp; the mips average it away with distance. One tap: each
    // texture read over the whole sea costs the frame about a millisecond.
    vec2 q = mat2(0.96, 0.28, -0.28, 0.96) * p / RIPPLE_M + vec2(0.9, 0.3) * uTime / RIPPLE_M * 1.9 + warp * 0.02;
    vec2 r = (texture2D(uRipples, q).rg * 2.0 - 1.0) * uRippleMax;
    slope += r * mat2(0.96, 0.28, -0.28, 0.96) * calm;
    // What the mips averaged away goes to the glint's width, as the swells' does.
    lost += 0.16 * smoothstep(RIPPLE_M / 512.0, RIPPLE_M / 32.0, foot) * calm;
    vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

    float cosV = max(dot(viewDir, n), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
    vec3 refl = reflect(-viewDir, n);
    vec3 sky = mix(uHorizon, uZenith, sqrt(clamp(refl.y, 0.0, 1.0)));

    vec3 sun = normalize(uSunDir);
    // The body of the water: deep, silty near the shore, murky up the creeks;
    // lit by the sky and, a little, the sun through it.
    vec3 body = mix(uDeep, uShallow, shallow);
    body = mix(body, uCreek, creek);
    body = mix(body, vec3(dot(body, vec3(0.33))), uWet * 0.5);
    body *= uAmbient + uSunColor * (0.5 * uSunI * max(sun.y, 0.0));

    vec3 col = mix(body, sky, fres);

    // The glint: tight on a smooth patch, wide where the detail is too small to
    // draw, so a far sea still sparkles as a broad sheen toward the sun.
    float rough = clamp(lost * 4.0 + smoothstep(0.05, 1.5, foot) * 0.35 + uWet * 0.4 + creek * 0.15, 0.0, 1.0);
    float shine = mix(260.0, 24.0, rough);
    vec3 h = normalize(normalize(uGlintDir) + viewDir);
    float spec = pow(max(dot(n, h), 0.0), shine) * (shine + 8.0) / 60.0;
    // Added after the haze (below): the sun's path stays bright through it, toward a low sun most of all.
    vec3 glintC = uGlint * spec * fres * mix(1.0, 0.2, uWet);

    // Breakers: bands of foam running in to the shore (the mask's blur rising
    // toward the water), broken up along it; none in the creeks or far off.
    float band = smoothstep(0.97, 0.62, shore) * (1.0 - creek) * (1.0 - smoothstep(6.0, 40.0, foot));
    float run = mix(shore, cover, 0.5) * 34.0 - uTime * 0.55;
    float broken = sin(p.x * 0.11 + sin(p.y * 0.07) * 3.0) * sin(p.y * 0.13 + uTime * 0.2);
    float foam = band * smoothstep(0.55, 0.95, sin(run) * 0.5 + 0.5 + broken * 0.25);
    foam = max(foam, band * smoothstep(0.85, 0.65, shore) * 0.8);
    vec3 foamCol = (uAmbient + uSunColor * uSunI * max(sun.y, 0.0) * 0.8) * 0.85;
    col = mix(col, foamCol, foam);

    // Foam hides the glint where it lies.
    glintC *= 1.0 - foam;
    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
    #ifdef USE_FOG
      gl_FragColor.rgb += glintC * (1.0 - fogFactor * 0.7);
    #else
      gl_FragColor.rgb += glintC;
    #endif
  }
`

const DEEP = new THREE.Color('#123f52')
const MOON_GLINT = new THREE.Color('#c4d2f0')
const SHALLOW = new THREE.Color('#4c6a5e')
const CREEK = new THREE.Color('#53573c')

export function WaterMaterial({ daylight, water }: { daylight: Daylight; water: WaterMask }) {
  const ref = useRef<THREE.ShaderMaterial>(null)
  const ripples = useMemo(() => rippleTexture(), [])
  useEffect(() => () => ripples.dispose(), [ripples])
  // DEV: window.sea.on = false hides the sea, to measure what it costs.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { sea?: object }
    w.sea = {
      get on() {
        return ref.current?.visible ?? false
      },
      set on(v: boolean) {
        if (ref.current) ref.current.visible = v
      },
    }
    return () => {
      delete w.sea
    }
  }, [])

  const uniforms = useMemo(
    () =>
      THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uSunColor: { value: new THREE.Color() },
          uSunI: { value: 1 },
          uGlintDir: { value: new THREE.Vector3(0, 1, 0) },
          uGlint: { value: new THREE.Color() },
          uNight: { value: 0 },
          uWet: { value: 0 },
          uHorizon: { value: new THREE.Color() },
          uZenith: { value: new THREE.Color() },
          uAmbient: { value: new THREE.Color() },
          uDeep: { value: DEEP },
          uShallow: { value: SHALLOW },
          uCreek: { value: CREEK },
          uCreekMap: { value: null },
          uRipples: { value: null },
          uRippleMax: { value: RIPPLE_MAX },
          uWater: { value: null },
          uWaterBox: { value: new THREE.Vector4() },
        },
      ]),
    [],
  )
  // merge() clones textures' uniforms; the mask is set here, by reference.
  uniforms.uWater.value = water.texture
  uniforms.uWaterBox.value = water.box
  uniforms.uCreekMap.value = water.creek
  uniforms.uRipples.value = ripples

  useFrame(({ clock }) => {
    const u = ref.current?.uniforms
    if (!u) return
    u.uTime.value = clock.elapsedTime
    u.uSunDir.value.set(daylight.sunPos[0], daylight.sunPos[1], daylight.sunPos[2]).normalize()
    u.uNight.value = daylight.night
    u.uWet.value = surfaceWetness.wet
    u.uSunColor.value.set(daylight.sunColor)
    u.uSunI.value = daylight.sunIntensity / 3
    // The glint is of the sun or moon itself, where the sky draws it, not the key light (held up in twilight).
    const sunUp = MathUtils.smoothstep(daylight.sun.elevationDeg, -0.8, 1.5)
    if (sunUp > 0) {
      u.uGlintDir.value.set(...daylight.skySunPos)
      u.uGlint.value.set(daylight.sunGlowColor).multiplyScalar(sunUp * (1.4 + daylight.sunIntensity * 0.5))
    } else {
      u.uGlintDir.value.set(...daylight.moonPos)
      const moonUp = MathUtils.smoothstep(daylight.moon.elevationDeg, -0.5, 3)
      u.uGlint.value.set(MOON_GLINT).multiplyScalar(0.5 * daylight.moon.illuminated * moonUp)
    }
    u.uHorizon.value.set(daylight.skyColor)
    u.uZenith.value.set(daylight.zenithColor)
    u.uAmbient.value.set(daylight.ambientColor).multiplyScalar(daylight.ambientIntensity)
  })

  return <shaderMaterial ref={ref} vertexShader={VERT} fragmentShader={FRAG} uniforms={uniforms} fog />
}
