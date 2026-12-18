/**
 * Bake our own track kit: Blender builds every piece from the measurements in
 * scripts/track/layout.json (scripts/track/kit.py): a plain-track sleeper with
 * its pads and clips, turnouts 1 in 8.5 and 1 in 12 left and right, a
 * scissors crossover, diamonds and a buffer stop. It writes
 *
 *   assets/track/<piece>.glb, <piece>.jpg   each piece as built, and a render
 *   assets/track/kit.blend                   every piece side by side, to look around
 *   public/models/track/<piece>.glb          the sim's copy, meshopt-compressed
 *   public/models/track/kit.json             the rail profile, and where each
 *                                            piece's tracks leave it
 *
 * `pnpm bake:track [piece ...]` re-bakes only the pieces named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/track')
const sim = path.join(root, 'public/models/track')
const only = process.argv.slice(2)

const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/track/kit.py'), '--', out, sim, ...only], {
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
