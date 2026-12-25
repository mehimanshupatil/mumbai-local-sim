/**
 * Bake our own lineside signs (#125): Blender builds each piece from the
 * measurements in scripts/signs/layout.json (scripts/signs/kit.py), and
 * Chromium draws the kilometre plates (scripts/signs/faces.ts). It writes
 *
 *   assets/signs/<piece>.glb, <piece>.jpg   each piece as built, and a render
 *   assets/signs/kit.blend                  every piece side by side
 *   public/models/signs/<piece>.glb         the sim's copy, meshopt-compressed
 *   public/models/signs/kit.json            where the sim stands them
 *   public/models/signs/km.png, faces.json  the plates' atlas and its grid
 *
 * `pnpm bake:signs [piece ...]` re-bakes only the pieces named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/signs')
const sim = path.join(root, 'public/models/signs')
const only = process.argv.slice(2)
mkdirSync(sim, { recursive: true })

const f = spawnSync('pnpm', ['exec', 'tsx', path.join(root, 'scripts/signs/faces.ts'), sim], { cwd: root, stdio: 'inherit' })
if (f.status !== 0) throw new Error(`faces failed (${f.status ?? f.error?.message})`)

const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/signs/kit.py'), '--', out, sim, ...only], {
  cwd: root,
  stdio: 'inherit',
})
if (r.status !== 0) throw new Error(`Blender failed (${r.status ?? r.error?.message})`)

try {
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
} catch (e) {
  console.warn('not compressed:', (e as Error).message)
}
