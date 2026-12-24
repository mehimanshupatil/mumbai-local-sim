/**
 * What the assets page shows (#79): every asset we made ourselves, and how
 * each was made. The lines name the scripts and the kinds of source, never
 * the people or the private material a model was measured from.
 */
import type { CoachModelType } from '../scene/coach-model'
import trackLayout from '../../scripts/track/layout.json'
import platformLayout from '../../scripts/platform/layout.json'

/** Which made-up platform the page puts together: an island (Dadar's roof), one with the butterfly roof (Bandra's), a side platform. */
export type Assembly = 'island' | 'butterfly' | 'side'

export type Entry =
  | { kind: 'coach'; id: string; title: string; type: CoachModelType; note: string }
  | { kind: 'rake'; id: string; title: string; cars: 12 | 15; note: string }
  | { kind: 'track'; id: string; title: string; piece: string; facts: [string, string][]; note: string }
  | { kind: 'rails'; id: string; title: string; note: string }
  | { kind: 'platform'; id: string; title: string; piece: string | null; assembly?: Assembly; facts: [string, string][]; note: string }

export const HOW = {
  coach:
    'Modelled in Blender from measurements and reference photos of real Western Railway coaches (the photos stay private; nothing from them ships). Textures drawn as SVG in metres. Baked by pnpm bake:coach (scripts/coach/).',
  rake: 'Put together from the Rake Plan (src/data/western-rake-plan.json) by src/scene/rake-coaches.ts: three-coach units, cab coaches at the ends, each coach with its own door styles.',
  track:
    "Broad gauge (1676 mm) on 60 kg rail, from published standard figures: our own approximations, no drawing copied. Every crossing joined as the real ones are: point rails, wing and check rails. Baked in Blender by pnpm bake:track (scripts/track/kit.py, measurements in scripts/track/layout.json).",
  platform:
    "Modelled in Blender from published Indian Railways signage standards and reference photos of Western Railway platforms (both stay private; nothing from them ships). Lettering set by us in Kohinoor Devanagari and Helvetica, station names from OpenStreetMap (© OpenStreetMap contributors); the departures shown are made up. Baked by pnpm bake:platform (scripts/platform/, measurements in scripts/platform/layout.json).",
  rails:
    "Every rail of the railway, built from OpenStreetMap's track centrelines (© OpenStreetMap contributors): ways paired into routes, turnouts whose lead curve starts at the real toe, frogs, wing and check rails where rails cross. Baked by pnpm bake:rails (src/data/rail-build.ts).",
}

const L = trackLayout
const gauge: [string, string] = ['Gauge', `${L.GAUGE * 1000} mm`]
const turnout = (n: '8.5' | '12', side: 'L' | 'R'): Entry => {
  const t = L.TURNOUTS[n]
  return {
    kind: 'track',
    id: `turnout-${n}-${side}`,
    title: `Turnout 1 in ${n}, ${side === 'L' ? 'left' : 'right'}`,
    piece: `turnout-${n}-${side}`,
    facts: [gauge, ['Crossing', `1 in ${t.N}`], ['Lead curve radius', `${t.R} m`], ['Switch blades', `${t.SWITCH} m`], ['Check rails', `${t.CHECK} m`]],
    note: HOW.track,
  }
}

const P = platformLayout
const m = (v: number) => `${v} m`
const platformPieces: [string, string, [string, string][]][] = [
  ['canopy-bay', 'Roof bay', [['Bay', m(P.CANOPY.BAY)], ['Width', `${m(P.CANOPY.WIDTH)}, stretched ${P.CANOPY.WIDTH_MIN}–${P.CANOPY.WIDTH_MAX} m`], ['Eaves', m(P.CANOPY.EAVES)]]],
  ['canopy-bay-striped', 'Roof bay, striped', [['Bay', m(P.CANOPY.BAY)], ['Stripes', `${m(P.CANOPY.STRIPE)} wide`]]],
  ['canopy-bay-single', 'Roof bay, one slope', [['Bay', m(P.CANOPY.BAY)], ['Width', `${m(P.CANOPY.WIDTH / 2)}, stretched ${P.CANOPY.WIDTH_MIN / 2}–${P.CANOPY.WIDTH_MAX / 2} m`], ['Where', 'a platform with a track along one side']]],
  ['canopy-bay-valley', 'Roof bay, butterfly', [['Bay', m(P.CANOPY.BAY)], ['Gutter', `${m(P.CANOPY.GUTTER.W)} wide, down the middle`], ['Downpipe', `${m(P.CANOPY.GUTTER.PIPE)} across, down each column`]]],
  ['canopy-bay-single-striped', 'Roof bay, one slope, striped', [['Bay', m(P.CANOPY.BAY)], ['Stripes', `${m(P.CANOPY.STRIPE)} wide`]]],
  ['canopy-column', 'Column', [['Section', `${P.COLUMN.SIZE * 1000} mm square`], ['Red base', m(P.COLUMN.RED)]]],
  ['canopy-board', 'Roof-end board', [['Below the eaves', m(P.CANOPY_BOARD.BELOW_EAVES)], ['Tilt', `${P.CANOPY_BOARD.TILT}°`]]],
  ['name-board', 'Name board', [['Board', `${P.NAME_BOARD.WIDTH} × ${P.NAME_BOARD.HEIGHT} m`], ['Bottom edge', m(P.NAME_BOARD.BOTTOM)]]],
  ['name-board-classic', 'Name board, classic', [['Height', m(P.NAME_BOARD_CLASSIC.HEIGHT)]]],
  ['secondary-board', 'Secondary board', [['Board', `${P.SECONDARY_BOARD.WIDTH} × ${P.SECONDARY_BOARD.HEIGHT} m`]]],
  ['roundel', 'Roundel', [['Size', m(P.ROUNDEL.SIZE)], ['Centre', `${m(P.ROUNDEL.CENTRE)} up`]]],
  ['number-sign', 'Platform number', [['Size', `${P.NUMBER_SIGN.SIZE * 1000} mm square`], ['Bottom edge', m(P.NUMBER_SIGN.BOTTOM)]]],
  ['indicator-1', 'Indicator, one row', [['Width', m(P.INDICATOR.WIDTH)], ['Bottom edge', m(P.INDICATOR.BOTTOM)]]],
  ['indicator-2', 'Indicator, two rows', [['Width', m(P.INDICATOR.WIDTH)], ['Rows', '2']]],
  ['train-board', 'Train board', [['Width', m(P.TRAIN_BOARD.WIDTH)], ['Rows', String(P.TRAIN_BOARD.ROWS)]]],
  ['clock', 'Clock', [['Case', `${P.CLOCK.WIDTH} × ${P.CLOCK.HEIGHT} m`]]],
  ['bench-island', 'Bench, back to back', [['Length', m(P.BENCH_ISLAND.LENGTH)], ['Seat', m(P.BENCH_ISLAND.SEAT_H)]]],
  ['bench-side', 'Bench, two-seater', [['Length', m(P.BENCH_SIDE.LENGTH)], ['Seat', m(P.BENCH_SIDE.SEAT_H)]]],
  ['bench-row', 'Bench, backless', [['Seats', String(P.BENCH_ROW.SEATS)], ['Seat', m(P.BENCH_ROW.SEAT_H)]]],
]

