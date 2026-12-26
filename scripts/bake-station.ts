/**
 * Bake our own station equipment kit (#129): scripts/station/faces.ts first
 * draws the signs' faces (made-up stall names, the booking office's board, the
 * entrance indicator idle) and renders them with Chromium, then Blender builds
 * every piece from the measurements in scripts/station/layout.json
 * (scripts/station/kit.py): a booking office, a ticket machine, the entrance
 * indicator, two stalls, a water cooler, dustbins and a shelter. It writes
 *
 *   assets/station/<piece>.glb, <piece>.jpg   each piece as built, and a render
 *   assets/station/kit.blend                  every piece side by side, painted
 *   public/models/station/<piece>.glb         the sim's copy, meshopt-compressed
 *   public/models/station/<atlas>.png         the faces, and faces.json their tiles
 *   public/models/station/kit.json            the measurements the sim places them by
 *
 * `pnpm bake:station [piece ...]` re-bakes only the pieces named. Needs Blender
 * (BLENDER=path, default the macOS app).
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/station')
const sim = path.join(root, 'public/models/station')
const only = process.argv.slice(2)

const f = spawnSync('pnpm', ['exec', 'tsx', path.join(root, 'scripts/station/faces.ts'), sim], { cwd: root, stdio: 'inherit' })
if (f.status !== 0) throw new Error(`faces failed (${f.status ?? f.error?.message})`)

const r = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/station/kit.py'), '--', out, sim, ...only], {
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
