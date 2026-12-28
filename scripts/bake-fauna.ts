/**
 * Bake our own birds (#197): Blender builds each from scripts/fauna/layout.json
 * (scripts/fauna/kit.py). It writes
 *
 *   assets/fauna/<bird>.glb, birds.jpg, kit.blend   as built, a render, the scene
 *   public/models/fauna/<bird>.glb                   meshopt-compressed
 *   public/models/fauna/kit.json                     each bird's size and where its wings start
 *
 * `pnpm bake:fauna [bird ...]` re-bakes only what is named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/fauna')
const sim = path.join(root, 'public/models/fauna')
const only = process.argv.slice(2)
mkdirSync(sim, { recursive: true })
const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/fauna/kit.py'), '--', out, sim, ...only], { cwd: root, stdio: 'inherit' })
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
