/**
 * Monsoon rain (#75): streaks falling in a box in front of the camera only, so it
 * costs one draw of a few thousand lines wherever the camera is. The drops are
 * anchored in the world, the box only wraps them round the camera, so moving
 * through the rain does not drag it along; and the box scales with how far the
 * camera is from what it looks at, so rain shows from the cab and from above.
 */
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, type LineSegments, ShaderMaterial, Vector3, MathUtils } from 'three'

const WHITE = new Color(1, 1, 1)

const DROPS = 24000
/** Metres a second: heavy monsoon rain, leaning with the onshore wind from the sea (west, −x). */
const FALL = new Vector3(1.6, -9, 0.4)

const vertexShader = /* glsl */ `
  attribute float aEnd;
  attribute float aSeed;
  uniform vec3 uCam;
  uniform float uSize;
  uniform float uTime;
  uniform vec3 uFall;
  varying float vFade;
  varying float vEnd;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    // Each drop's place in a world-anchored lattice, wrapped into the box round the camera.
    vec3 p = position * uSize + uFall * uTime;
    vec3 q = mod(p - uCam + 0.5 * uSize, uSize) - 0.5 * uSize;
    // A streak: its tail behind it along the fall, longer seen from farther.
    // Each drop its own length and brightness, so the rain reads as drops, not a grid of lines.
    q -= aEnd * normalize(uFall) * uSize * 0.01 * (0.6 + 0.8 * fract(aSeed * 7.31));
    vFade = (1.0 - smoothstep(0.25, 0.5, length(q) / uSize)) * (0.35 + 0.65 * aSeed);
    vEnd = aEnd;
    gl_Position = projectionMatrix * viewMatrix * vec4(uCam + q, 1.0);
    // The scene's depth buffer is logarithmic: without this the drops are tested against the wrong depths.
    #include <logdepthbuf_vertex>
  }
`
const fragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying float vFade;
  varying float vEnd;
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    // Bright at the drop's head, fading along its streak.
    gl_FragColor = vec4(uColor, uOpacity * vFade * (1.0 - 0.85 * vEnd));
  }
`

/** `sky`: the horizon's colour, which the drops catch, lifted toward white. */
export function Rain({ brightness, sky }: { brightness: number; sky: string }) {
  const lines = useRef<LineSegments>(null)
  const { geometry, material } = useMemo(() => {
    const pos = new Float32Array(DROPS * 6)
    const end = new Float32Array(DROPS * 2)
    const seeds = new Float32Array(DROPS * 2)
    // A fixed scatter, so a reload rains the same.
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < DROPS; i++) {
      const x = rand(), y = rand(), z = rand()
      pos.set([x, y, z, x, y, z], i * 6)
      end.set([0, 1], i * 2)
      const k = rand()
      seeds.set([k, k], i * 2)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(pos, 3))
    geometry.setAttribute('aEnd', new BufferAttribute(end, 1))
    geometry.setAttribute('aSeed', new BufferAttribute(seeds, 1))
    const material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: {
        uCam: { value: new Vector3() },
        uSize: { value: 40 },
        uTime: { value: 0 },
        uFall: { value: FALL },
        uOpacity: { value: 0.3 },
        uColor: { value: new Color() },
      },
    })
    return { geometry, material }
  }, [])

  material.uniforms.uOpacity.value = 0.12 + 0.3 * brightness
  ;(material.uniforms.uColor.value as Color).set(sky).lerp(WHITE, 0.45)

  useFrame(({ camera, controls, clock }) => {
    const u = material.uniforms
    u.uTime.value = clock.elapsedTime
    // The box sits between the camera and what it looks at, where rain can be seen falling.
    const target = (controls as { target?: Vector3 } | null)?.target
    const viewDist = target ? camera.position.distanceTo(target) : camera.position.y
    u.uSize.value = MathUtils.clamp(viewDist * 0.8, 30, 900)
    // Ahead of the camera, and low: a follow view's target floats tens of metres up,
    // and rain is seen against the ground as much as the sky.
    u.uCam.value.copy(camera.position)
    if (target) u.uCam.value.lerp(target, 0.45)
    u.uCam.value.y = camera.position.y - 0.3 * u.uSize.value
  })

  return <lineSegments ref={lines} geometry={geometry} material={material} frustumCulled={false} renderOrder={2} />
}
