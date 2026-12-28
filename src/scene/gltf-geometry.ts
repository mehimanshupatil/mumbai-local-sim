/**
 * A glTF's first mesh as plain geometry in real metres. meshopt's quantization
 * (the bakes' last step) stores positions as small integers and moves their
 * scale and offset onto the node, so the geometry alone is shrunk and shifted:
 * this copies every attribute to floats and applies the mesh's own matrix,
 * for shaders that read positions as metres (the birds' wings, the animals' legs).
 */
import { BufferAttribute, BufferGeometry, type Mesh, type Object3D } from 'three'

export function meshGeometry(scene: Object3D): BufferGeometry {
  let mesh: Mesh | null = null
  scene.updateMatrixWorld(true)
  scene.traverse((o) => {
    if ((o as Mesh).isMesh && !mesh) mesh = o as Mesh
  })
  if (!mesh) throw new Error('no mesh in glTF')
  const src = (mesh as Mesh).geometry
  const g = new BufferGeometry()
  for (const [name, attr] of Object.entries(src.attributes)) {
    const n = attr.count * attr.itemSize
    const out = new Float32Array(n)
    for (let i = 0; i < attr.count; i++) for (let k = 0; k < attr.itemSize; k++) out[i * attr.itemSize + k] = attr.getComponent(i, k)
    g.setAttribute(name, new BufferAttribute(out, attr.itemSize))
  }
  if (src.index) g.setIndex(src.index.clone())
  g.applyMatrix4((mesh as Mesh).matrixWorld)
  // Blender's exporter writes a white COLOR_0 of its own; our colours are COLOR_1.
  const own = g.getAttribute('color_1')
  if (own) {
    g.setAttribute('color', own)
    g.deleteAttribute('color_1')
  }
  return g
}
