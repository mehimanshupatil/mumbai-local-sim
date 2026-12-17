/**
 * The far view of a Rake: a dot of fixed screen size where the Rake is.
 *
 * At real-life scale (ADR 0005) a 3.66 m-wide Rake is under a pixel across
 * from a few kilometres out, and the corridor camera sits tens of kilometres
 * back. Drawing the Rake bigger is what this project stopped doing; a marker
 * keeps every train visible at any distance without touching its geometry.
 *
 * Picking goes by screen distance too: a dot is a few pixels across whatever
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
  PointsMaterial,
  type Raycaster,
  SRGBColorSpace,
  Vector3,
} from 'three'

/** Dot diameter, CSS pixels. */
export const MARKER_PX = 9
/** How far from a dot's centre, CSS pixels, a click still picks it. */
const PICK_PX = 10

/** A light disc in a dark ring, so the dot reads on sea, mudflat and city alike. */
function markerTexture(): CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2)
    ctx.fillStyle = '#1b1b1f'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2 - 12, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

export class RakeMarkers extends Points<BufferGeometry, PointsMaterial> {
  /** Drawing-buffer height in CSS pixels, kept current by the caller for picking. */
  viewportHeightPx = 1

  constructor(capacity: number) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(capacity * 3), 3))
    geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(capacity * 3), 3))
    geometry.setDrawRange(0, 0)
    super(
      geometry,
      new PointsMaterial({
        size: MARKER_PX,
        sizeAttenuation: false,
        vertexColors: true,
        map: markerTexture(),
        alphaTest: 0.5,
        // The haze is what makes distance read, and a marker is there to cut
        // through it: a fogged dot greys out at exactly the range it is for.
        fog: false,
      }),
    )
    this.frustumCulled = false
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
