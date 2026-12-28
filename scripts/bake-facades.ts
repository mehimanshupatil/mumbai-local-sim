/**
 * Bake our own façade kit (#116): Blender builds a bay of each kind of building
 * along the line and its shop fronts (scripts/facades/kit.py, measurements in
 * scripts/facades/layout.json), rendered into one atlas; then Chromium draws the
 * shops' signboards (scripts/facades/signs.ts).
 *
 *   assets/facades/atlas.png, kit.blend          the atlas, and every tile laid out
 *   public/models/facades/facades.webp, .json    the sim's atlas (alpha: paint, glass)
 *   public/models/facades/relief.webp            its relief: facing and height, for parallax
 *   public/models/facades/signs.webp, signs.json the signboards, a made-up name each
 *
 * The sim's atlases are WebP (a tenth of the PNG), their alpha kept exact.
 * Needs Blender (BLENDER=path, default the macOS app) and cwebp (CWEBP=path).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender'
const sim = path.join(root, 'public/models/facades')
const run = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status ?? r.error?.message})`)
}
const only = process.argv.slice(2)
if (!only.length || only.includes('atlas')) run(blender, ['-b', '--factory-startup', '-P', path.join(root, 'scripts/facades/kit.py'), '--', path.join(root, 'assets/facades'), sim])
if (!only.length || only.includes('signs')) run('pnpm', ['exec', 'tsx', path.join(root, 'scripts/facades/signs.ts'), sim])
for (const [name, args] of [
  ['facades', ['-q', '88', '-alpha_q', '100', '-exact']],
  ['relief', ['-lossless']],
  ['signs', ['-q', '90']],
] as const) {
  const png = path.join(sim, `${name}.png`)
  if (!existsSync(png)) continue
  run(process.env.CWEBP ?? 'cwebp', ['-quiet', '-m', '6', ...args, png, '-o', path.join(sim, `${name}.webp`)])
  rmSync(png)
}
