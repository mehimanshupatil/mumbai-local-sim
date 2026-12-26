/**
 * Bake our own coach (ADR to come with the sim swap): the texture layers are
 * drawn as SVG in metres and rendered by Chromium (scripts/coach/textures.mjs),
 * then Blender builds the geometry, bakes ambient occlusion and writes the
 * model (scripts/coach/coach.py, interior.py, pantograph.py), once per Coach
 * type (`pnpm bake:coach [A B C]`). Everything it writes lands in
 * assets/coach/<type>/ and is committed, so the raw pieces are there to reuse:
 *
 *   assets/coach/<type>/textures/  mask, detail, doors, areas, art-* (.svg + .png)
 *   assets/coach/<type>/ao.png      baked ambient occlusion on the atlas
 *   assets/coach/<type>/coach.blend open in Blender to look around or tweak
 *   assets/coach/<type>/coach.glb   the whole model, every object as built
 *   assets/coach/<type>/preview.png
 *
 * and the sim's copy, public/models/coach-<type>.glb: one mesh per part, a light far
 * version, no images (scripts/coach/sim_export.py), meshopt-compressed here.
 *
 * Needs Blender (BLENDER=path, default the macOS app) and Chromium for
 * playwright-core (`pnpm exec playwright-core install chromium`, or CHROME=path).
 */
import { spawnSync } from 'node:child_process'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { meshopt } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/coach')

function run(cmd: string, args: string[]): void {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed (${r.status ?? r.error?.message})`)
}

// One body, one folder per Coach type: A trailer, B motor coach, C cab coach, and C-plain,
// a C inside the Rake (only the two end coaches have a driving cab); and each one's AC twin (#57).
const BASE = ['A', 'B', 'C', 'C-plain']
const types = process.argv.slice(2).length ? process.argv.slice(2) : [...BASE, ...BASE.map((t) => `${t}-ac`)]
for (const type of types) {
  run(process.execPath, [path.join(root, 'scripts/coach/textures.mjs'), type])
  run(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/coach/coach.py'), '--', path.join(out, type), type])
  await compress(path.join(root, 'public/models', `coach-${type}.glb`))
}

/** Meshopt-compress the sim's copy in place (three.js's GLTFLoader decodes it with MeshoptDecoder). */
async function compress(file: string): Promise<void> {
  await MeshoptEncoder.ready
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
  const doc = await io.read(file)
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  await io.write(file, doc)
}
