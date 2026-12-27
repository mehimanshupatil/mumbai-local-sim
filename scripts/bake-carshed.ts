/**
 * Bake our own car shed kit (#128): Blender builds each piece from the
 * measurements in scripts/carshed/layout.json (scripts/carshed/kit.py): a
 * roof bay and a side wall, the floor, a road's inspection pit and rails, the
 * washing plant and the shed's office. It writes
 *
 *   assets/carshed/<piece>.glb, <piece>.jpg   each piece as built, and a render
 *   assets/carshed/kit.blend, shed.jpg        a shed put together
 *   public/models/carshed/<piece>.glb         the sim's copy, meshopt-compressed
 *   public/models/carshed/kit.json            how the sim lays a shed out
 *
 * `pnpm bake:carshed [piece ...]` re-bakes only the pieces named. Needs
 * Blender (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/carshed')
const sim = path.join(root, 'public/models/carshed')
const only = process.argv.slice(2)
mkdirSync(sim, { recursive: true })

const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/carshed/kit.py'), '--', out, sim, ...only], {
  cwd: root,
  stdio: 'inherit',
})
if (r.status !== 0) throw new Error(`Blender failed (${r.status ?? r.error?.message})`)

const { NodeIO } = await import('@gltf-transform/core')
const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions')
const { meshopt } = await import('@gltf-transform/functions')
const { MeshoptEncoder } = await import('meshoptimizer')
await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
for (const file of readdirSync(sim).filter((f) => f.endsWith('.glb'))) {
  if (only.length && !only.includes(file.replace(/\.glb$/, ''))) continue
  const doc = await io.read(path.join(sim, file))
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  await io.write(path.join(sim, file), doc)
}
