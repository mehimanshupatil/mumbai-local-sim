/**
 * The sky, as one dome around the camera (#77): drawn after everything solid,
 * so only the pixels the land, sea and trains leave are shaded. Its horizon is
 * daylight.skyColor, the fog's colour, so land, sea and sky meet without a
 * seam; above it the sky deepens to daylight.zenithColor. On it: the sun, its
 * disc and a glow that takes the sun's colour (red at the horizon); the moon
 * where it really is, lit on the side facing the sun so it shows its phase;
 * stars once the sky is dark, fewer toward the horizon and fewest over the
 * city's glow on the land side; and slowly drifting cumulus, lit by the sun
 * or moon, whose cover and greyness the weather sets (CLOUDS).
 */
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { BackSide, Color, type Mesh, ShaderMaterial, Vector3, MathUtils } from 'three'
import type { Daylight } from './daylight'
import type { Weather } from '../sim/weather'

/** Cloud cover 0–1 and how grey 0–1, per weather: winter's few white cumulus; the monsoon's low grey sheet. */
export const CLOUDS: Record<Weather, { cover: number; grey: number }> = {
  sunny: { cover: 0.28, grey: 0 },
  rain: { cover: 0.9, grey: 0.85 },
}

// Dev affordance: set the clouds from the console (window.clouds.sunny.cover = 0).
declare global {
  interface Window {
    clouds?: typeof CLOUDS
  }
}
if (import.meta.env.DEV && typeof window !== 'undefined') window.clouds = CLOUDS

/** How big the moon and sun look: about twice true size, as the eye judges them near the horizon. */
const MOON_RADIUS_RAD = 0.009
const SUN_RADIUS_RAD = 0.008

const vertexShader = /* glsl */ `
  varying vec3 vDir;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vDir = world.xyz - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * world;
    #include <logdepthbuf_vertex>
    // Never clipped: the dome sits near the far plane, and with the cab's 5 cm near
    // plane its depth is within float rounding of it, so whole triangles were clipped
    // on some frames as the camera moved and the sky flickered to the clear colour.
    // Its depth is written in the fragment shader instead, at the very back.
    gl_Position.z = 0.0;
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uMoonDir;
  uniform vec3 uAmbient;
  uniform float uSunUp;      // 0 sun below the horizon … 1 above
  uniform float uTwilight;   // 0 … 1 through dawn and dusk: the band along the horizon toward the sun
  uniform float uDark;       // 0 day … 1 night dark enough for stars
  uniform float uCover;
  uniform float uGrey;
  uniform float uTime;
  uniform float uSunR;
  uniform float uMoonR;
  varying vec3 vDir;
  #include <logdepthbuf_pars_fragment>

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
    return v;
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec3 dir = normalize(vDir);
    float h = dir.y;
    float up = max(h, 0.0);

    // The dome: fog colour at the horizon, deepening upward.
    vec3 col = mix(uHorizon, uZenith, pow(up, 0.45));

    // City glow over Mumbai: warm, low, on the land side (east, +x), after dark.
    float land = 0.55 + 0.45 * clamp(dir.x * 1.5, -1.0, 1.0);
    float glow = uDark * land * exp(-up * 9.0);
    col += vec3(0.32, 0.17, 0.08) * glow * 0.55;

    // Stars: a sparse field on the sphere, thinned near the horizon and over the glow.
    vec3 cell = floor(dir * 420.0);
    float s = hash3(cell);
    float star = step(0.9965, s) * pow((s - 0.9965) / 0.0035, 3.0);
    star *= uDark * smoothstep(0.03, 0.35, h) * (1.0 - 0.8 * glow);

    // The sun: disc, and a glow in its colour, both above the horizon only.
    float mu = dot(dir, uSunDir);
    float ang = acos(clamp(mu, -1.0, 1.0));
    // Near the horizon the sun looks bigger and deeper orange, as a setting sun does.
    float low = 1.0 - smoothstep(0.0, 0.2, uSunDir.y);
    float sunR = uSunR * (1.0 + 1.2 * low);
    float sunDisc = 1.0 - smoothstep(sunR * 0.85, sunR, ang);
    float sunGlow = exp(-ang * 9.0) * 0.45 + exp(-ang * 2.2) * 0.18;
    col += uSunColor * sunGlow * uSunUp;
    // Dawn and dusk (#234): a wide warm band low along the horizon on the sun's
    // side, there before it rises and after it sets, rosier higher up.
    vec2 viewFlat = normalize(dir.xz + vec2(1e-5));
    vec2 sunFlat = normalize(uSunDir.xz + vec2(1e-5));
    float toward = max(dot(viewFlat, sunFlat), 0.0);
    float band = uTwilight * (0.35 + 0.65 * toward * toward) * exp(-max(h, 0.0) * 7.0);
    col += vec3(0.30, 0.14, 0.12) * uTwilight * toward * exp(-max(h, 0.0) * 3.0) * 0.25;

    // The moon: a lit sphere, its terminator from the sun's direction.
    float mAng = acos(clamp(dot(dir, uMoonDir), -1.0, 1.0));
    float onMoon = 1.0 - smoothstep(uMoonR * 0.9, uMoonR, mAng);
    vec3 moon = vec3(0.0);
    if (onMoon > 0.0) {
      vec3 right = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
      vec3 upv = cross(right, uMoonDir);
      vec2 p = vec2(dot(dir - uMoonDir, right), dot(dir - uMoonDir, upv)) / uMoonR;
      vec3 n = p.x * right + p.y * upv - sqrt(max(0.0, 1.0 - dot(p, p))) * uMoonDir;
      float lit = smoothstep(-0.08, 0.08, dot(n, uSunDir));
      float mare = 0.82 + 0.18 * noise(p * 3.0 + 5.0);
      moon = vec3(0.93, 0.92, 0.86) * (lit * mare + 0.04) * onMoon * smoothstep(-0.01, 0.02, h);
    }

    // Cumulus on a plane overhead, drifting; thin toward the horizon so the haze takes over.
    vec2 uv = dir.xz / max(h, 0.04) * 0.9 + vec2(uTime * 0.004, uTime * 0.0015);
    float d = fbm(uv * 1.6);
    float cloud = smoothstep(1.0 - uCover - 0.12, 1.0 - uCover + 0.18, d) * smoothstep(0.02, 0.2, h);
    float shade = 0.72 + 0.28 * smoothstep(0.35, 0.8, fbm(uv * 1.6 + uSunDir.xz * 0.12));
    // Lit by the sun while it is up or just down, then by the moon and, from below, the city.
    float twilight = (1.0 - uSunUp) * (1.0 - uDark);
    vec3 lightCol = uSunColor * (1.2 * uSunUp + 0.35 * twilight) + uAmbient * 0.55
      + vec3(0.10, 0.12, 0.16) * uDark + vec3(0.32, 0.17, 0.08) * uDark * 0.1;
    vec3 cloudCol = mix(lightCol * shade, vec3(0.42, 0.44, 0.47) * (lightCol * 0.6 + 0.15), uGrey);
    cloudCol += uSunColor * sunGlow * uSunUp * 0.6; // silver lining toward the sun

    // A halo round the moon, through thin cloud too.
    float halo = exp(-mAng * 60.0) * 0.12 * uDark * smoothstep(-0.01, 0.02, h);
    vec3 sky = col + star + moon * (1.0 - cloud * 0.8) + vec3(0.75, 0.8, 0.9) * halo;
    sky = mix(sky, cloudCol, cloud * 0.92);
    // Haze: the last few degrees above the horizon fade into the fog colour.
    sky = mix(uHorizon, sky, smoothstep(-0.005, 0.06, h));
    // The twilight band lies over the haze too: orange right at the horizon.
    sky = mix(sky, uSunColor, clamp(band * 0.8, 0.0, 0.85));
    // The disc last, over the haze and the band, so a setting sun shows right down to the horizon.
    sky += uSunColor * sunDisc * uSunUp * (1.0 - cloud * 0.85) * mix(2.5, 1.25, low) * step(0.0, h);
    gl_FragColor = vec4(sky, 1.0);
    // Behind everything drawn: the far end of the depth range, 0 in a reversed buffer.
    #ifdef USE_REVERSED_DEPTH_BUFFER
    gl_FragDepth = 0.0;
    #else
    gl_FragDepth = 1.0;
    #endif
    #include <colorspace_fragment>
  }
`

