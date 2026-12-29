/**
 * Bake where a train on each Line stops its cab at each Station
 * (`src/data/stop-noses.json`), from the stop marks the scene works out from
 * OSM's platforms (src/scene/stop-marks.ts). The sim reads them at load, where
 * the platforms are not to hand: block working holds trains at the signals,
 * which stand by the stop marks (src/sim/signal-chainages.ts, #205).
 *
 * Reads only committed files. Re-bake after `pnpm bake:tracks`, the context or
 * the timetable changes; `--check` compares a fresh bake with the committed
 * file, and so does src/scene/stop-marks.test.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { allTimetables, network, trackLayout } from '../src/app-data'
import { decodeContext } from '../src/data/context'
import { createProjection } from '../src/scene/projection'
import { corridorLocator, platformOutlines } from '../src/scene/railway-context'
import { stopMarks } from '../src/scene/stop-marks'
import { buildTrainTrack } from '../src/scene/track-geometry'
import type { StopNose } from '../src/sim/signal-chainages'

const root = resolve(fileURLToPath(import.meta.url), '../..')
const out = resolve(root, 'src/data/stop-noses.json')

const projection = createProjection(network)
const track = buildTrainTrack(network, projection, 0)
const railway = decodeContext(readFileSync(resolve(root, 'public/context/railway.pbf')))
const rings = platformOutlines(railway, projection, corridorLocator(track), network).map((p) => p.ring)
const noses: StopNose[] = stopMarks(network, allTimetables, trackLayout, track, rings).map((m) => ({
  stationId: m.stationId,
  lineId: m.lineId,
  direction: m.direction,
  nose: m.nose,
  real: m.real,
}))
const text = JSON.stringify(noses) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8') !== text) {
    console.error('src/data/stop-noses.json differs from a fresh bake: run pnpm bake:noses')
    process.exit(1)
  }
  console.log('src/data/stop-noses.json matches a fresh bake')
} else {
  writeFileSync(out, text)
  console.log(`${noses.length} stop marks, ${noses.filter((n) => n.real).length} at real platforms`)
}
