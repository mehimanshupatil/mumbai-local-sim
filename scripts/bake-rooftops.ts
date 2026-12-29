/**
 * Bake our own roof tops (#116): a water tank, a stair head and a tower head: Blender builds each from scripts/rooftops/layout.json
 * (scripts/rooftops/kit.py). It writes
 *
 *   assets/rooftops/rooftops.jpg, kit.blend     a render, the scene
 *   public/models/rooftops/<piece>.glb                    meshopt-compressed
 *   public/models/rooftops/kit.json                     each piece's size
 *
 * `pnpm bake:rooftops [piece ...]` re-bakes only what is named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/rooftops')
const sim = path.join(root, 'public/models/rooftops')
const only = process.argv.slice(2)
mkdirSync(sim, { recursive: true })
const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/rooftops/kit.py'), '--', out, sim, ...only], { cwd: root, stdio: 'inherit' })
if (r.status !== 0) throw new Error(`blender failed (${r.status ?? r.error?.message})`)
const { NodeIO } = await import('@gltf-transform/core')
const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions')
const { meshopt } = await import('@gltf-transform/functions')
const { MeshoptEncoder } = await import('meshoptimizer')
await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
for (const file of readdirSync(sim).filter((f) => f.endsWith('.glb'))) {
  if (only.length && !only.some((o) => file.startsWith(o))) continue
  const doc = await io.read(path.join(sim, file))
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  await io.write(path.join(sim, file), doc)
}
