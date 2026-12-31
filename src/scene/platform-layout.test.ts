import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { dressPlatform, platformNumbers, RailIndex, roofIsBlue, spine, type FaceIndex, type PlatformKitInfo, type Pt } from './platform-layout'

const KIT: PlatformKitInfo = {
  bay: 6,
  width: 8,
  widthMin: 4,
  widthMax: 11,
  hangAt: 0.62,
  benches: { island: 2.8, side: 1.25, row: 2.2 },
  platform: { CANOPY_SHARE: 0.7, END_BOARD_IN: 5, SIGN_EVERY: 100, ROUNDEL_COLUMNS: 4, BOARD_EVERY: 90, BENCH_EVERY: 24, SIDE_BENCH_IN: 2.93, BLUE_SHARE: 0.2, LAMP_EVERY: 15, LAMP_CLEAR: 3.5, LAMP_BACK_IN: 0.45 },
}
const FACES: FaceIndex = { stations: ['dadar'], labels: ['4', '4|5', '5', '5|4'], singles: ['4', '5'] }

// An island 270 m long and 10 m wide running north (-z), a track along each side.
const ISLAND: Pt[] = [
  [-5, 0],
  [5, 0],
  [5, -270],
  [-5, -270],
]
const BOTH = new RailIndex([
  [
    [-6.7, 20],
    [-6.7, -290],
  ],
  [
    [6.7, 20],
    [6.7, -290],
  ],
])
const count = (d: ReturnType<typeof dressPlatform>, piece: string) => d!.placements.filter((p) => p.piece === piece)

