import { ImageBitmapLoader, Texture, type WebGLRenderer } from 'three'

/**
 * A texture decoded off the page's thread: an image loaded as an <img> is
 * decoded on it when first drawn, and the coaches' 4096 px atlases froze the
 * first frames for seconds. Unflipped (set `flipY = false` to match, as the
 * coaches' glTF-style atlases want), its colours as stored (no colour
 * conversion, no premultiplied alpha, as three uploads an <img>).
 */
export async function loadBitmapTexture(url: string): Promise<Texture> {
  const loader = new ImageBitmapLoader()
  loader.setOptions({ imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const bitmap = await loader.loadAsync(url)
  const t = new Texture(bitmap)
  t.flipY = false
  t.needsUpdate = true
  return t
}

/**
 * Sends these textures to the GPU one an animation frame, before anything
 * draws with them: drawn first, three uploads every texture a material uses in
 * that frame, and the coaches' forty-odd atlases, behind the frame's shader
 * compiles, held the page for seconds. Stops early, unfinished, once `stop` says so.
 */
export async function uploadOneAFrame(renderer: WebGLRenderer, textures: Texture[], stop: () => boolean): Promise<void> {
  for (const t of new Set(textures)) {
    await new Promise((done) => requestAnimationFrame(done))
    if (stop()) return
    renderer.initTexture(t)
  }
}
