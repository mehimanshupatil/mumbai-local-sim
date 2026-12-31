import { CanvasTexture, MathUtils } from 'three'

/** A headlamp beam seen from above, the vehicle at the left edge: brightest just ahead, spreading and fading out. */
export function beamTexture(): CanvasTexture {
  const W = 128
  const H = 64
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const img = g.createImageData(W, H)
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const t = (i + 0.5) / W
      const across = Math.abs((j + 0.5) / H - 0.5) * 2
      const half = 0.3 + 0.7 * Math.sqrt(t)
      const side = 1 - MathUtils.smoothstep(across, half * 0.55, half)
      const a = side * MathUtils.smoothstep(t, 0, 0.06) * (1 - t) ** 1.6
      const k = (j * W + i) * 4
      img.data[k] = img.data[k + 1] = img.data[k + 2] = 255
      img.data[k + 3] = Math.round(a * 255)
    }
  g.putImageData(img, 0, 0)
  return new CanvasTexture(c)
}
