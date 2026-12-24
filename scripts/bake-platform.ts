/**
 * Bake our own platform kit: Blender builds every piece from the measurements
 * in scripts/platform/layout.json (scripts/platform/kit.py): a canopy bay on
 * its cantilever truss, the column under it, a bench, the station name board
 * and the hanging platform-number sign; and their faces, every Station's
 * names and every platform number in our own lettering (scripts/platform/
 * faces.ts, rendered by Chromium). It writes
 *
 *   assets/platform/<piece>.glb, <piece>.jpg   each piece as built, and a render
 *   assets/platform/kit.blend                  every piece side by side, to look around
 *   public/models/platform/<piece>.glb         the sim's copy, meshopt-compressed
 *   public/models/platform/kit.json            the measurements the sim places them by
 *   public/models/platform/<atlas>.png         the faces: board, secondary, roundel,
 *                                              numbers, and faces.json their tiles
 *
 * `pnpm bake:platform [piece ...]` re-bakes only the pieces named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/platform')
const sim = path.join(root, 'public/models/platform')
const only = process.argv.slice(2)

// The signs' faces first: Blender paints the assembled stretch with them.
const f = spawnSync('pnpm', ['exec', 'tsx', path.join(root, 'scripts/platform/faces.ts'), sim], { cwd: root, stdio: 'inherit' })
if (f.status !== 0) throw new Error(`faces failed (${f.status ?? f.error?.message})`)

const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/platform/kit.py'), '--', out, sim, ...only], {
  cwd: root,
  stdio: 'inherit',
})
if (r.status !== 0) throw new Error(`Blender failed (${r.status ?? r.error?.message})`)

// Meshopt-compress the sim's copies where the packages are installed (they come with the
// coach bake); uncompressed, the pieces still load.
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
