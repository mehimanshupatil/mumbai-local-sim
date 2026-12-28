/**
 * Bake our own trees (#197): Blender draws a leaf atlas and builds each species
 * from scripts/flora/layout.json (scripts/flora/kit.py). It writes
 *
 *   assets/flora/leaves.png, <species>.glb, trees.jpg, kit.blend   as built, a render, the scene
 *   public/models/flora/leaves.webp                                 the leaf atlas (alpha kept)
 *   public/models/flora/<species>.glb, <species>-far.glb            near and far, meshopt-compressed
 *   public/models/flora/kit.json                                    each species' height, reach and canopy colour
 *
 * `pnpm bake:flora [leaves] [species ...]` re-bakes only what is named. Needs Blender
 * (BLENDER=path, default the macOS app) and cwebp (CWEBP=path).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/flora')
const sim = path.join(root, 'public/models/flora')
const only = process.argv.slice(2)
mkdirSync(sim, { recursive: true })
const run = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status ?? r.error?.message})`)
}
run(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/flora/kit.py'), '--', out, sim, ...only])
const png = path.join(sim, 'leaves.png')
if (existsSync(png)) {
  run(process.env.CWEBP ?? 'cwebp', ['-quiet', '-m', '6', '-q', '90', '-alpha_q', '100', '-exact', png, '-o', path.join(sim, 'leaves.webp')])
  rmSync(png)
}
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
