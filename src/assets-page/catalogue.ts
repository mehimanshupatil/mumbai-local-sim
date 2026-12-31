/**
 * What the assets page shows (#79): every asset we made ourselves, and how
 * each was made. The lines name the scripts and the kinds of source, never
 * the people or the private material a model was measured from.
 */
import type { CoachModelType } from '../scene/coach-model'
import trackLayout from '../../scripts/track/layout.json'
import platformLayout from '../../scripts/platform/layout.json'
import signsLayout from '../../scripts/signs/layout.json'
import linesideLayout from '../../scripts/lineside/layout.json'
import oheLayout from '../../scripts/ohe/layout.json'
import fobLayout from '../../scripts/fob/layout.json'
import stationLayout from '../../scripts/station/layout.json'
import crossingLayout from '../../scripts/crossing/layout.json'
import carshedLayout from '../../scripts/carshed/layout.json'
import peopleLayout from '../../scripts/people/layout.json'

/** Which made-up platform the page puts together: an island (Dadar's roof), one with the butterfly roof (Bandra's), a side platform. */
export type Assembly = 'island' | 'butterfly' | 'side' | 'bridge'

export type Entry =
  | { kind: 'coach'; id: string; title: string; type: CoachModelType; note: string }
  | { kind: 'rake'; id: string; title: string; cars: 12 | 15; ac?: boolean; note: string }
  | { kind: 'track'; id: string; title: string; piece: string; facts: [string, string][]; note: string }
  | { kind: 'rails'; id: string; title: string; note: string }
  | { kind: 'platform'; id: string; title: string; piece: string | null; assembly?: Assembly; facts: [string, string][]; note: string }
  /** A piece of the signs, lineside or overhead kit, or (piece null) the overhead pieces put together. */
  | { kind: 'kit'; id: string; title: string; kit: Kit; piece: string | null; facts: [string, string][]; note: string }

/** The kits beside the line. */
export type Kit = 'signs' | 'lineside' | 'ohe' | 'crossing' | 'carshed' | 'people'

