import type { Material } from 'three'

/**
 * Draw a surface lying on another a little nearer the camera than it is, along its view ray: on
 * screen it stays where it is, but it wins the depth test against what it lies on. The scene's
 * logarithmic depth buffer writes each pixel's depth itself, which `polygonOffset` never reaches,
 * so a decal offset that way fought the ground pixel by pixel as the camera moved: the screen
 * seemed to flicker. `share` is the part of its distance it is drawn nearer (0.004 at 200 m is 0.8 m).
 */
export function towardCamera<M extends Material>(material: M, share: number): M {
  const before = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer)
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>\n  mvPosition.xyz *= ${(1 - share).toFixed(5)};\n  gl_Position = projectionMatrix * mvPosition;`,
    )
  }
  const key = material.customProgramCacheKey.bind(material)
  material.customProgramCacheKey = () => `${key()}|toward${share}`
  return material
}
