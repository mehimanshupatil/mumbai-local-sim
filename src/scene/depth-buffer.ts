/**
 * Which depth buffer the Canvas runs. 120 km of coastal plain seen from a
 * 190 km camera z-fights sea against low land in a standard buffer, so the
 * depth has to be spread out. A reversed buffer (float depth, near at 1) does
 * that in hardware wherever the GPU has EXT_clip_control; a logarithmic one
 * writes each pixel's depth in its fragment shader, which turns off the early
 * depth test, so every hidden surface behind another was shaded in full: in
 * the cab looking up the line, a render took twice as long. The logarithmic
 * buffer stays only for GPUs without the extension.
 */
function clipControl(): boolean {
  if (typeof document === 'undefined') return false
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) return false
  const ok = !!gl.getExtension('EXT_clip_control')
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return ok
}

const reversed = clipControl()

export const depthBuffer = { reversedDepthBuffer: reversed, logarithmicDepthBuffer: !reversed }