export const HOW = {
  coach:
    'Modelled in Blender from measurements and reference photos of real Western Railway coaches (the photos stay private; nothing from them ships). Textures drawn as SVG in metres. Baked by pnpm bake:coach (scripts/coach/).',
  rake: 'Put together from the Rake Plan (src/data/western-rake-plan.json) by src/scene/rake-coaches.ts: three-coach units, cab coaches at the ends, each coach with its own door styles.',
  track:
    "Broad gauge (1676 mm) on 60 kg rail, from published standard figures: our own approximations, no drawing copied. Every crossing joined as the real ones are: point rails, wing and check rails. Baked in Blender by pnpm bake:track (scripts/track/kit.py, measurements in scripts/track/layout.json).",
  platform:
    "Modelled in Blender from published Indian Railways signage standards and reference photos of Western Railway platforms (both stay private; nothing from them ships). Lettering set by us in Kohinoor Devanagari and Helvetica, station names from OpenStreetMap (© OpenStreetMap contributors); the departures shown are made up. Baked by pnpm bake:platform (scripts/platform/, measurements in scripts/platform/layout.json).",
  station: 'Our own approximations of the Western line\'s station equipment, read off reference footage (it stays private; nothing from it ships); every name on a stall is made up. Baked in Blender by pnpm bake:station (scripts/station/kit.py, measurements in scripts/station/layout.json; signs drawn by scripts/station/faces.ts).',
  fob: 'Our own approximations of the Western line\'s foot-over-bridges, read off reference footage (it stays private; nothing from it ships); no drawing copied. Placed where OpenStreetMap maps each Station\'s footbridges (© OpenStreetMap contributors). Baked in Blender by pnpm bake:fob (scripts/fob/kit.py, measurements in scripts/fob/layout.json).',
  crossing: 'Our own approximations of a manned, gated level crossing north of Virar, read off reference footage (it stays private; nothing from it ships); no drawing copied. Placed where OpenStreetMap maps the line\'s level crossings (© OpenStreetMap contributors); the barriers come down for the sim\'s trains. Baked in Blender by pnpm bake:crossing (scripts/crossing/kit.py, measurements in scripts/crossing/layout.json).',
  carshed: 'Our own approximations of the Western line\'s EMU car sheds as they show from the line and from above: long steel sheds of gabled spans over the roads, open at the ends; no drawing copied. Each stands on its shed\'s building as OpenStreetMap maps it (© OpenStreetMap contributors), over the yard tracks that run through it (where none do, roads of our own), and the sim parks Rakes not in service on them, overnight too. Baked in Blender by pnpm bake:carshed (scripts/carshed/kit.py, measurements in scripts/carshed/layout.json).',
  signs:
    "Our own approximations of the posts and boards along Indian Railways lines; no drawing copied, the wording our own. The kilometre figures are set by us and drawn into an atlas, a plate per kilometre. Baked in Blender by pnpm bake:signs (scripts/signs/kit.py, measurements in scripts/signs/layout.json).",
  lineside:
    'Our own approximations of what stands along a suburban line, from general knowledge of such fittings; no drawing copied. Baked in Blender by pnpm bake:lineside (scripts/lineside/kit.py, measurements in scripts/lineside/layout.json).',
  ohe: "Our own approximations of 25 kV AC suburban overhead equipment, from its widely published round figures; no drawing copied. The sim stretches the arm to its track and the boom across its tracks, and draws the wires from each track. Baked in Blender by pnpm bake:ohe (scripts/ohe/kit.py, measurements in scripts/ohe/layout.json).",
  people:
    'Our own plain standing figures, shaped from general proportions (a 1.65 m adult, the head about an eighth of the height); no model or photo copied. Skin and clothes are white in the model, coloured per person by the sim from palettes in scripts/people/layout.json; each has a far version of a few square tubes. The sim stands them on the platforms, more in the peak (src/sim/crowding.ts). Baked in Blender by pnpm bake:people (scripts/people/kit.py).',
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
const F = fobLayout
const ST = stationLayout
const LC = crossingLayout
const CS = carshedLayout
const m = (v: number) => `${v} m`
const platformPieces: [string, string, [string, string][]][] = [
  ['canopy-bay', 'Roof bay', [['Bay', m(P.CANOPY.BAY)], ['Width', `${m(P.CANOPY.WIDTH)}, stretched ${P.CANOPY.WIDTH_MIN}–${P.CANOPY.WIDTH_MAX} m`], ['Eaves', m(P.CANOPY.EAVES)]]],
  ['canopy-bay-striped', 'Roof bay, striped', [['Bay', m(P.CANOPY.BAY)], ['Stripes', `${m(P.CANOPY.STRIPE)} wide`]]],
  ['canopy-bay-single', 'Roof bay, one slope', [['Bay', m(P.CANOPY.BAY)], ['Width', `${m(P.CANOPY.WIDTH / 2)}, stretched ${P.CANOPY.WIDTH_MIN / 2}–${P.CANOPY.WIDTH_MAX / 2} m`], ['Where', 'a platform with a track along one side']]],
  ['canopy-bay-valley', 'Roof bay, butterfly', [['Bay', m(P.CANOPY.BAY)], ['Gutter', `${m(P.CANOPY.GUTTER.W)} wide, down the middle`], ['Downpipe', `${m(P.CANOPY.GUTTER.PIPE)} across, down each column`]]],
  ['canopy-bay-single-striped', 'Roof bay, one slope, striped', [['Bay', m(P.CANOPY.BAY)], ['Stripes', `${m(P.CANOPY.STRIPE)} wide`]]],
  ['canopy-column', 'Column', [['Section', `${P.COLUMN.SIZE * 1000} mm square`], ['Red base', m(P.COLUMN.RED)]]],
  ['shed-arch-bay', 'Train shed bay, arched', [['Bay', m(P.SHED.BAY)], ['Span', `${m(P.SHED.SPAN)}, stretched to the platforms`], ['Springing', m(P.SHED.ARCH.SPRING)], ['Rise', m(P.SHED.ARCH.RISE)], ['Where', 'Bandra']]],
  ['shed-arch-end', 'Train shed end, arched', [['Hood', m(P.SHED.ARCH.HOOD)]]],
  ['shed-arch-column', 'Train shed column', [['Diameter', `${P.SHED.ARCH.R * 2000} mm`], ['In from the edge', m(P.SHED.ARCH.IN)]]],
  ['shed-ridge-bay', 'Train shed bay, truss', [['Bay', m(P.SHED.BAY)], ['Eaves', m(P.SHED.RIDGE.EAVES)], ['Ridge', m(P.SHED.RIDGE.RIDGE)], ['Tie', m(P.SHED.RIDGE.TIE)], ['Where', 'Churchgate']]],
  ['shed-ridge-column', 'Train shed column, square', [['Section', `${P.SHED.RIDGE.SIZE * 1000} mm square`]]],
  ['shed-ridge-hanger', 'Board hanger', [['Up to', `the tie, ${m(P.SHED.RIDGE.TIE)}`]]],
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

const S = signsLayout
const LS = linesideLayout
const O = oheLayout
const mm = (v: number) => `${Math.round(v * 1000)} mm`
const kit = (k: Kit, piece: string | null, title: string, facts: [string, string][]): Entry => ({ kind: 'kit', id: piece ?? `${k}-together`, title, kit: k, piece, facts, note: HOW[k] })

export const CATALOGUE: { group: string; entries: Entry[] }[] = [
  {
    group: 'Coach',
    entries: [
      { kind: 'coach', id: 'coach-A', title: 'A, trailer', type: 'A', note: HOW.coach },
      { kind: 'coach', id: 'coach-B', title: 'B, motor coach', type: 'B', note: HOW.coach },
      { kind: 'coach', id: 'coach-C', title: 'C, cab coach', type: 'C', note: HOW.coach },
      { kind: 'coach', id: 'coach-C-plain', title: 'C inside the rake', type: 'C-plain', note: HOW.coach },
      { kind: 'coach', id: 'coach-A-ac', title: 'AC trailer', type: 'A-ac', note: `${HOW.coach} The AC coach: closed sliding doors, sealed windows, an AC unit on the roof at each end.` },
      { kind: 'coach', id: 'coach-B-ac', title: 'AC motor coach', type: 'B-ac', note: HOW.coach },
      { kind: 'coach', id: 'coach-C-ac', title: 'AC cab coach', type: 'C-ac', note: HOW.coach },
    ],
  },
  {
    group: 'Rake',
    entries: [
      { kind: 'rake', id: 'rake-12', title: '12 coaches', cars: 12, note: HOW.rake },
      { kind: 'rake', id: 'rake-15', title: '15 coaches', cars: 15, note: HOW.rake },
      { kind: 'rake', id: 'rake-12-ac', title: 'AC, 12 coaches', cars: 12, ac: true, note: `${HOW.rake} An AC Service runs the AC coaches, in the AC colours (coach-livery.ts, AC).` },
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
  {
    group: 'Foot-over-bridges',
    entries: [
      {
        kind: 'platform',
        id: 'fob',
        title: 'A foot-over-bridge, put together',
        piece: null,
        assembly: 'bridge',
        facts: [['Across', 'a side platform, an island and two tracks, made up'], ['Deck', `${m(F.DECK.SOFFIT + 0.9)} above rail at its underside`], ['Stairs', 'one down onto each platform, one beyond the last track']],
        note: HOW.fob,
      },
      { kind: 'platform', id: 'fob-span', title: 'Deck bay, plate girder', piece: 'fob-span', facts: [['Bay', `${m(F.DECK.BAY)}, stretched to fit`], ['Walkway', m(F.DECK.WIDTH)], ['Girders', m(F.DECK.GIRDER)]], note: HOW.fob },
      { kind: 'platform', id: 'fob-span-truss', title: 'Deck bay, truss', piece: 'fob-span-truss', facts: [['Bay', `${m(F.DECK.BAY)}, stretched to fit`], ['Where', 'the older bridges, Vasai Road and Khar Road among them']], note: HOW.fob },
      { kind: 'platform', id: 'fob-pier', title: 'Pier', piece: 'fob-pier', facts: [['Columns', `${m(F.PIER.D)} round, concrete`], ['Where', 'on each platform, and at a deck\'s end beyond them']], note: HOW.fob },
      { kind: 'platform', id: 'fob-stair', title: 'Staircase', piece: 'fob-stair', facts: [['Width', m(F.STAIR.WIDTH)], ['Steps', `${F.STAIR.TREAD} m treads, risers up to ${F.STAIR.RISER} m, a landing halfway`]], note: HOW.fob },
      { kind: 'platform', id: 'fob-escalator', title: 'Escalator', piece: 'fob-escalator', facts: [['Steps', `${m(F.ESCALATOR.STEP_W)} wide at ${F.ESCALATOR.ANGLE}°, yellow edged`], ['Where', 'down onto a platform the other way from its stair, at most bridges'], ['Read off', 'photos of Dadar\'s']], note: HOW.fob },
      { kind: 'platform', id: 'fob-lift', title: 'Lift', piece: 'fob-lift', facts: [['Shaft', `${m(F.LIFT.WIDTH)} by ${m(F.LIFT.DEPTH)}, glazed`], ['Where', 'against the deck where no escalator comes down, at some bridges']], note: HOW.fob },
      { kind: 'platform', id: 'fob-ramp', title: 'Ramp', piece: 'fob-ramp', facts: [['Slope', `1 in ${F.RAMP.SLOPE}, a landing every ${m(F.RAMP.DROP)} down`], ['Width', m(F.RAMP.WIDTH)], ['Where', 'along a platform from the deck, at Borivali']], note: HOW.fob },
    ],
  },
  {
    group: 'Station equipment',
    entries: [
      { kind: 'platform', id: 'booking-office', title: 'Booking office', piece: 'booking-office', facts: [['Room', `${ST.OFFICE.L} × ${ST.OFFICE.D} m, ${m(ST.OFFICE.H)} high`], ['Windows', `${ST.OFFICE.WINDOWS}, under a canopy slab`], ['Where', 'at each entrance, past the foot of a bridge\'s stair']], note: HOW.station },
      { kind: 'platform', id: 'atvm', title: 'Ticket machine', piece: 'atvm', facts: [['Size', `${ST.ATVM.W} × ${ST.ATVM.D} m, ${m(ST.ATVM.H)} high`], ['Where', `${ST.PLACE.ATVMS} beside each entrance\'s stair`]], note: HOW.station },
      { kind: 'platform', id: 'entrance-indicator', title: 'Entrance indicator', piece: 'entrance-indicator', facts: [['Board', `${ST.ENTRANCE.W} × ${ST.ENTRANCE.H} m, ${m(ST.ENTRANCE.BOTTOM)} up`], ['Shows', 'idle: its heading over dark rows']], note: HOW.station },
      { kind: 'platform', id: 'stall-snack', title: 'Snack stall', piece: 'stall-snack', facts: [['Size', `${ST.STALL.L} × ${ST.STALL.D} m`], ['Counter', 'an open display case of fried snacks, a fryer, a drinks fridge'], ['Board', 'one of ten made-up names, Marathi over English, each with its kind and body colour'], ['Where', `under the roof every ${m(ST.PLACE.STALL_EVERY)} or so, ${m(ST.PLACE.CLEAR)} in from a track`]], note: HOW.station },
      { kind: 'platform', id: 'stall-chai', title: 'Tea stall', piece: 'stall-chai', facts: [['Size', `${ST.STALL.L} × ${ST.STALL.D} m`], ['Counter', 'two urns, glasses, jars of biscuits']], note: HOW.station },
      { kind: 'platform', id: 'stall-juice', title: 'Juice stall', piece: 'stall-juice', facts: [['Size', `${ST.STALL.L} × ${ST.STALL.D} m`], ['Counter', 'crates of fruit, a juicer, a fridge; bananas hung along the front']], note: HOW.station },
      { kind: 'platform', id: 'stall-book', title: 'Book stall', piece: 'stall-book', facts: [['Size', `${ST.STALL.L} × ${ST.STALL.D} m`], ['Counter', 'magazines hung across the front, papers on the counter, books on the shelves']], note: HOW.station },
      { kind: 'platform', id: 'osop', title: 'One Station One Product kiosk', piece: 'osop', facts: [['Size', `${ST.OSOP.L} × ${ST.OSOP.D} × ${ST.OSOP.H} m`], ['After', "the Railway Board's modular static kiosk design (2022): walnut laminate, a lit showcase, pigeonhole shelves, steel guard rails"], ['Banner', 'a local product per Station, our own design; Warli-style side panels of our own'], ['Where', 'one to a platform, in the first stall slot it fits']], note: HOW.station },
      { kind: 'platform', id: 'stall-canteen', title: 'Canteen stall', piece: 'stall-canteen', facts: [['Size', `${ST.CANTEEN.L} × ${ST.CANTEEN.D} m`], ['Front', 'a fluted counter and band, a signboard of a made-up contractor, a numbered plate, a price list down its post'], ['Inside', 'shelves of bottles, a drinks fridge, a snack case, juice dispensers; chip packets hung at one end'], ['Where', 'one to a platform, in the next slot it fits after the kiosk']], note: HOW.station },
      { kind: 'platform', id: 'water-cooler', title: 'Water cooler', piece: 'water-cooler', facts: [['Taps', `${ST.COOLER.TAPS}`], ['Where', `beside a column, every ${m(ST.PLACE.COOLER_EVERY)} or so`]], note: HOW.station },
      { kind: 'platform', id: 'dustbin', title: 'Dustbins', piece: 'dustbin', facts: [['Bins', 'wet and dry, on a post'], ['Where', `beside a column, every ${m(ST.PLACE.BIN_EVERY)} or so`]], note: HOW.station },
      { kind: 'platform', id: 'shelter', title: 'Shelter', piece: 'shelter', facts: [['Roof', `${ST.SHELTER.L} × ${ST.SHELTER.W} m over a bench`], ['Where', 'beyond the end of a platform\'s roof']], note: HOW.station },
      { kind: 'platform', id: 'back-railing', title: 'Railing along a platform\'s back', piece: 'back-railing', facts: [['Bay', m(ST.BACK.BAY)], ['Height', `${m(ST.BACK.RAILING.H)}, white and blue panels between its tubes`], ['Where', 'along the back of a platform with a track along one side, out of the stairs']], note: HOW.station },
      { kind: 'platform', id: 'back-sheet', title: 'Corrugated sheeting', piece: 'back-sheet', facts: [['Bay', m(ST.BACK.BAY)], ['Height', m(ST.BACK.SHEET.H)], ['Where', `in place of the railing at ${Math.round(ST.PLACE.SHEET_SHARE * 100)}% of Stations`]], note: HOW.station },
      { kind: 'platform', id: 'handcart-banana', title: 'Handcart, bananas', piece: 'handcart-banana', facts: [['Tray', `${m(ST.HAWKER.CART.L)} by ${m(ST.HAWKER.CART.W)}, on four spoked wheels`], ['Where', "along the way in to a Station's entrance"], ['Read off', "photos of Mumbai's street vendors"]], note: HOW.station },
      { kind: 'platform', id: 'handcart-fruit', title: 'Handcart, fruit', piece: 'handcart-fruit', facts: [['Heaped with', 'oranges, apples and limes'], ['Cloth', 'painted per cart']], note: HOW.station },
      { kind: 'platform', id: 'handcart-snack', title: 'Handcart, snacks', piece: 'handcart-snack', facts: [['On it', 'a glass case of snacks and a stove'], ['Umbrella', `${m(2 * ST.HAWKER.UMBRELLA.R)} across, painted per cart`]], note: HOW.station },
      { kind: 'platform', id: 'hawker-spread', title: 'Fruit on the pavement', piece: 'hawker-spread', facts: [['Cloth', `${m(ST.HAWKER.SPREAD.L)} by ${m(ST.HAWKER.SPREAD.W)}`], ['On it', 'baskets of fruit and a crate']], note: HOW.station },
      { kind: 'platform', id: 'hawker-stall', title: 'Tarp stall', piece: 'hawker-stall', facts: [['Size', `${m(ST.HAWKER.STALL.L)} by ${m(ST.HAWKER.STALL.W)}`], ['Roof', 'a tarp on bamboo poles, painted per stall']], note: HOW.station },
    ],
  },
  {
    group: 'Level crossings',
    entries: [
      kit('crossing', 'lc-boom', 'Barrier boom', [['Length', `${m(LC.BARRIER.LENGTH)}, stretched to the road`], ['Pivot', `${m(LC.BARRIER.PIVOT_Z)} up`], ['Down', `when a train is ${m(LC.PLACE.APPROACH_M)} or ${LC.PLACE.APPROACH_S} s away, until ${m(LC.PLACE.TAIL_M)} after it`]]),
      kit('crossing', 'lc-post', 'Barrier post', [['Post', `${m(LC.BARRIER.POST_W)} square, a counterweight behind the pivot`], ['Where', `${m(LC.PLACE.BARRIER_OUT)} beyond the outermost rail, each side`]]),
      kit('crossing', 'lc-panel', 'Track panels', [['Across', `concrete outside and between the rails, a check rail inside each`], ['Flangeway', mm(LC.PANEL.FLANGEWAY)]]),
      kit('crossing', 'lc-road', 'Road slab', [['Top', 'level with the rail heads'], ['Ramps', `1 in ${LC.ROAD.RAMP_GRADE} down to the ground`]]),
      kit('crossing', 'lc-lights', 'Warning lights', [['Lamps', `two red, ${mm(LC.LIGHTS.LAMP_D)} across, flashing while the barriers are down`]]),
      kit('crossing', 'lc-sign', 'Warning sign', [['Triangle', `${m(LC.SIGN.SIDE)} a side, a gate drawn on it`], ['Where', `${LC.PLACE.SIGN_BACK} m back along the road`]]),
      kit('crossing', 'lc-lodge', "Gateman's lodge", [['Room', `${LC.LODGE.L} × ${LC.LODGE.D} m`]]),
    ],
  },
  {
    group: 'Car sheds',
    entries: [
      kit('carshed', 'shed-roof', 'Roof bay', [['Bay', `${m(CS.BAY.BAY)} along, ${m(CS.BAY.SPAN)} across, stretched to the shed`], ['Eaves', m(CS.BAY.EAVES)], ['Ridge', 'a glazed strip either side']]),
      kit('carshed', 'shed-truss', 'Roof truss', [['Span', m(CS.BAY.SPAN)], ['Depth', m(CS.BAY.TRUSS)]]),
      kit('carshed', 'shed-column', 'Column', [['Section', `${m(CS.BAY.COLUMN)} square`], ['Where', 'in the gaps between roads, clear of every rail']]),
      kit('carshed', 'shed-wall', 'Side wall', [['Brick', `to ${m(CS.WALL.DADO)}`], ['Open', `to ${m(CS.WALL.SILL)}`], ['Sheet', 'up to the eaves']]),
      kit('carshed', 'shed-pit', 'Inspection pit', [['Pit', `${m(CS.PIT.W)} wide, ${m(CS.PIT.DEPTH)} deep, between the rails`]]),
      kit('carshed', 'shed-rails', 'Shed rails', [['Rail', `${mm(CS.RAILS.HEIGHT)} high, on a concrete plinth`], ['Where', 'roads of our own, where OpenStreetMap runs none through a shed']]),
      kit('carshed', 'wash-plant', 'Washing plant', [['Frame', `${m(CS.WASH.L)} × ${m(CS.WASH.W)}, ${m(CS.WASH.H)} high`], ['Where', `on a road ${CS.PLACE.WASH_OUT} m beyond the shed`]]),
      kit('carshed', 'yard-office', 'Shed office', [['Block', `${CS.OFFICE.L} × ${CS.OFFICE.D} m, two storeys`], ['Where', `${CS.PLACE.OFFICE_OFF} m beside the shed, clear of every rail`]]),
      kit('carshed', 'shed-floor', 'Floor', [['Top', 'level with the rail foot']]),
    ],
  },
  {
    group: 'Lineside signs',
    entries: [
      kit('signs', 'km-post', 'Kilometre post', [['Post', `${mm(S.POST.SECTION)} square, ${m(S.POST.HEIGHT)} high`], ['Plate', `${S.POST.PLATE_W} × ${S.POST.PLATE_H} m`], ['From the outer track', m(S.PLACE.CLEAR)]]),
      kit('signs', 'half-post', 'Half-kilometre post', [['Post', `${mm(S.HALF_POST.SECTION)} square, ${m(S.HALF_POST.HEIGHT)} high`], ['Plate', `${S.HALF_POST.PLATE_W} × ${S.HALF_POST.PLATE_H} m`]]),
      kit('signs', 'warning-board', 'Warning board', [['Board', `${S.WARNING.BOARD_W} × ${S.WARNING.BOARD_H} m`], ['Board centre', `${m(S.WARNING.BOARD_Z)} up`], ['Where', `${S.PLACE.WARNING_BEFORE} m before a station, each way`]]),
      kit('signs', 'notice-board', 'Notice board', [['Board', `${S.NOTICE.BOARD_W} × ${S.NOTICE.BOARD_H} m`], ['Notices', 'our own wording, Marathi, Hindi and English'], ['Where', "past each end of a station's platforms"]]),
      kit('signs', 'track-board', 'Track board', [['Board', `${S.TRACK_BOARD.BOARD} m square, ${m(S.TRACK_BOARD.BOARD_Z)} up`], ['Faces', 'a speed limit before a sharp curve, T/P past it, W/L (whistle) before a level crossing'], ['Speed', `${S.PLACE.CANT_K}·√radius km/h, where under ${S.PLACE.LINE_KMH}`]]),
      kit('signs', 'stop-board', 'Stop board', [['Board', `${S.TRACK_BOARD.BOARD} m square, ${m(S.TRACK_BOARD.STOP_Z)} up`], ['Face', 'STOP over थांबा, red'], ['Where', `${m(S.PLACE.STOP_BEYOND)} beyond every buffer stop`]]),
    ],
  },
  {
    group: 'Lineside equipment',
    entries: [
      kit('lineside', 'trough', 'Cable trough', [['Section', `${mm(LS.TROUGH.W)} × ${mm(LS.TROUGH.H)}`], ['From the outer track', m(LS.PLACE.TROUGH_GAP)]]),
      kit('lineside', 'location-box', 'Location box', [['Cabinet', `${LS.BOX.L} × ${LS.BOX.W} × ${LS.BOX.H} m`], ['Where', 'beside turnouts and level crossings']]),
      kit('lineside', 'box-fence', 'Box fence', [['Pickets', `${m(LS.CLUTTER.FENCE.H)} high, ${m(LS.CLUTTER.FENCE.PICKET)} apart`], ['Where', 'round some location boxes, a gate on the far side']]),
      kit('lineside', 'sleeper-stack', 'Spare sleepers', [['Stack', `${LS.CLUTTER.SLEEPER.LAYERS} layers of ${LS.CLUTTER.SLEEPER.ROW}`], ['Sleeper', `${m(LS.CLUTTER.SLEEPER.L)} long`]]),
      kit('lineside', 'spare-rails', 'Spare rails', [['Length', m(LS.CLUTTER.RAIL_L)], ['Where', 'lying in the cess']]),
      kit('lineside', 'rubble', 'Rubble', [['What', 'broken concrete and old sleepers'], ['Where', 'lying in the cess']]),
      kit('lineside', 'relay-hut', 'Relay hut', [['Building', `${LS.HUT.L} × ${LS.HUT.W} m, ${m(LS.HUT.H)} high`], ['Where', `one near each station, ${LS.PLACE.HUT_FROM_STATION} m out`]]),
      kit('lineside', 'wall-precast', 'Wall, precast panels', [['Bay', m(LS.WALL.BAY)], ['Height', m(LS.WALL.PRECAST.H)], ['Panels', String(LS.WALL.PRECAST.PANELS)]]),
      kit('lineside', 'wall-brick', 'Wall, brick', [['Bay', m(LS.WALL.BAY)], ['Height', m(LS.WALL.BRICK.H)]]),
      kit('lineside', 'fence', 'Fence', [['Bay', m(LS.FENCE.BAY)], ['Height', m(LS.FENCE.H)], ['Strands', String(LS.FENCE.STRANDS)], ['Where', 'north of Virar']]),
      kit('lineside', 'railing', 'Railing between tracks', [['Bay', m(LS.RAILING.BAY)], ['Height', m(LS.RAILING.H)], ['Bars', `every ${mm(LS.RAILING.PITCH)}`], ['Where', `between neighbouring tracks at every station, ${LS.PLACE.RAILING_REACH} m each way`]]),
      kit('lineside', 'tuft-dry', 'Dry grass tuft', [['Blades', String(LS.TUFT.KINDS['tuft-dry'].BLADES)], ['Height', `${m(LS.TUFT.KINDS['tuft-dry'].H[0])} to ${m(LS.TUFT.KINDS['tuft-dry'].H[1])}`], ['Where', `in patches along both cesses, ${m(LS.PLACE.TUFT_CLEAR)} or more from a rail, and between tracks ${m(LS.PLACE.TUFT_GAP_MIN)} or more apart`]]),
      kit('lineside', 'tuft-green', 'Green grass tuft', [['Blades', String(LS.TUFT.KINDS['tuft-green'].BLADES)], ['Height', `${m(LS.TUFT.KINDS['tuft-green'].H[0])} to ${m(LS.TUFT.KINDS['tuft-green'].H[1])}`]]),
      kit('lineside', 'tuft-tall', 'Tall dry stems', [['Blades', String(LS.TUFT.KINDS['tuft-tall'].BLADES)], ['Height', `${m(LS.TUFT.KINDS['tuft-tall'].H[0])} to ${m(LS.TUFT.KINDS['tuft-tall'].H[1])}`]]),
    ],
  },
  {
    group: 'Overhead equipment',
    entries: [
      kit('ohe', null, 'Mast, portal and anchors, put together', [['Contact wire', `${m(O.WIRE.CONTACT)} above rail`], ['Catenary', `${m(O.WIRE.CATENARY)} above rail`], ['Span', `${m(O.PLACE.SPAN)} on straight track, down to ${m(O.PLACE.SPANS[O.PLACE.SPANS.length - 1][1])} on tight curves`], ['Portal', `from ${O.PLACE.PORTAL_FROM} tracks side by side`]]),
      kit('ohe', 'mast', 'Lattice mast', [['Height', m(O.MAST.H)], ['Section', `two channels, ${mm(O.MAST.LATTICE.W)} × ${mm(O.MAST.LATTICE.D)}, laced`], ['Where', 'most masts, every portal']]),
      kit('ohe', 'mast-i', 'I-beam mast', [['Height', m(O.MAST.H)], ['Section', `I, ${mm(O.MAST.IBEAM.FLANGE)} × ${mm(O.MAST.IBEAM.DEPTH)}`], ['Where', `${Math.round(O.PLACE.I_SHARE * 100)}% of cantilever masts, by stretch`]]),
      kit('ohe', 'cantilever', 'Cantilever, at the mast', [['Hinges', 'two, on a band round the mast'], ['Insulators', `${O.CANTILEVER.SHEDS} sheds, ${mm(O.CANTILEVER.INSULATOR[1])} long`]]),
      kit('ohe', 'cantilever-arm', 'Cantilever tubes', [['Tubes', `top, stay and registration, ${mm(O.CANTILEVER.TUBE * 2)} across`], ['Built', 'stretched from the insulators to the track']]),
      kit('ohe', 'cantilever-end', 'Cantilever, at the track', [['Holds', 'the catenary, and the contact wire by its steady arm'], ['Overhang', `${m(O.CANTILEVER.OVERHANG)} beyond the track`]]),
      kit('ohe', 'portal-bay', 'Portal girder bay', [['Section', `${mm(O.PORTAL.BOOM_W)} × ${mm(O.PORTAL.BOOM_H)}, laced`], ['Built', `${m(O.PORTAL.BAY)} long, repeated across its tracks`]]),
      kit('ohe', 'drop', 'Drop', [['Where', 'under a portal boom, one over each track']]),
      kit('ohe', 'anchor', 'Anchor mast', [['Where', `where a wire run ends, ${m(O.ANCHOR.RUN)} beyond it`], ['Weights', `${O.ANCHOR.WEIGHTS}, on a pulley, keeping the wires taut`], ['Wires meet it', `${m(O.ANCHOR.CONTACT_AT)} and ${m(O.ANCHOR.CATENARY_AT)} above rail`]]),
    ],
  },
  {
    group: 'People',
    entries: (Object.entries(peopleLayout.FIGURES) as [string, { _: string; H: number }][]).map(([piece, f]) =>
      kit('people', piece, f._.split(':')[0].replace(/\.$/, ''), [
        ['Height', `${f.H} m`],
        ['Where', 'waiting on the platforms, in lanes back from the edge, a few at night and crowds in the peak'],
      ]),
    ),
  },
  { group: 'Baked rails', entries: [{ kind: 'rails', id: 'rails', title: 'Turnouts and crossings', note: HOW.rails }] },
]
