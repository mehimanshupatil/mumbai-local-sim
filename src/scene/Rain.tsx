/**
 * Monsoon rain (#75): streaks falling in a box in front of the camera only, so it
 * costs one draw of a few thousand lines wherever the camera is. The drops are
 * anchored in the world, the box only wraps them round the camera, so moving
 * through the rain does not drag it along; and the box scales with how far the
 * camera is from what it looks at, so rain shows from the cab and from above.
 */
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { AdditiveBlending, BufferAttribute, BufferGeometry, type LineSegments, ShaderMaterial, Vector3, MathUtils } from 'three'

const DROPS = 24000
/** Metres a second: heavy monsoon rain, leaning with the onshore wind from the sea (west, −x). */
const FALL = new Vector3(1.6, -9, 0.4)

const vertexShader = /* glsl */ `
  attribute float aEnd;
  uniform vec3 uCam;
  uniform float uSize;
  uniform float uTime;
  uniform vec3 uFall;
  varying float vFade;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    // Each drop's place in a world-anchored lattice, wrapped into the box round the camera.
    vec3 p = position * uSize + uFall * uTime;
    vec3 q = mod(p - uCam + 0.5 * uSize, uSize) - 0.5 * uSize;
    // A streak: its tail behind it along the fall, longer seen from farther.
    q -= aEnd * normalize(uFall) * uSize * 0.01;
    vFade = 1.0 - smoothstep(0.25, 0.5, length(q) / uSize);
    gl_Position = projectionMatrix * viewMatrix * vec4(uCam + q, 1.0);
    // The scene's depth buffer is logarithmic: without this the drops are tested against the wrong depths.
    #include <logdepthbuf_vertex>
  }
`
const fragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying float vFade;
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    gl_FragColor = vec4(vec3(0.78, 0.82, 0.86), uOpacity * vFade);
  }
`

export function Rain({ brightness }: { brightness: number }) {
  const lines = useRef<LineSegments>(null)
  const { geometry, material } = useMemo(() => {
    const pos = new Float32Array(DROPS * 6)
    const end = new Float32Array(DROPS * 2)
    // A fixed scatter, so a reload rains the same.
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < DROPS; i++) {
      const x = rand(), y = rand(), z = rand()
      pos.set([x, y, z, x, y, z], i * 6)
      end.set([0, 1], i * 2)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(pos, 3))
    geometry.setAttribute('aEnd', new BufferAttribute(end, 1))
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
      },
    })
    return { geometry, material }
  }, [])

  material.uniforms.uOpacity.value = 0.08 + 0.2 * brightness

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
