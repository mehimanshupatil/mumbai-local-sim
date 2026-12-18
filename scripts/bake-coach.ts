/**
 * Bake our own coach (ADR to come with the sim swap): the texture layers are
 * drawn as SVG in metres and rendered by Chromium (scripts/coach/textures.mjs),
 * then Blender builds the geometry, bakes ambient occlusion and writes the
 * model (scripts/coach/coach.py, interior.py, pantograph.py), once per Coach
 * type (`pnpm bake:coach [A B]`). Everything it writes lands in
 * assets/coach/<type>/ and is committed, so the raw pieces are there to reuse:
 *
 *   assets/coach/<type>/textures/  mask, detail, doors, areas, art-* (.svg + .png)
 *   assets/coach/<type>/ao.png      baked ambient occlusion on the atlas
 *   assets/coach/<type>/coach.blend open in Blender to look around or tweak
 *   assets/coach/<type>/coach.glb   the model, not yet used by the sim
 *   assets/coach/<type>/preview.png
 *
 * Needs Blender (BLENDER=path, default the macOS app) and Chromium for
 * playwright-core (`pnpm exec playwright-core install chromium`, or CHROME=path).
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const out = path.join(root, 'assets/coach')

function run(cmd: string, args: string[]): void {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed (${r.status ?? r.error?.message})`)
}

// One body, one folder per Coach type: A trailer, B motor coach (C cab coach to come).
const types = process.argv.slice(2).length ? process.argv.slice(2) : ['A', 'B']
for (const type of types) {
  run(process.execPath, [path.join(root, 'scripts/coach/textures.mjs'), type])
  run(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/coach/coach.py'), '--', path.join(out, type), type])
}
