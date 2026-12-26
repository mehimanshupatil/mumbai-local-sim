/**
 * Bake our own foot-over-bridge kit (#148): Blender builds every piece from the
 * measurements in scripts/fob/layout.json (scripts/fob/kit.py): a bay of deck,
 * plate-girder and truss, the pier under it and a staircase. It writes
 *
 *   assets/fob/<piece>.glb, <piece>.jpg   each piece as built, and a render
 *   assets/fob/kit.blend                  a bridge put together across two platforms
 *   public/models/fob/<piece>.glb         the sim's copy, meshopt-compressed
 *   public/models/fob/kit.json            the measurements the sim places them by
 *
 * `pnpm bake:fob [piece ...]` re-bakes only the pieces named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/fob')
const sim = path.join(root, 'public/models/fob')
const only = process.argv.slice(2)

const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/fob/kit.py'), '--', out, sim, ...only], {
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
