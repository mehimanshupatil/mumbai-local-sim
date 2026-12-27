/**
 * Bake our own level crossing kit (#127): Blender builds each piece from the
 * measurements in scripts/crossing/layout.json (scripts/crossing/kit.py): the
 * road over the track, each track's panels, a lifting barrier's post and boom,
 * the road's warning lights and sign, and the gateman's lodge. It writes
 *
 *   assets/crossing/<piece>.glb, <piece>.jpg   each piece as built, and a render
 *   assets/crossing/kit.blend, crossing.jpg    a crossing put together
 *   public/models/crossing/<piece>.glb         the sim's copy, meshopt-compressed
 *   public/models/crossing/kit.json            how the sim lays a crossing out
 *
 * `pnpm bake:crossing [piece ...]` re-bakes only the pieces named. Needs
 * Blender (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/crossing')
const sim = path.join(root, 'public/models/crossing')
const only = process.argv.slice(2)
mkdirSync(sim, { recursive: true })

const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/crossing/kit.py'), '--', out, sim, ...only], {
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
