/**
 * Bake our own road surfaces (#116): Blender renders a patch of cement concrete
 * road and one of a footpath's paver blocks straight down (scripts/roads/kit.py, colours
 * and sizes in scripts/roads/layout.json), which the city's roads tile along
 * their length (src/scene/road-surface.ts).
 *
 *   assets/roads/concrete.png, paving.png, kit.blend   the renders, and the scene
 *   public/models/roads/concrete.webp, paving.webp     the sim's copies
 *   public/models/roads/surfaces.json                 each tile's size in metres
 *
 * Needs Blender (BLENDER=path, default the macOS app) and cwebp (CWEBP=path).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const sim = path.join(root, 'public/models/roads')
const run = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status ?? r.error?.message})`)
}
run(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/roads/kit.py'), '--', path.join(root, 'assets/roads'), sim])
for (const name of ['concrete', 'paving']) {
  const png = path.join(sim, `${name}.png`)
  if (!existsSync(png)) continue
  run(process.env.CWEBP ?? 'cwebp', ['-quiet', '-m', '6', '-q', '86', png, '-o', path.join(sim, `${name}.webp`)])
  rmSync(png)
}