const toUnit = (p: [number, number, number]) => new Vector3(...p).normalize()

export function SkyDome({ daylight, radius }: { daylight: Daylight; radius: number }) {
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uHorizon: { value: new Color() },
          uZenith: { value: new Color() },
          uSunDir: { value: new Vector3(0, 1, 0) },
          uTwilight: { value: 0 },
          uSunColor: { value: new Color() },
          uMoonDir: { value: new Vector3(0, 1, 0) },
          uAmbient: { value: new Color() },
          uSunUp: { value: 1 },
          uDark: { value: 0 },
          uCover: { value: 0 },
          uGrey: { value: 0 },
          uTime: { value: 0 },
          uSunR: { value: SUN_RADIUS_RAD },
          uMoonR: { value: MOON_RADIUS_RAD },
        },
      }),
    [],
  )

  const u = material.uniforms
  u.uHorizon.value.set(daylight.skyColor)
  u.uZenith.value.set(daylight.zenithColor)
  u.uSunDir.value.copy(toUnit(daylight.skySunPos))
  // The glow keeps the sun's own colour, red at the horizon; its light is daylight's.
  u.uSunColor.value.set(daylight.sunGlowColor)
  u.uMoonDir.value.copy(toUnit(daylight.moonPos))
  u.uAmbient.value.set(daylight.ambientColor).multiplyScalar(daylight.ambientIntensity)
  const e = daylight.sun.elevationDeg
  u.uSunUp.value = MathUtils.clamp((e + 1.5) / 3, 0, 1)
  u.uDark.value = MathUtils.clamp((-e - 6) / 8, 0, 1)
  u.uTwilight.value = MathUtils.smoothstep(e, -11, -5) * (1 - MathUtils.smoothstep(e, 3, 9)) * (daylight.weather === 'rain' ? 0.3 : 1)

  const weather = daylight.weather
  const mesh = useRef<Mesh>(null)
  useFrame(({ camera, clock }) => {
    u.uTime.value = clock.elapsedTime
    u.uCover.value = CLOUDS[weather].cover
    u.uGrey.value = CLOUDS[weather].grey
    mesh.current?.position.copy(camera.position)
  })

  // Drawn after every solid thing, so only the sky's own pixels are shaded.
  return (
    <mesh ref={mesh} material={material} renderOrder={1e6} frustumCulled={false}>
      <sphereGeometry args={[radius, 48, 24]} />
    </mesh>
  )
}