export const CATALOGUE: { group: string; entries: Entry[] }[] = [
  {
    group: 'Coach',
    entries: [
      { kind: 'coach', id: 'coach-A', title: 'A, trailer', type: 'A', note: HOW.coach },
      { kind: 'coach', id: 'coach-B', title: 'B, motor coach', type: 'B', note: HOW.coach },
      { kind: 'coach', id: 'coach-C', title: 'C, cab coach', type: 'C', note: HOW.coach },
      { kind: 'coach', id: 'coach-C-plain', title: 'C inside the rake', type: 'C-plain', note: HOW.coach },
    ],
  },
  {
    group: 'Rake',
    entries: [
      { kind: 'rake', id: 'rake-12', title: '12 coaches', cars: 12, note: HOW.rake },
      { kind: 'rake', id: 'rake-15', title: '15 coaches', cars: 15, note: HOW.rake },
    ],
  },
  {
    group: 'Track kit',
    entries: [
      {
        kind: 'track',
        id: 'sleeper',
        title: 'Plain track',
        piece: 'sleeper',
        facts: [gauge, ['Rail', '60 kg/m, 172 mm high'], ['Sleeper', `${L.SLEEPER.LENGTH} m, concrete`], ['Sleepers', `${L.SLEEPER.PITCH * 1000} mm apart`]],
        note: HOW.track,
      },
      turnout('8.5', 'L'),
      turnout('8.5', 'R'),
      turnout('12', 'L'),
      turnout('12', 'R'),
      {
        kind: 'track',
        id: 'scissors-8.5',
        title: 'Scissors crossover 1 in 8.5',
        piece: 'scissors-8.5',
        facts: [gauge, ['Track centres', `${L.SCISSORS.CENTRES} m`], ['Turnouts', `1 in ${L.SCISSORS.N}`]],
        note: HOW.track,
      },
      ...L.DIAMONDS.map(
        (n): Entry => ({
          kind: 'track',
          id: `diamond-${n}`,
          title: `Diamond 1 in ${n}`,
          piece: `diamond-${n}`,
          facts: [gauge, ['Crossing angle', `1 in ${n} (${((Math.atan(1 / n) * 180) / Math.PI).toFixed(1)}°)`], ['Flangeway', `${L.FLANGEWAY * 1000} mm`]],
          note: HOW.track,
        }),
      ),
      {
        kind: 'track',
        id: 'buffer-stop',
        title: 'Buffer stop',
        piece: 'buffer-stop',
        facts: [['Length', `${L.BUFFER.LENGTH} m`], ['Beam width', `${L.BUFFER.BEAM_W} m`], ['Buffers', `round, ${L.BUFFER.HEAD_D * 1000} mm, ${L.BUFFER.CENTRES} m apart, as a coach's`], ['Buffer height', `${L.BUFFER.AXIS_Z} m above rail`]],
        note: HOW.track,
      },
    ],
  },
{
    group: 'Platform kit',
    entries: [
      {
        kind: 'platform',
        id: 'platform',
        title: 'A platform, put together',
        piece: null,
        assembly: 'island',
        facts: [['Length', '200 m, made up'], ['Width', '10 m, an island'], ['Roof', `${P.PLATFORM.CANOPY_SHARE * 100}% of its length`]],
        note: HOW.platform,
      },
      {
        kind: 'platform',
        id: 'platform-butterfly',
        title: 'An island with the butterfly roof',
        piece: null,
        assembly: 'butterfly',
        facts: [['Length', '200 m, made up'], ['Width', '10 m, an island'], ['Where', 'some Stations, Bandra among them']],
        note: HOW.platform,
      },
      {
        kind: 'platform',
        id: 'platform-side',
        title: 'A side platform, one slope',
        piece: null,
        assembly: 'side',
        facts: [['Length', '200 m, made up'], ['Width', '8 m, a track along its east side only']],
        note: HOW.platform,
      },
      ...platformPieces.map(([piece, title, facts]): Entry => ({ kind: 'platform', id: piece, title, piece, facts, note: HOW.platform })),
    ],
  },
  { group: 'Baked rails', entries: [{ kind: 'rails', id: 'rails', title: 'Turnouts and crossings', note: HOW.rails }] },
]