describe('the platform kit on a platform', () => {
  it('follows the outline: its middle and width all along', () => {
    const sp = spine(ISLAND)
    expect(sp.at(-1)!.s).toBeGreaterThan(260)
    for (const q of sp) {
      expect(q.w).toBeCloseTo(10, 5)
      expect(q.c[0]).toBeCloseTo(0, 5)
    }
  })

  it('finds a track along both sides of an island, and none along a wall', () => {
    expect(dressPlatform(ISLAND, 'dadar', '4;5', KIT, FACES, BOTH)!.facing).toEqual([-1, 1])
    const east = new RailIndex([
      [
        [6.7, 20],
        [6.7, -290],
      ],
    ])
    expect(dressPlatform(ISLAND, 'dadar', '5', KIT, FACES, east)!.facing).toEqual([1])
  })

  it('stands lamp posts down the open stretches beyond the roof, none under it, clear of every other piece', () => {
    const d = dressPlatform(ISLAND, 'dadar', '4;5', KIT, FACES, BOTH)!
    const roof = d.placements.filter((p) => p.piece.startsWith('canopy-bay')).map((p) => -p.z)
    const [r0, r1] = [Math.min(...roof), Math.max(...roof) + 6]
    const posts = count(d, 'lamp-post')
    expect(posts.length).toBeGreaterThanOrEqual(4)
    for (const p of posts) {
      expect(-p.z < r0 || -p.z > r1).toBe(true)
      expect(Math.abs(p.x)).toBeLessThan(0.01)
      for (const o of d.placements) if (o !== p && !o.piece.startsWith('lamp-post')) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThanOrEqual(3.5)
    }
    // Both ends, not one.
    expect(posts.some((p) => -p.z < r0)).toBe(true)
    expect(posts.some((p) => -p.z > r1)).toBe(true)
  })

  it('stands a one-armed post at the back of a platform with a track along one side, its arm over the track', () => {
    const east = new RailIndex([
      [
        [6.7, 20],
        [6.7, -290],
      ],
    ])
    const d = dressPlatform(ISLAND, 'dadar', '5', KIT, FACES, east)!
    const posts = count(d, 'lamp-post-single')
    expect(posts.length).toBeGreaterThanOrEqual(4)
    expect(count(d, 'lamp-post')).toHaveLength(0)
    for (const p of posts) expect(p.x).toBeCloseTo(-5 + 0.45, 1)
  })

  it('roofs the middle share in whole bays, a column under each', () => {
    const d = dressPlatform(ISLAND, 'dadar', '4;5', KIT, FACES, BOTH)!
    const bays = d.placements.filter((p) => p.piece.startsWith('canopy-bay')).length
    expect(bays).toBe(Math.floor((d.length * 0.7) / 6))
    expect(count(d, 'canopy-column')).toHaveLength(bays)
  })

  it('hangs a fan over each slope of each bay, unstretched, at the end of its stretched rod, but where a board hangs', () => {
    const d = dressPlatform(ISLAND, 'dadar', '4;5', { ...KIT, fan: { x: 2 } }, FACES, BOTH)!
    const bays = d.placements.filter((p) => p.piece.startsWith('canopy-bay'))
    const fans = count(d, 'canopy-fan')
    const boards = d.placements.filter((p) => ['indicator-1', 'indicator-2', 'train-board', 'clock', 'number-sign'].includes(p.piece))
    expect(boards.length).toBeGreaterThan(0)
    // A board hung over a side takes its truss's fan on that side, and no fan comes near one.
    expect(fans).toHaveLength(bays.length * 2 - boards.length)
    for (const f of fans) for (const b of boards) expect(Math.hypot(f.x - b.x, f.z - b.z)).toBeGreaterThan(3)
    for (const f of fans) expect(f.scaleX).toBe(1)
    // 10 m wide, 0.6 m in from each edge: the roof is 8.8 m across, the kit's 8 stretched 1.1 times.
    expect(new Set(fans.map((f) => Math.abs(f.x).toFixed(3)))).toEqual(new Set([(2 * 8.8 / 8).toFixed(3)]))
  })

  it('roofs a platform with a track along one side with a single slope, its columns back from the track', () => {
    for (const side of [1, -1]) {
      const rail = new RailIndex([
        [
          [side * 6.7, 20],
          [side * 6.7, -290],
        ],
      ])
      const d = dressPlatform(ISLAND, 'dadar', '5', KIT, FACES, rail)!
      const bays = [...count(d, 'canopy-bay-single'), ...count(d, 'canopy-bay-single-striped')]
      expect(count(d, 'canopy-bay')).toHaveLength(0)
      expect(count(d, 'canopy-board')).toHaveLength(0)
      expect(bays.length).toBe(Math.floor((d.length * 0.7) / 6))
      // 10 m wide, 0.6 m in from each edge: the slope reaches 5.5 m (the kit's widest) out
      // from the columns to the eaves over the track, 4.4 m out from the middle.
      for (const c of count(d, 'canopy-column')) expect(c.x).toBeCloseTo(side * -1.1, 5)
      for (const b of bays) {
        expect(b.scaleX).toBeCloseTo(5.5 / 4, 5)
        expect(b.x).toBeCloseTo(side * -1.1, 5)
      }
      // Its signs hang over the track's half.
      const hung = d.placements.filter((p) => p.piece.startsWith('indicator') || p.piece === 'number-sign')
      expect(hung.length).toBeGreaterThan(0)
      for (const p of hung) expect(p.x * side).toBeGreaterThan(1.5)
    }
  })

  it("gives some Stations' islands the butterfly roof, and never a side platform", () => {
    const stations = Array.from({ length: 30 }, (_, i) => `station${i}`)
    const faces = { ...FACES, stations }
    const east = new RailIndex([
      [
        [6.7, 20],
        [6.7, -290],
      ],
    ])
    let butterflies = 0
    for (const st of stations) {
      const island = dressPlatform(ISLAND, st, '4;5', KIT, faces, BOTH)!
      const valley = count(island, 'canopy-bay-valley').length
      if (valley) {
        butterflies++
        // All of it, with no roof-end board: those are the gable's outline.
        expect(island.placements.filter((p) => p.piece.startsWith('canopy-bay')).length).toBe(valley)
        expect(count(island, 'canopy-board')).toHaveLength(0)
      }
      expect(count(dressPlatform(ISLAND, st, '5', KIT, faces, east)!, 'canopy-bay-valley')).toHaveLength(0)
    }
    expect(butterflies).toBeGreaterThan(4)
    expect(butterflies).toBeLessThan(20)
  })

  it('stands a name board at each end, across the platform', () => {
    const d = dressPlatform(ISLAND, 'dadar', '4;5', KIT, FACES, BOTH)!
    const boards = [...count(d, 'name-board'), ...count(d, 'name-board-classic')]
    expect(boards).toHaveLength(2)
    const zs = boards.map((b) => b.z).sort((a, b) => a - b)
    expect(zs[0]).toBeLessThan(-250)
    expect(zs[1]).toBeGreaterThan(-20)
  })

  it("hangs each side's own number over it, the lower to the west", () => {
    const d = dressPlatform(ISLAND, 'dadar', '4;5', KIT, FACES, BOTH)!
    const signs = count(d, 'number-sign')
    expect(signs.length).toBeGreaterThanOrEqual(2)
    for (const s of signs) {
      const n = FACES.labels[s.tiles!.sign_face]
      expect(n).toBe(s.x < 0 ? '4' : '5')
    }
  })

  it('hangs indicators over both sides, never two at one truss', () => {
    const d = dressPlatform(ISLAND, 'dadar', '4;5', KIT, FACES, BOTH)!
    const hung = d.placements.filter((p) => ['number-sign', 'indicator-1', 'indicator-2', 'train-board', 'clock'].includes(p.piece))
    expect(hung.some((p) => p.x < 0 && p.piece.startsWith('indicator'))).toBe(true)
    expect(hung.some((p) => p.x > 0 && p.piece.startsWith('indicator'))).toBe(true)
    const spots = hung.map((p) => `${Math.sign(p.x)}:${p.z.toFixed(1)}`)
    expect(new Set(spots).size).toBe(spots.length)
  })

  it('keeps the side benches inside the tactile strip, facing their track', () => {
    const d = dressPlatform(ISLAND, 'dadar', '4;5', KIT, FACES, BOTH)!
    const benches = count(d, 'bench-side')
    expect(benches.length).toBeGreaterThan(0)
    for (const b of benches) expect(Math.abs(b.x)).toBeCloseTo(5 - 2.93, 5)
  })

  it('lays the floor band along the sides with a track only', () => {
    const east = new RailIndex([
      [
        [6.7, 20],
        [6.7, -290],
      ],
    ])
    const d = dressPlatform(ISLAND, 'dadar', '5', KIT, FACES, east)!
    expect(d.floor).toHaveLength(1)
    expect(d.floor[0].edge[0][0]).toBeCloseTo(5, 5)
  })

  it('reads an island\'s two numbers however OSM writes them', () => {
    expect(platformNumbers('2;3')).toEqual(['2', '3'])
    expect(platformNumbers('4,5')).toEqual(['4', '5'])
    expect(platformNumbers('4 - 5')).toEqual(['4', '5'])
    expect(platformNumbers('1A')).toEqual(['1A'])
    expect(platformNumbers(undefined)).toEqual([])
  })

  it('roofs most Stations in grey sheet and some in blue, every bay of a Station alike', () => {
    const blue = network.stations.filter((st) => roofIsBlue(st.id, ISLAND, KIT.platform.BLUE_SHARE))
    expect(blue.length).toBeGreaterThan(0)
    expect(blue.length / network.stations.length).toBeLessThan(0.35)
    const paints = (id: string) =>
      new Set(dressPlatform(ISLAND, id, '4;5', KIT, { ...FACES, stations: [id] }, BOTH)!.placements.filter((p) => p.piece.startsWith('canopy-bay')).map((p) => p.paint?.roof ?? 'roof'))
    expect([...paints(blue[0].id)]).toEqual(['roof_blue'])
    const grey = network.stations.find((st) => !blue.includes(st))!
    expect([...paints(grey.id)]).toEqual(['roof'])
  })

  it('under a ridge shed, has its bays and columns in place of its own roof, and hangs its boards from its tie', () => {
    const kit = { ...KIT, shed: { bay: 6, span: 16, gap: [5, 16] as [number, number], inset: 0.5 }, hung: { 'number-sign': 0.635, 'indicator-1': 2.4, 'indicator-2': 2.4, 'train-board': 2.9, clock: 1.1 } }
    const own = dressPlatform(ISLAND, 'dadar', '4;5', kit, FACES, BOTH)!
    // A gap 120–140 m along, where a bridge's deck crosses.
    const d = dressPlatform(ISLAND, 'dadar', '4;5', kit, FACES, BOTH, [], undefined, (s) => (s > 120 && s < 140 ? null : [7, 9]))!
    expect(d.placements.filter((p) => p.piece.startsWith('canopy-bay'))).toHaveLength(0)
    for (const piece of ['canopy-column', 'canopy-fan', 'roundel', 'canopy-board']) expect(count(d, piece), piece).toHaveLength(0)
    const bays = count(d, 'shed-ridge-bay')
    // The bays from 41 m every 6 m: the four whose middles fall in the gap (122–140 m) are left out.
    expect(bays.length).toBe(own.placements.filter((p) => p.piece.startsWith('canopy-bay')).length - 4)
    expect(count(d, 'shed-ridge-column')).toHaveLength(bays.length)
    for (const b of bays) {
      // Off the middle toward the wider reach (east, +x), stretched to both.
      expect(b.x).toBeCloseTo(1, 5)
      expect(b.scaleX * 16).toBeCloseTo(16, 5)
    }
    const boards = d.placements.filter((p) => kit.hung[p.piece as keyof typeof kit.hung])
    expect(boards.length).toBeGreaterThan(4)
    expect(count(d, 'shed-ridge-hanger')).toHaveLength(boards.length)
    for (const b of boards) {
      expect(-b.z < 120 || -b.z > 140, `${b.piece} at ${-b.z}`).toBe(true)
      expect(b.beside).toBeDefined()
    }
  })
})
