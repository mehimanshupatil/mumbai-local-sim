/**
 * Bake our own city traffic (#118): a bus, a car, a taxi, an auto rickshaw and a motorbike: Blender builds each from scripts/vehicles/layout.json
 * (scripts/vehicles/kit.py). It writes
 *
 *   assets/vehicles/<vehicle>.glb, vehicles.jpg, kit.blend     as built, a render, the scene
 *   public/models/vehicles/<vehicle>.glb                    meshopt-compressed
 *   public/models/vehicles/kit.json                     each vehicle's size
 *
 * `pnpm bake:vehicles [vehicle ...]` re-bakes only what is named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/vehicles')
const sim = path.join(root, 'public/models/vehicles')
const only = process.argv.slice(2)
mkdirSync(sim, { recursive: true })
const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/vehicles/kit.py'), '--', out, sim, ...only], { cwd: root, stdio: 'inherit' })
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
