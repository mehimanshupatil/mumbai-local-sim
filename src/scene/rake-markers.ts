/**
 * The far view of a Rake: a small cab front, of fixed screen size, where the
 * Rake is: our cab coach seen nose-on, its body in the service's colour.
 *
 * At real-life scale (ADR 0005) a 3.66 m-wide Rake is under a pixel across
 * from a few kilometres out, and the corridor camera sits tens of kilometres
 * back. Drawing the Rake bigger is what this project stopped doing; a marker
 * keeps every train visible at any distance without touching its geometry.
 *
 * Picking goes by screen distance too: a marker is a few pixels across whatever
 * the camera distance, so a world-space pick tolerance would be far too small
 * up close or far too large far away.
 */
import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  type Intersection,
  PerspectiveCamera,
  Points,
  type Raycaster,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three'

/** Marker height, CSS pixels: big enough to read as a cab. */
export const MARKER_PX = 18
/** How far from a marker's centre, CSS pixels, a click still picks it. */
const PICK_PX = 11

/**
 * Our cab coach nose-on, drawn once: a dark outline so it reads on sea,
 * mudflat and city alike; the body pure white, for the shader to paint in the
 * service's colour; dark windscreens, the violet band, the yellow nose and
 * its two headlights.
 */
function cabTexture(): CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const box = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, r)
      ctx.fillStyle = fill
      ctx.fill()
    }
    box(8, 2, 48, 60, 12, '#1b1b1f') // outline
    box(12, 6, 40, 52, 9, '#ffffff') // body, painted per service
    box(16, 9, 32, 6, 2, '#2a2730') // destination board
    box(16, 18, 15, 15, 2, '#33414f') // windscreens
    box(33, 18, 15, 15, 2, '#33414f')
    box(12, 37, 40, 6, 0, '#5d3b7a') // band
    box(12, 43, 40, 15, 0, '#e9b42a') // nose
    box(8, 54, 48, 8, 0, '#1b1b1f') // buffer beam
    for (const x of [21, 43]) {
      ctx.beginPath()
      ctx.arc(x, 49, 3.2, 0, Math.PI * 2)
      ctx.fillStyle = '#fffbe8'
      ctx.fill()
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

const vertexShader = /* glsl */ `
  attribute vec3 color;
  uniform float uSize;
  varying vec3 vColor;
  void main() {
    vColor = color;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize;
  }
`
const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  void main() {
    vec4 t = texture2D(uMap, vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y));
    if (t.a < 0.5) discard;
    // The body is drawn pure white: paint it in the service's colour.
    float body = step(0.96, min(t.r, min(t.g, t.b)));
    gl_FragColor = vec4(mix(t.rgb, vColor, body), 1.0);
    #include <colorspace_fragment>
  }
`

export class RakeMarkers extends Points<BufferGeometry, ShaderMaterial> {
  /** Drawing-buffer height in CSS pixels, kept current by the caller for picking. */
  viewportHeightPx = 1

  constructor(capacity: number) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(capacity * 3), 3))
    geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(capacity * 3), 3))
    geometry.setDrawRange(0, 0)
    super(
      geometry,
      // Unfogged: the haze is what makes distance read, and a marker is there to
      // cut through it. Drawn over the ground, which would otherwise cut the
      // cab in half where the line runs through a cutting or beyond a rise.
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { uMap: { value: cabTexture() }, uSize: { value: MARKER_PX } },
        depthTest: false,
        depthWrite: false,
      }),
    )
    this.frustumCulled = false
    this.renderOrder = 10
  }

  /** Marker height in drawing-buffer pixels (CSS pixels times the pixel ratio). */
  set sizePx(px: number) {
    this.material.uniforms.uSize.value = px
  }

  /** Set how many markers draw, after writing them with setMarker. */
  set count(n: number) {
    this.geometry.setDrawRange(0, n)
    this.geometry.getAttribute('position').needsUpdate = true
    this.geometry.getAttribute('color').needsUpdate = true
  }
  get count(): number {
    return this.geometry.drawRange.count
  }

  setMarker(i: number, x: number, y: number, z: number, r: number, g: number, b: number): void {
    this.geometry.getAttribute('position').setXYZ(i, x, y, z)
    this.geometry.getAttribute('color').setXYZ(i, r, g, b)
  }

  /** Hit whichever dot is within PICK_PX of the pointer on screen. */
  override raycast(raycaster: Raycaster, intersects: Intersection[]): void {
    const camera = raycaster.camera
    if (!(camera instanceof PerspectiveCamera)) return
    const position = this.geometry.getAttribute('position')
    const pxPerRadian = this.viewportHeightPx / ((camera.fov * Math.PI) / 180)
    const p = new Vector3()
    const onRay = new Vector3()
    for (let i = 0; i < this.count; i++) {
      p.fromBufferAttribute(position, i)
      const along = raycaster.ray.closestPointToPoint(p, onRay).distanceTo(raycaster.ray.origin)
      if (along <= 0) continue
      const offPx = (onRay.distanceTo(p) / along) * pxPerRadian
      if (offPx > PICK_PX) continue
      intersects.push({ distance: along, point: p.clone(), index: i, object: this })
    }
  }
}
