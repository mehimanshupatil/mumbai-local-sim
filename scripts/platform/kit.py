# Our own platform kit, built in Blender from the measurements in layout.json:
# a Western Railway suburban platform's roof, columns, benches and signs, read
# off reference photos. No drawing or model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Every piece is built in its own frame: Blender x across the platform, y along
# it, z up from the platform's top. glTF turns it Y-up: three.js (x, y, z) =
# Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material; kit.json gives the sim the
# measurements it places them by):
#   canopy-bay     one BAY of roof, WIDTH across (the sim stretches it across),
#                  its cantilever truss at the bay's middle, tube lights under
#   canopy-bay-striped  the same in blue and white sheets
#   canopy-board   the station's name on the roof's end, a ribbed sheet in the
#                  roof's outline, facing along the platform (canopy_face)
#   canopy-column  the column under each truss, its foot banded red and white
#   canopy-fan     a ceiling fan's head (motor, holders, blades), modelled in Blender as a
#                  part (layout.json CANOPY.FAN.PART); the bay carries only its down-rod,
#                  and the sim hangs the head unstretched at the rod's foot (kit.json fan)
#   bench-island   the back-to-back bench down a platform's middle, long along y
#   bench-side     the two-seater near an edge, facing +x (the track)
#   bench-row      the backless row down the centre, long along y
#   name-board     the principal station name board, the newer kind: in a
#                  frame of square posts under a pitched cap, facing +x and -x;
#                  material board_face is painted per station
#   name-board-classic  the older kind on steel pipes (classic_face)
#   secondary-board  the smaller board along a platform (secondary_face)
#   roundel        the tertiary board, a square on its corner either side of a
#                  column (roundel_face: ring, band and name, by the sim)
#   number-sign    the platform-number board hung from a truss: material
#                  sign_face faces -y and sign_back +y, each painted per platform
#   indicator-1, indicator-2  the train indicator hung from the roof, one row
#                  or two: a painted plate with its LED window (indicator<rows>_face
#                  -y, indicator<rows>_back +y: the sim writes them)
#   clock          the platform clock: red digits on black (clock_face -y,
#                  clock_back +y: the sim sets them to its time)
#   shed-arch-bay, shed-arch-end, shed-arch-column  Bandra's arched train shed:
#                  a bay of it SPAN across (the sim stretches it from platform to
#                  platform), a run's end with its fanned rib and hood, its column
#   shed-ridge-bay, shed-ridge-column  Churchgate's steel truss shed: a gable over
#                  each platform from its middle row of columns, stretched to the
#                  tracks' middles either side; shed-ridge-hanger carries a hung
#                  board's rods up to its tie
#   train-board    the multiline display board: ROWS LED panels between blue
#                  bands (train_board_face -y, train_board_back +y: the sim's)
# The signs follow Indian Railways' published standards (layout.json says which).
import bpy, bmesh, json, math, os, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)

C = L['CANOPY']
COL = L['COLUMN']
# Where the column meets the truss's bottom chord.
COLUMN_TOP = C['EAVES'] - C['TRUSS_DEPTH']

def chord_z(x):
    """The truss's bottom chord's height x out from the column (it rises from
    the column's top toward the eaves). The same at the same share of the
    half-width however far the sim stretches the roof across."""
    return COLUMN_TOP + (C['EAVES'] - 0.2 - COLUMN_TOP) * min(1.0, abs(x) / (C['WIDTH'] / 2 - 0.4))

def roof_under_z(x):
    """The underside of the purlins x out from the ridge."""
    return C['RIDGE'] + (C['EAVES'] - C['RIDGE']) * abs(x) / (C['WIDTH'] / 2) - 0.16

# Where the signs over each side of a platform hang: out from the middle, at
# the truss. The hung pieces are built centred on x = 0 for the +x side, their
# rods reaching the chord at HANG_X + x, and at the truss's line (y = 0); the
# -x side takes the same piece turned round.
HANG_X = L['PLATFORM']['HANG_AT'] * C['WIDTH'] / 2

# ---------------------------------------------------------------- materials

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

MATS = {}
def mat(name, hex_, rough=0.7, metal=0.0, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(hex_)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = srgb(hex_)
        b.inputs['Emission Strength'].default_value = emit
    MATS[name] = m
    return m

mat('roof', '8f969a', 0.55, 0.3)          # the corrugated sheet, weathered grey; the sim paints some Stations' blue
mat('roof_blue', '2f6fae', 0.45, 0.3)     # the blue sheet: the striped roof's, and the newer roofs' edge band
mat('roof_under', 'aeb5ba', 0.7, 0.2)     # its galvanised underside
mat('roof_white', 'e9ecee', 0.45, 0.3)    # the striped roof's white sheets
mat('steel', '3c4650', 0.5, 0.5)          # trusses, purlins, rods
mat('fascia', '6f7472', 0.7)               # weathered grey, as the eaves read in the reference footage (#154)
mat('fan', 'dcd9d2', 0.5)                  # ceiling fans
mat('gutter', '7d8186', 0.45, 0.6)
mat('tube', 'f4f6f8', 0.3, 0.0, 0.0)      # tube lights; the sim lights them after dark
mat('column', '3d4b55', 0.5, 0.4)
mat('lamp_pole', '9aa0a4', 0.5, 0.5)       # the open stretch's lamp posts, galvanised
mat('lamp_head', '3a3e42', 0.5, 0.4)       # their LED heads' housings
mat('column_red', 'a8322b', 0.6)
mat('column_white', 'ece9e2', 0.6)
mat('bench', 'c9ced2', 0.22, 0.9)           # stainless steel
mat('bench_perf', 'a3a9ae', 0.35, 0.85)     # perforated sheet: its holes darken it
mat('bench_slot', '1c1e20', 0.8)
mat('board', 'f2c200', 0.5)                # the standard's yellow
mat('board_frame', '2b2d30', 0.5, 0.4)
mat('pipe', 'b8bcc0', 0.3, 0.9)             # stainless steel pipe
mat('board_post', '8a6f55', 0.7)             # the newer board's frame, painted brown
mat('canopy_board', 'e8a800', 0.5)
mat('canopy_face', 'f2b705', 0.5)           # painted per station by the sim
mat('board_face', 'ffe100', 0.5)            # painted per station by the sim
mat('classic_face', 'ffe100', 0.5)
mat('secondary_face', 'ffe100', 0.5)
mat('roundel_face', 'ffffff', 0.5)
mat('sign', '2459b8', 0.5)                  # lit blue, white figures
mat('sign_face', '2459b8', 0.5)
mat('indicator_frame', '2a3a5c', 0.5, 0.4)   # the box, dark blue-grey
mat('indicator_hanger', '2453a8', 0.5, 0.4)  # its blue steel frame
for _r in (1, 2):                            # the plates, written by the sim
    mat(f'indicator{_r}_face', 'f1eee4', 0.5)
    mat(f'indicator{_r}_back', 'f1eee4', 0.5)
mat('clock_case', '141516', 0.5, 0.3)
mat('clock_face', '070707', 0.4)
mat('clock_back', '070707', 0.4)
mat('train_board_face', '0c0d0d', 0.5)
mat('train_board_back', '0c0d0d', 0.5)
mat('sign_back', '2459b8', 0.5)
mat('shed_sheet', '7b4236', 0.6, 0.2)      # Bandra's arched sheet, red-brown
mat('shed_iron', 'd9dcd6', 0.5, 0.3)       # its iron ribs and columns, painted pale
mat('shed_steel', 'a7b1ab', 0.5, 0.4)      # Churchgate's trusses
mat('shed_column', 'e4e1d9', 0.6)          # its columns, pale
mat('skylight', 'e3ebee', 0.2, 0.0)        # the skylights, pale translucent sheet
             # the other face, its own tile (an island's numbers swap sides)

# ---------------------------------------------------------------- geometry

class Build:
    """Geometry of one piece, one bmesh per material."""
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, lo, hi):
        """An axis-aligned box between corners lo and hi."""
        bm = self.get(m)
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        v = [bm.verts.new(p) for p in [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                                        (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]]
        for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
            bm.faces.new([v[i] for i in f])

    def beam(self, m, a, b, w, h):
        """A rectangular member from a to b (both in the x-z plane at a's y), w along y, h across."""
        bm = self.get(m)
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        side = Vector((0, 1, 0)) * (w / 2)
        up = d.cross(Vector((0, 1, 0))).normalized() * (h / 2)
        ring = lambda p: [bm.verts.new(p + s * side + t * up) for s, t in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
        r0, r1 = ring(a), ring(b)
        bm.faces.new(r0[::-1]); bm.faces.new(r1)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def pipe(self, m, a, b, r, seg=12):
        """A round pipe from a to b."""
        bm = self.get(m)
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        u = d.orthogonal().normalized()
        v = d.cross(u)
        ring = lambda c: [bm.verts.new(c + r * (math.cos(t) * u + math.sin(t) * v)) for t in (2 * math.pi * k / seg for k in range(seg))]
        r0, r1 = ring(a), ring(b)
        bm.faces.new(r0[::-1]); bm.faces.new(r1)
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def face(self, m, corners, uvs):
        """One quad with its UVs (for a face the sim paints)."""
        bm = self.get(m)
        f = bm.faces.new([bm.verts.new(c) for c in corners])
        uv = bm.loops.layers.uv.verify()
        for loop, t in zip(f.loops, uvs):
            loop[uv].uv = t

    def write(self, name):
        objs = []
        for m, bm in self.bm.items():
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces) if m not in ('bench_perf', 'roof', 'roof_blue', 'roof_white', 'roof_under', 'canopy_face', 'board_face', 'classic_face', 'secondary_face', 'roundel_face', 'sign_face', 'sign_back', 'indicator1_face', 'indicator1_back', 'indicator2_face', 'indicator2_back', 'train_board_face', 'train_board_back', 'clock_face', 'clock_back') else None
            me = bpy.data.meshes.new(f'{name}:{m}')
            bm.to_mesh(me)
            bm.free()
            me.materials.append(MATS[m])
            o = bpy.data.objects.new(f'{name}:{m}', me)
            bpy.context.scene.collection.objects.link(o)
            objs.append(o)
        return objs

# ---------------------------------------------------------------- pieces

def rib(y):
    """The corrugation's height at y along the sheet: a trapezoid wave."""
    p = C['RIB_PITCH']
    t = (y % p) / p
    rise = 0.2
    if t < rise:
        return C['RIB_HEIGHT'] * t / rise
    if t < 0.5:
        return C['RIB_HEIGHT']
    if t < 0.5 + rise:
        return C['RIB_HEIGHT'] * (1 - (t - 0.5) / rise)
    return 0.0

def edge_band(b, ys, x, s, z):
    """A deep band of the blue sheet along a roof's edge at x, facing s (±1 across),
    its ribs upright, hung from the edge's height z down VALANCE: the newer
    roofs' edge, in place of a fascia board (read off a reference photo)."""
    zt, zb = z + C['RIB_HEIGHT'] + 0.04, z - C['VALANCE']
    for layer, m, dx in (('out', 'roof_blue', 0.0), ('in', 'roof_under', -C['SHEET'])):
        bm = b.get(m)
        for i in range(len(ys) - 1):
            y0, y1 = ys[i], ys[i + 1]
            x0, x1 = x + s * (rib(y0) + dx), x + s * (rib(y1) + dx)
            quad = (bm.verts.new((x0, y0, zt)), bm.verts.new((x1, y1, zt)), bm.verts.new((x1, y1, zb)), bm.verts.new((x0, y0, zb)))
            # The outside faces out, the inside in: winding by side and layer.
            bm.faces.new(quad[::-1] if (s > 0) == (layer == 'out') else quad)

def canopy_bay(striped=False, single=False, valley=False):
    """One bay of the roof. Valley: the newer butterfly roof, its two slopes
    rising from a gutter down the middle (at the eaves' height) to its edges
    (at the ridge's), a downpipe down the column. Single: the butterfly's +x
    half alone, for a platform with a track along one side: high over the
    track, falling to the gutter along the platform's back, the column under it."""
    b = Build()
    W, BAY = C['WIDTH'], C['BAY']
    # In: the roof's height over the columns; out: at its edges.
    R, E = (C['EAVES'], C['RIDGE']) if valley or single else (C['RIDGE'], C['EAVES'])
    half = W / 2
    # The wave's corners along the bay, so each rib is flat-topped.
    p = C['RIB_PITCH']
    ys = sorted({round(k * p + f * p, 5) for k in range(int(BAY / p) + 1) for f in (0, 0.2, 0.5, 0.7)} | {0.0, BAY})
    ys = [y for y in ys if 0 <= y <= BAY]
    for s in ((1,) if single else (-1, 1)):
        for layer, m, dz in (('top', 'roof', 0.0), ('under', 'roof_under', -C['SHEET'])):
            for i in range(len(ys) - 1):
                # Striped: the sheets alternate blue and white every STRIPE along the bay.
                mm = m
                if striped and layer == 'top':
                    mm = 'roof_white' if int(((ys[i] + ys[i + 1]) / 2) // C['STRIPE']) % 2 else 'roof_blue'
                bm = b.get(mm)
                y0, y1 = ys[i], ys[i + 1]
                quad = (bm.verts.new((0.0, y0, R + rib(y0) + dz)), bm.verts.new((0.0, y1, R + rib(y1) + dz)),
                        bm.verts.new((s * half, y1, E + rib(y1) + dz)), bm.verts.new((s * half, y0, E + rib(y0) + dz)))
                # Top faces up, the underside down: winding by side and layer.
                up = (s > 0) == (layer == 'top')
                bm.faces.new(quad if up else quad[::-1])
        x = s * half
        if valley or single:
            # The newer roofs' edge: a band of the sheet, no fascia board.
            edge_band(b, ys, x, s, E)
        else:
            # Fascia board along the eaves.
            b.box('fascia', (x - 0.015, 0, E - C['FASCIA'] + 0.04), (x + 0.015, BAY, E + 0.06))
        # Purlins under the sheet, evenly down the slope.
        for k in range(C['PURLINS']):
            f = (k + 0.5) / C['PURLINS']
            px, pz = s * half * f, R + (E - R) * f
            b.box('steel', (px - 0.04, 0, pz - 0.16), (px + 0.04, BAY, pz - 0.01))
        # The cantilever truss at the bay's middle: top chord under the sheet, a
        # bottom chord rising gently from the column, and diagonals between.
        y = BAY / 2
        top0, top1 = Vector((0, y, R - 0.06)), Vector((s * (half - 0.05), y, E - 0.06))
        # The bottom chord where chord_z says, whichever way the roof slopes: the hung signs reach it.
        bot0, bot1 = Vector((0, y, COLUMN_TOP)), Vector((s * (half - 0.4), y, C['EAVES'] - 0.2))
        b.beam('steel', top0, top1, 0.14, 0.12)
        b.beam('steel', bot0, bot1, 0.12, 0.1)
        n = 4
        for k in range(n):
            t0, t1 = k / n, (k + 1) / n
            a = bot0.lerp(bot1, t0) if k % 2 == 0 else top0.lerp(top1, t0)
            c = top0.lerp(top1, t1) if k % 2 == 0 else bot0.lerp(bot1, t1)
            b.beam('steel', a, c, 0.08, 0.06)
        b.beam('steel', top1, bot1, 0.08, 0.06)
    if valley or single:
        # The gutter down the middle (along the back, for a single roof): a channel under the sheets' low edges.
        G = C['GUTTER']
        b.box('gutter', (-G['W'] / 2, 0, R - G['D']), (G['W'] / 2, BAY, R - G['D'] + 0.02))
        for sx_ in (-1, 1):
            b.box('gutter', (sx_ * G['W'] / 2 - 0.01, 0, R - G['D']), (sx_ * G['W'] / 2 + 0.01, BAY, R + 0.03))
        # A downpipe from it down the column's side, to the platform.
        h = L['COLUMN']['SIZE'] / 2 + 0.06
        b.pipe('gutter', (0, BAY / 2 + h, R - G['D']), (0, BAY / 2 + h, 0.05), G['PIPE'] / 2)
        # The tube lights: a single roof's out under the slope, hung from the truss's bottom chord.
        tx = C['SINGLE_TUBES_AT'] * (half - 0.4) if single else 0.0
    else:
        # Ridge cap; the tube lights under the ridge.
        b.box('roof', (-0.18, 0, R + C['RIB_HEIGHT']), (0.18, BAY, R + C['RIB_HEIGHT'] + 0.03))
        tx = 0.0
    # Ceiling fans' down-rods from the truss over each slope; the heads are canopy-fan.
    for s in ((1,) if single else (-1, 1)):
        fx = s * FAN_X
        b.pipe('steel', (fx, BAY / 2, chord_z(fx)), (fx, BAY / 2, FAN_Z), 0.015, 8)
    tz = chord_z(tx)
    # A longitudinal tie along the chord, and the tubes hung from it.
    b.box('steel', (tx - 0.04, 0, tz - 0.02), (tx + 0.04, BAY, tz + 0.06))
    for k in range(C['TUBES']):
        cy = BAY * (k + 0.5) / C['TUBES']
        tl = C['TUBE_LENGTH'] / 2
        b.box('steel', (tx - 0.05, cy - tl, tz - 0.12), (tx + 0.05, cy + tl, tz - 0.06))
        b.box('tube', (tx - 0.025, cy - tl + 0.05, tz - 0.16), (tx + 0.025, cy + tl - 0.05, tz - 0.12))
    return b

FAN = C['FAN']
FAN_X = FAN['AT'] * (C['WIDTH'] / 2 - 0.4)   # out from the column, before the sim stretches the bay
FAN_Z = chord_z(FAN_X) - FAN['DROP']          # the rod's foot: the head's socket (chord_z keeps its height when stretched)
FAN_MATS = {'MAT_Paint_FanWhite': 'fan', 'MAT_Metal_Holder': 'steel'}

class Part:
    """A piece modelled in Blender as a part of its own, served to export() like a Build:
    write() copies its objects in, one per kit material, moved up by z. Its origin is
    where it hangs or stands."""
    def __init__(self, path, mats, z=0.0):
        self.path, self.mats, self.z = os.path.join(HERE, '..', '..', path), mats, z

    def write(self, name):
        with bpy.data.libraries.load(self.path) as (src, dst): dst.objects = list(src.objects)
        by_mat = {}
        for o in dst.objects:
            me = o.data.copy(); me.transform(o.matrix_basis)
            me.transform(Matrix.Translation((0, 0, self.z)))
            by_mat.setdefault(self.mats[me.materials[0].name.split('.')[0]], []).append(me)   # a second load adds .001
        objs = []
        for m, meshes in by_mat.items():
            bm = bmesh.new()
            for me in meshes: bm.from_mesh(me)
            out = bpy.data.meshes.new(f'{name}:{m}'); bm.to_mesh(out); bm.free()
            out.materials.clear(); out.materials.append(MATS[m])
            o = bpy.data.objects.new(f'{name}:{m}', out)
            bpy.context.scene.collection.objects.link(o)
            objs.append(o)
        return objs

def canopy_fan():
    """The ceiling fan's head, its sweep checked against layout.json (CANOPY.FAN.R)."""
    part = Part(FAN['PART'], FAN_MATS, FAN_Z)
    with bpy.data.libraries.load(part.path) as (src, dst): dst.objects = list(src.objects)
    r = max(math.hypot(*(o.matrix_basis @ v.co).xy) for o in dst.objects for v in o.data.vertices)
    assert abs(r - FAN['R']) < 0.02, f"{FAN['PART']} sweeps {2 * r:.2f} m, layout.json CANOPY.FAN.R says {FAN['R']}"
    for o in dst.objects: bpy.data.objects.remove(o)
    return part

def canopy_board():
    """The station's name on the roof's end, a corrugated sheet painted yellow,
    its ribs upright, in the roof's own outline: a straight bottom below the
    eaves, sides up to the eaves and two edges rising with the roof's slopes
    to the ridge, so the sheet lies on its top. The full roof wide (stretched with the bays),
    leaning out at the top so it reads from below. Faces -y at the bay's start;
    its back (+y, under the roof) painted the same, for a roof turned round."""
    CB = L['CANOPY_BOARD']
    b = Build()
    W = C['WIDTH'] + 0.04          # a hair past the fascias, so their ends are hidden
    over = C['RIB_HEIGHT'] + CB['OVER_ROOF']
    zt = C['RIDGE'] + over
    ze = C['EAVES'] + over
    z0 = C['EAVES'] - CB['BELOW_EAVES']
    t = math.tan(math.radians(CB['TILT']))
    D = CB['DEPTH']
    top = lambda x: ze + (zt - ze) * (1 - abs(x) / (W / 2))
    outline = [(-W / 2, z0), (W / 2, z0), (W / 2, ze), (0.0, zt), (-W / 2, ze)]
    # Out from the board's plane by `out` (-y is out, toward the platform).
    at = lambda x, z, out=0.0: (x, -(z - z0) * t - out, z)
    # The body behind the ribs: the outline, DEPTH thick.
    bm = b.get('canopy_board')
    front = [bm.verts.new(at(x, z)) for x, z in outline]
    back = [bm.verts.new(at(x, z, -D)) for x, z in outline]
    bm.faces.new(front[::-1]); bm.faces.new(back)
    n = len(outline)
    for k in range(n):
        q = (k + 1) % n
        bm.faces.new((front[k], front[q], back[q], back[k]))
    # The ribbed front, painted: upright strips at the wave's corners (and the
    # peak), each out by the wave's height there; UVs over the outline's box.
    P, Hr = CB['RIB_PITCH'], CB['RIB_DEPTH']
    def wave(x):
        u = ((x + W / 2) % P) / P
        return Hr * (min(1.0, u / 0.15) if u < 0.5 else max(0.0, 1 - (u - 0.5) / 0.15)) if u < 0.65 else 0.0
    xs = sorted({round(-W / 2 + k * P + f * P, 5) for k in range(int(W / P) + 1) for f in (0, 0.15, 0.5, 0.65)} | {0.0, -W / 2, W / 2})
    xs = [x for x in xs if -W / 2 <= x <= W / 2]
    uv = lambda x, z: ((x + W / 2) / W, (z - z0) / (zt - z0))
    face_m = 'canopy_face'
    bf = b.get(face_m)
    uvl = bf.loops.layers.uv.verify()
    for a, c in zip(xs, xs[1:]):
        quad = [(a, z0), (c, z0), (c, top(c)), (a, top(a))]
        f = bf.faces.new([bf.verts.new(at(x, z, 0.002 + wave(x))) for x, z in quad])
        for loop, (x, z) in zip(f.loops, quad):
            loop[uvl].uv = uv(x, z)
    # The back, flat, read from under the roof: its right is the front's left.
    m = 0.03
    inner = [(-W / 2 + m, z0 + m), (W / 2 - m, z0 + m), (W / 2 - m, ze - m), (0.0, zt - m), (-W / 2 + m, ze - m)]
    b.face(face_m, [at(-x, z, -D - 0.002) for x, z in inner], [uv(x, z) for x, z in inner])
    return b

def canopy_column():
    b = Build()
    h = COL['SIZE'] / 2
    y = C['BAY'] / 2
    b.box('steel', (-COL['BASE'] / 2, y - COL['BASE'] / 2, 0), (COL['BASE'] / 2, y + COL['BASE'] / 2, 0.025))
    red, white = COL['RED'], COL['WHITE']
    e = 0.004  # the paint bands stand a hair proud of the steel
    b.box('column_red', (-h - e, y - h - e, 0.025), (h + e, y + h + e, red))
    b.box('column_white', (-h - e, y - h - e, red), (h + e, y + h + e, red + white))
    b.box('column', (-h, y - h, red + white), (h, y + h, COLUMN_TOP))
    # Cap plate where the truss sits.
    b.box('steel', (-h - 0.05, y - h - 0.05, COLUMN_TOP - 0.02), (h + 0.05, y + h + 0.05, COLUMN_TOP))
    return b

def stadium(L_, R, n=10):
    """The outline of an oval with straight sides along y: length L_, half-width R."""
    pts = []
    for end, cy in ((1, L_ / 2 - R), (-1, -L_ / 2 + R)):
        for k in range(n + 1):
            a = math.pi * k / n
            pts.append((end * R * math.cos(a), cy + end * R * math.sin(a)))
    return pts

def pipe_loop(b, m, pts, z, r):
    for p0, p1 in zip(pts, pts[1:] + pts[:1]):
        b.pipe(m, (p0[0], p0[1], z), (p1[0], p1[1], z), r, seg=8)

def plate(b, m, poly, z, t):
    """A flat plate t thick over a convex polygon [(x, y)], its top at z."""
    bm = b.get(m)
    bot = [bm.verts.new((x, y, z - t)) for x, y in poly]
    top = [bm.verts.new((x, y, z)) for x, y in poly]
    bm.faces.new(bot[::-1]); bm.faces.new(top)
    for i in range(len(poly)):
        j = (i + 1) % len(poly)
        bm.faces.new((bot[i], bot[j], top[j], top[i]))

def legs(b, at, h, w=0.06, foot=0.2):
    for x, y in at:
        b.box('bench', (x - foot / 2, y - foot / 2, 0), (x + foot / 2, y + foot / 2, 0.012))
        b.box('bench', (x - w / 2, y - w / 2, 0.012), (x + w / 2, y + w / 2, h))

def bench_island():
    """Back to back down the platform's middle, long along y."""
    B = L['BENCH_ISLAND']
    b = Build()
    Ln, D, sh, r = B['LENGTH'], B['DEPTH'], B['SEAT_H'], B['TUBE']
    R = D / 2
    pipe_loop(b, 'bench', stadium(Ln, R), sh - r, r)
    # The seat: panels either side of a spine, half-discs at the ends.
    straight = Ln - 2 * R
    n, g = B['PANELS'], 0.015
    for side in (-1, 1):
        x0, x1 = side * 0.05, side * (R - r * 1.5)
        for k in range(n):
            y0 = -straight / 2 + k * straight / n + g / 2
            y1 = y0 + straight / n - g
            plate(b, 'bench_perf', [(min(x0, x1), y0), (max(x0, x1), y0), (max(x0, x1), y1), (min(x0, x1), y1)], sh - 0.005, 0.006)
    for end in (-1, 1):
        cy = end * (straight / 2 + g / 2)
        fan = [(0.0, cy)] + [((R - r * 1.5) * math.cos(a), cy + end * (R - r * 1.5) * math.sin(a)) for a in (math.pi * k / 10 for k in range(11))]
        plate(b, 'bench_perf', fan if end > 0 else fan[::-1], sh - 0.005, 0.006)
    b.box('bench', (-0.05, -Ln / 2 + R, sh - 0.05), (0.05, Ln / 2 - R, sh - 0.005))      # the spine
    for side in (-1, 1):                                                                 # rails under the panels
        b.box('bench', (side * 0.3 - 0.02, -straight / 2, sh - 0.06), (side * 0.3 + 0.02, straight / 2, sh - 0.02))
    legs(b, [(sx * 0.3, sy * (straight / 2 - 0.15)) for sx in (-1, 1) for sy in (-1, 1)], sh - 0.06)
    # The backrest: a plate on two posts, upright slots of varied lengths through it.
    bl, bt, t = B['BACK_LENGTH'], B['BACK_TOP'], 0.012
    z0 = sh + 0.1
    for y in (-bl / 2 - 0.03, bl / 2 + 0.03):
        b.box('bench', (-0.025, y - 0.025, sh - 0.05), (0.025, y + 0.025, bt))
    b.box('bench', (-t / 2, -bl / 2, z0), (t / 2, bl / 2, bt))
    for k in range(B['SLOTS']):
        y = -bl / 2 + (k + 0.5) * bl / B['SLOTS']
        h = (0.06, 0.12, 0.09, 0.16, 0.07)[k % 5]
        zt = bt - 0.06
        for side in (-1, 1):
            x = side * (t / 2 + 0.001)
            b.box('bench_slot', (x - 0.0005, y - 0.006, zt - h), (x + 0.0005, y + 0.006, zt))
    return b

def bench_side():
    """The two-seater, facing +x: one perforated sheet bent into seat and back,
    on a tube frame looped at each end."""
    B = L['BENCH_SIDE']
    b = Build()
    Ln, sh, sd, bh, r = B['LENGTH'], B['SEAT_H'], B['SEAT_D'], B['BACK_H'], B['TUBE']
    # The sheet's profile in x-z, front lip to the back's top, swept along y.
    fx, bx = sd / 2, -sd / 2
    prof = [(fx + 0.02, sh - 0.03), (fx, sh), (bx + 0.08, sh - 0.015)]
    for k in range(1, 6):                       # the bend up into the back
        a = math.pi / 2 * k / 6
        prof.append((bx + 0.08 - 0.08 * math.sin(a), sh - 0.015 + 0.08 * (1 - math.cos(a))))
    tilt = math.radians(14)
    x1, z1 = prof[-1]
    prof += [(x1 - (bh - z1) * math.tan(tilt) * f, z1 + (bh - z1) * f) for f in (0.5, 1.0)]
    prof.append((prof[-1][0] + 0.03, bh + 0.02))  # the rolled top
    bm = b.get('bench_perf')
    t = 0.006
    for (xa, za), (xb, zb) in zip(prof, prof[1:]):
        # Its top surface, and its underside t below (or behind) it.
        nx, nz = -(zb - za), (xb - xa)
        nl = math.hypot(nx, nz) or 1
        ox, oz = -nx / nl * t, -nz / nl * t
        q = [bm.verts.new(v) for v in ((xa, -Ln / 2, za), (xb, -Ln / 2, zb), (xb, Ln / 2, zb), (xa, Ln / 2, za))]
        u = [bm.verts.new(v) for v in ((xa + ox, -Ln / 2, za + oz), (xb + ox, -Ln / 2, zb + oz), (xb + ox, Ln / 2, zb + oz), (xa + ox, Ln / 2, za + oz))]
        bm.faces.new(q); bm.faces.new(u[::-1])
    # The end frames: a loop following the sheet's outline under it, down to the floor.
    for y in (-Ln / 2 + 0.02, Ln / 2 - 0.02):
        path = [(fx - 0.02, 0.0), (fx - 0.02, sh - 0.03), (bx + 0.06, sh - 0.04)] + [(x - 0.015, z - 0.01) for x, z in prof[3:-1]] + [(bx - 0.02, sh - 0.04), (bx + 0.02, 0.0), (fx - 0.02, 0.0)]
        for (xa, za), (xb, zb) in zip(path, path[1:]):
            b.pipe('bench', (xa, y, za), (xb, y, zb), r, seg=8)
    for x, z in ((fx - 0.02, sh - 0.03), (bx + 0.06, sh - 0.04), (prof[-2][0] - 0.015, prof[-2][1] - 0.05)):
        b.pipe('bench', (x, -Ln / 2, z), (x, Ln / 2, z), r, seg=8)
    return b

def bench_row():
    """The backless row down the platform's centre, long along y: dished
    perforated seats with rolled edges, raised strips between, two T-legs."""
    B = L['BENCH_ROW']
    b = Build()
    n, sl, D, sh = B['SEATS'], B['SEAT_L'], B['DEPTH'], B['SEAT_H']
    Ln = n * sl
    for k in range(n):
        y0 = -Ln / 2 + k * sl + 0.012
        y1 = y0 + sl - 0.024
        plate(b, 'bench_perf', [(-D / 2 + 0.03, y0), (D / 2 - 0.03, y0), (D / 2 - 0.03, y1), (-D / 2 + 0.03, y1)], sh - 0.01, 0.006)
    for x in (-D / 2 + 0.02, D / 2 - 0.02):        # the rolled edges
        b.pipe('bench', (x, -Ln / 2, sh), (x, Ln / 2, sh), 0.02, seg=8)
    for k in range(n + 1):                          # the strips between seats
        y = -Ln / 2 + k * sl
        b.box('bench', (-D / 2 + 0.02, y - 0.02, sh - 0.012), (D / 2 - 0.02, y + 0.02, sh + 0.012))
    for x in (-0.12, 0.12):                         # the beams under
        b.box('bench', (x - 0.02, -Ln / 2 + 0.05, sh - 0.07), (x + 0.02, Ln / 2 - 0.05, sh - 0.02))
    for y in (-Ln / 2 + sl * 0.9, Ln / 2 - sl * 0.9):  # the T-legs
        b.box('bench', (-0.16, y - 0.1, 0), (0.16, y + 0.1, 0.012))
        b.box('bench', (-0.02, y - 0.04, 0.012), (0.02, y + 0.04, sh - 0.07))
        b.box('bench', (-0.2, y - 0.03, sh - 0.09), (0.2, y + 0.03, sh - 0.07))
    return b

def pipe_board(b, N, face):
    """A sign on two steel pipes with pipe rails above and below it (IRICEN sheets
    24-25): the sheet across y, faces at +x and -x, each read the right way round."""
    W, H, z0, po, ra = N['WIDTH'], N['HEIGHT'], N['BOTTOM'], N['POST'], N['RAIL']
    top = z0 + H + N['ABOVE']
    for y in (-W / 2 - po / 2, W / 2 + po / 2):
        b.pipe('pipe', (0, y, 0), (0, y, top + po / 2), po / 2)
        b.pipe('pipe', (0, y, top + po / 2), (0, y, top + po), po / 2 + 0.008)  # the cap
    for z in (top, z0 - N['BELOW']):
        b.pipe('pipe', (0, -W / 2, z), (0, W / 2, z), ra / 2)
    t = 0.03  # the sheet on its frame of flats
    b.box('board', (-t / 2, -W / 2, z0), (t / 2, W / 2, z0 + H))
    x = t / 2 + 0.001
    b.face(face, [(x, -W / 2, z0), (x, W / 2, z0), (x, W / 2, z0 + H), (x, -W / 2, z0 + H)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    b.face(face, [(-x, W / 2, z0), (-x, -W / 2, z0), (-x, -W / 2, z0 + H), (-x, W / 2, z0 + H)], [(0, 0), (1, 0), (1, 1), (0, 1)])

def name_board():
    """The newer principal board: the sheet in a frame of square posts and a
    beam, under a little pitched cap, faces at +x and -x."""
    N = L['NAME_BOARD']
    b = Build()
    W, H, z0, po, be = N['WIDTH'], N['HEIGHT'], N['BOTTOM'], N['POST'], N['BEAM']
    top = z0 + H + N['ABOVE']
    for y in (-W / 2 - po / 2, W / 2 + po / 2):
        b.box('board_post', (-po / 2, y - po / 2, 0), (po / 2, y + po / 2, top + be))
    b.box('board_post', (-po / 2, -W / 2 - po, top), (po / 2, W / 2 + po, top + be))
    # The cap: two slopes over the beam, overhanging it.
    cw, ch, ov = N['CAP_WIDTH'] / 2, N['CAP_RISE'], 0.08
    bm = b.get('board_post')
    z = top + be
    y0, y1 = -W / 2 - po - ov, W / 2 + po + ov
    e = [bm.verts.new(v) for v in ((-cw, y0, z), (cw, y0, z), (cw, y1, z), (-cw, y1, z), (0, y0, z + ch), (0, y1, z + ch))]
    for f in ((0, 4, 5, 3), (1, 2, 5, 4), (0, 1, 4), (3, 5, 2), (0, 3, 2, 1)):
        bm.faces.new([e[i] for i in f])
    t = 0.03
    b.box('board', (-t / 2, -W / 2, z0), (t / 2, W / 2, z0 + H))
    x = t / 2 + 0.001
    b.face('board_face', [(x, -W / 2, z0), (x, W / 2, z0), (x, W / 2, z0 + H), (x, -W / 2, z0 + H)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    b.face('board_face', [(-x, W / 2, z0), (-x, -W / 2, z0), (-x, -W / 2, z0 + H), (-x, W / 2, z0 + H)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    return b

def name_board_classic():
    b = Build()
    pipe_board(b, L['NAME_BOARD_CLASSIC'], 'classic_face')
    return b

def secondary_board():
    b = Build()
    pipe_board(b, L['SECONDARY_BOARD'], 'secondary_face')
    return b

def roundel():
    """The tertiary board, a square on its corner, one on each face of a column
    (x = +-column half-width), facing +x and -x."""
    R = L['ROUNDEL']
    b = Build()
    s, zc, d = R['SIZE'], R['CENTRE'], R['DEPTH']
    h = s / math.sqrt(2)  # half the diagonal
    y = C['BAY'] / 2
    for side in (-1, 1):
        x0 = side * COL['SIZE'] / 2
        x1 = x0 + side * d
        bm = b.get('board_frame')
        back = [bm.verts.new((x0, y + dy, zc + dz)) for dy, dz in ((0, -h), (h, 0), (0, h), (-h, 0))]
        front = [bm.verts.new((x1, y + dy, zc + dz)) for dy, dz in ((0, -h), (h, 0), (0, h), (-h, 0))]
        for i in range(4):
            k = (i + 1) % 4
            bm.faces.new((back[i], back[k], front[k], front[i]))
        bm.faces.new(back)
        # The face, its square's own UVs, seen from outside: the reader's right
        # is +y on the +x face, -y on the -x face.
        xf = x1 + side * 0.001
        r = side
        corners = [(xf, y - r * 0, zc - h), (xf, y + r * h, zc), (xf, y, zc + h), (xf, y - r * h, zc)]
        b.face('roundel_face', corners, [(0.5, 0), (1, 0.5), (0.5, 1), (0, 0.5)])
    return b

def number_sign():
    S = L['NUMBER_SIGN']
    b = Build()
    W, D, z0 = S['SIZE'], S['DEPTH'], S['BOTTOM']
    y = 0.0  # on the truss's line
    top = z0 + W
    for x in (-W / 2 + 0.1, W / 2 - 0.1):
        b.pipe('steel', (x, y, top), (x, y, chord_z(HANG_X + x)), 0.012)  # up to the truss's chord
    b.box('sign', (-W / 2, y - D / 2, z0), (W / 2, y + D / 2, top))
    m = 0.0
    yy = D / 2 + 0.002
    # Facing -y (seen from -y, the reader's right is +x) and +y (right is -x).
    b.face('sign_face', [(-W / 2 + m, y - yy, z0 + m), (W / 2 - m, y - yy, z0 + m), (W / 2 - m, y - yy, top - m), (-W / 2 + m, y - yy, top - m)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    b.face('sign_back', [(W / 2 - m, y + yy, z0 + m), (-W / 2 + m, y + yy, z0 + m), (-W / 2 + m, y + yy, top - m), (W / 2 - m, y + yy, top - m)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    return b

def indicator_height(rows):
    I = L['INDICATOR']
    return I['HEADER'] + rows * I['ROW'] + 2 * I['MARGIN'] + 2 * I['EDGE']

def indicator(rows):
    """The train indicator: a box whose front is the painted plate (headings,
    platform number, LED window), `rows` rows of LEDs, both sides, hung on a
    blue steel frame from the truss."""
    I = L['INDICATOR']
    b = Build()
    W, e, D, z0 = I['WIDTH'], I['EDGE'], I['DEPTH'], I['BOTTOM']
    H = indicator_height(rows)
    y = 0.0  # on the truss's line
    top = z0 + H
    # The frame: two uprights from the truss to a rail along the box's top.
    for x in (-W / 2 + 0.3, W / 2 - 0.3):
        b.box('indicator_hanger', (x - 0.03, y - 0.03, top), (x + 0.03, y + 0.03, chord_z(HANG_X + x)))  # up to the truss's chord
    b.box('indicator_hanger', (-W / 2 - 0.02, y - D / 2 - 0.02, top), (W / 2 + 0.02, y + D / 2 + 0.02, top + 0.06))
    b.box('indicator_frame', (-W / 2, y - D / 2, z0), (W / 2, y + D / 2, top))
    # The plates, a hair proud of the box: u to the reader's right, v up.
    yy = D / 2 + 0.002
    x0, x1, zb, zt = -W / 2 + e, W / 2 - e, z0 + e, top - e
    b.face(f'indicator{rows}_face', [(x0, y - yy, zb), (x1, y - yy, zb), (x1, y - yy, zt), (x0, y - yy, zt)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    b.face(f'indicator{rows}_back', [(x1, y + yy, zb), (x0, y + yy, zb), (x0, y + yy, zt), (x1, y + yy, zt)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    return b

def train_board():
    """The multiline display board: a wide box of ROWS LED panels between blue
    bands, its two faces painted by the sim, hung over one side of the platform
    like the indicators, from the truss."""
    T = L['TRAIN_BOARD']
    b = Build()
    W, D, z0 = T['WIDTH'], T['DEPTH'], T['BOTTOM']
    H = T['ROWS'] * T['ROW'] + (T['ROWS'] + 1) * T['BAND']
    assert z0 + H < chord_z(HANG_X - W / 2), 'the train board would rise through the truss'
    assert HANG_X + W / 2 <= C['WIDTH'] / 2 + 0.1, 'the train board would stick out past the eaves'
    y = 0.0  # on the truss's line
    top = z0 + H
    for x in (-W / 2 + 0.3, 0.0, W / 2 - 0.3):
        b.pipe('steel', (x, y, top), (x, y, chord_z(HANG_X + x)), 0.02)  # up to the truss's chord
    b.box('indicator_hanger', (-W / 2, y - D / 2, z0), (W / 2, y + D / 2, top))
    yy = D / 2 + 0.002
    b.face('train_board_face', [(-W / 2, y - yy, z0), (W / 2, y - yy, z0), (W / 2, y - yy, top), (-W / 2, y - yy, top)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    b.face('train_board_back', [(W / 2, y + yy, z0), (-W / 2, y + yy, z0), (-W / 2, y + yy, top), (W / 2, y + yy, top)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    return b

def clock():
    """The platform clock: a black box, its faces the sim's (red digits), hung
    over one side of the platform from the truss, like the indicators."""
    K = L['CLOCK']
    b = Build()
    W, H, D, z0 = K['WIDTH'], K['HEIGHT'], K['DEPTH'], K['BOTTOM']
    y = 0.0  # on the truss's line
    top = z0 + H
    assert top < chord_z(HANG_X - W / 2), 'the clock would rise through the truss'
    for x in (-W / 2 + 0.15, W / 2 - 0.15):
        b.pipe('steel', (x, y, top), (x, y, chord_z(HANG_X + x)), 0.012)
    b.box('clock_case', (-W / 2, y - D / 2, z0), (W / 2, y + D / 2, top))
    e, yy = 0.03, D / 2 + 0.002
    b.face('clock_face', [(-W / 2 + e, y - yy, z0 + e), (W / 2 - e, y - yy, z0 + e), (W / 2 - e, y - yy, top - e), (-W / 2 + e, y - yy, top - e)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    b.face('clock_back', [(W / 2 - e, y + yy, z0 + e), (-W / 2 + e, y + yy, z0 + e), (-W / 2 + e, y + yy, top - e), (W / 2 - e, y + yy, top - e)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    return b

SH = L['SHED']

def arc_geom():
    """The arch's circle: radius and centre height through the springings and the crown."""
    A = SH['ARCH']
    half = SH['SPAN'] / 2
    R = (half ** 2 + A['RISE'] ** 2) / (2 * A['RISE'])
    zc = A['SPRING'] + A['RISE'] - R
    return R, zc, math.asin(half / R)

def arc_pt(R, zc, t):
    return (R * math.sin(t), zc + R * math.cos(t))

def arch_rib(b, y, m='shed_iron'):
    """One lattice rib at y: two concentric arcs DEPTH apart, a zigzag between."""
    A = SH['ARCH']
    R, zc, t0 = arc_geom()
    n = A['PANELS']
    ts = [-t0 + 2 * t0 * i / n for i in range(n + 1)]
    for r, sz in ((R - 0.06, 0.12), (R - A['DEPTH'], 0.1)):
        for i in range(n):
            (x0, z0), (x1, z1) = arc_pt(r, zc, ts[i]), arc_pt(r, zc, ts[i + 1])
            b.beam(m, (x0, y, z0), (x1, y, z1), sz, sz)
    for i in range(n):
        top = arc_pt(R - 0.06, zc, ts[i + (i % 2)])
        bot = arc_pt(R - A['DEPTH'], zc, ts[i + 1 - (i % 2)])
        b.beam(m, (top[0], y, top[1]), (bot[0], y, bot[1]), 0.06, 0.06)
    return R, zc, ts

def arch_sheet(b, y0, y1):
    """The curved sheet from y0 to y1: red-brown over, galvanised under, purlins between."""
    R, zc, t0 = arc_geom()
    n = 24
    ts = [-t0 + 2 * t0 * i / n for i in range(n + 1)]
    ym, w = (y0 + y1) / 2, y1 - y0
    for i in range(n):
        for r, m in ((R + 0.03, 'shed_sheet'), (R + 0.005, 'roof_under')):
            (x0, z0), (x1, z1) = arc_pt(r, zc, ts[i]), arc_pt(r, zc, ts[i + 1])
            b.beam(m, (x0, ym, z0), (x1, ym, z1), w, 0.012)
        if i % 3 == 0:
            x, z = arc_pt(R - 0.04, zc, ts[i])
            b.box('shed_iron', (x - 0.04, y0, z - 0.06), (x + 0.04, y1, z + 0.02))

def shed_arch_bay():
    """One bay of Bandra's arched shed: the sheet over the bay, its rib at the middle."""
    b = Build()
    arch_sheet(b, 0.0, SH['BAY'])
    arch_rib(b, SH['BAY'] / 2)
    return b

def shed_arch_end():
    """A run's end: a rib with spokes fanning from the springing line's middle, and a hood out over the tracks (-y)."""
    b = Build()
    A = SH['ARCH']
    R, zc, ts = arch_rib(b, 0.0)
    for t in ts[1:-1:2]:
        x, z = arc_pt(R - A['DEPTH'], zc, t)
        b.beam('shed_iron', (0.0, 0.0, A['SPRING']), (x, 0.0, z), 0.05, 0.05)
    b.beam('shed_iron', (-SH['SPAN'] / 2, 0.0, A['SPRING']), (SH['SPAN'] / 2, 0.0, A['SPRING']), 0.1, 0.12)
    arch_sheet(b, -A['HOOD'], 0.0)
    return b

def shed_arch_column():
    """A round cast-iron column up to the springing, on a plinth, under a capital (at the bay's middle)."""
    b = Build()
    A = SH['ARCH']
    y = SH['BAY'] / 2
    pl = A['PLINTH']
    b.box('shed_iron', (-pl, y - pl, 0), (pl, y + pl, 0.45))
    b.pipe('shed_iron', (0, y, 0.45), (0, y, A['SPRING'] - 0.35), A['R'], 16)
    b.box('shed_iron', (-0.3, y - 0.3, A['SPRING'] - 0.35), (0.3, y + 0.3, A['SPRING']))
    return b

def ridge_z(x):
    G = SH['RIDGE']
    return G['RIDGE'] + (G['EAVES'] - G['RIDGE']) * min(1.0, abs(x) / (SH['SPAN'] / 2))

def shed_ridge_bay():
    """One bay of Churchgate's shed: two slopes of sheet with a skylight down each, the truss at the middle."""
    b = Build()
    G = SH['RIDGE']
    hw = SH['SPAN'] / 2
    ym, w = SH['BAY'] / 2, SH['BAY']
    k0, k1 = G['SKY']
    for side in (-1, 1):
        cuts = [0.0, k0, k1, 1.0]
        for j in range(3):
            # Left to right always: the sheets keep their winding (write() leaves their normals as built).
            xa, xb = sorted((side * cuts[j] * hw, side * cuts[j + 1] * hw))
            m = 'skylight' if j == 1 else 'roof'
            b.beam(m, (xa, ym, ridge_z(xa) + 0.03), (xb, ym, ridge_z(xb) + 0.03), w, 0.012)
            if j != 1:
                b.beam('roof_under', (xa, ym, ridge_z(xa) + 0.005), (xb, ym, ridge_z(xb) + 0.005), w, 0.012)
        for f in (0.25, 0.6, 0.85):
            x = side * f * hw
            b.box('shed_steel', (x - 0.05, 0.0, ridge_z(x) - 0.12), (x + 0.05, w, ridge_z(x) - 0.01))
    n = G['PANELS']
    xs = [-hw + SH['SPAN'] * i / n for i in range(n + 1)]
    for i in range(n):
        b.beam('shed_steel', (xs[i], ym, ridge_z(xs[i]) - 0.08), (xs[i + 1], ym, ridge_z(xs[i + 1]) - 0.08), 0.14, 0.16)
        b.beam('shed_steel', (xs[i], ym, G['TIE']), (xs[i + 1], ym, G['TIE']), 0.12, 0.12)
    for i, x in enumerate(xs):
        b.beam('shed_steel', (x, ym, G['TIE']), (x, ym, ridge_z(x) - 0.08), 0.07, 0.07)
        if i < n:
            # Diagonals falling toward the middle, as a Pratt truss's.
            inner, outer = (xs[i + 1], x) if x < 0 else (x, xs[i + 1])
            b.beam('shed_steel', (outer, ym, ridge_z(outer) - 0.08), (inner, ym, G['TIE']), 0.06, 0.06)
    # Tube lights in rows along the shed, hung from the tie (TUBES across each side, out from the column).
    tl = C['TUBE_LENGTH'] / 2
    for f in G['TUBES']:
        for side in (-1, 1):
            x = side * f * hw
            b.box('steel', (x - 0.01, ym - 0.01, G['TIE'] - 0.5), (x + 0.01, ym + 0.01, G['TIE']))
            b.box('tube', (x - 0.025, ym - tl, G['TIE'] - 0.54), (x + 0.025, ym + tl, G['TIE'] - 0.5))
    return b

def shed_ridge_hanger():
    """Under the shed, a hung board's own short rods reach a channel at the
    platform roof's chord height (where they would meet its truss), hung on two
    long rods from the shed's tie: 1 m wide (the sim stretches it to the board),
    on the truss's line (y = 0), centred where the board hangs."""
    b = Build()
    G = SH['RIDGE']
    z = chord_z(HANG_X)
    b.box('shed_steel', (-0.5, -0.04, z - 0.06), (0.5, 0.04, z + 0.12))
    for x in (-0.48, 0.48):
        b.box('shed_steel', (x - 0.012, -0.012, z + 0.12), (x + 0.012, 0.012, G['TIE']))
    return b

def shed_ridge_column():
    """A square column up to the tie, pale, its foot banded as WR paints them (at the bay's middle)."""
    b = Build()
    G = SH['RIDGE']
    y = SH['BAY'] / 2
    h = G['SIZE'] / 2
    b.box('steel', (-0.4, y - 0.4, 0), (0.4, y + 0.4, 0.03))
    b.box('column_red', (-h - 0.004, y - h - 0.004, 0.03), (h + 0.004, y + h + 0.004, 1.0))
    b.box('shed_column', (-h, y - h, 1.0), (h, y + h, G['TIE']))
    b.box('shed_steel', (-h - 0.08, y - h - 0.08, G['TIE'] - 0.05), (h + 0.08, y + h + 0.08, G['TIE'] + 0.1))
    return b

def lamp_post(arms=(1, -1)):
    """A lamp post on a platform's open stretch (layout.json LAMP_POST): its arms out
    along +x and/or -x (the sim turns a one-armed post's over the track)."""
    K = L['LAMP_POST']
    b = Build()
    H, A, R = K['H'], K['ARM'], K['RISE']
    b.box('steel', (-0.15, -0.15, 0), (0.15, 0.15, 0.02))
    b.pipe('lamp_pole', (0, 0, 0.02), (0, 0, H * 0.5), K['POLE_R'], 10)
    b.pipe('lamp_pole', (0, 0, H * 0.5), (0, 0, H), K['TOP_R'], 10)
    hl, hw, ht = K['HEAD_L'], K['HEAD_W'] / 2, K['HEAD_T']
    for a in arms:
        b.pipe('lamp_pole', (0, 0, H - 0.15), (a * A, 0, H + R), 0.025, 8)
        x0, x1 = sorted((a * (A - 0.05), a * (A - 0.05 + hl)))
        b.box('lamp_head', (x0, -hw, H + R - 0.02), (x1, hw, H + R - 0.02 + ht))
        # The lens under the housing: the kit's tube material, lit after dark.
        b.box('tube', (x0 + 0.03, -hw + 0.03, H + R - 0.035), (x1 - 0.03, hw - 0.03, H + R - 0.02))
    b.pipe('lamp_pole', (0, 0, H), (0, 0, H + 0.03), K['TOP_R'] + 0.01, 10)
    return b

PIECES = [
    ('lamp-post', lamp_post),
    ('lamp-post-single', lambda: lamp_post((1,))),
    ('canopy-bay', canopy_bay),
    ('canopy-bay-striped', lambda: canopy_bay(True)),
    ('canopy-bay-single', lambda: canopy_bay(single=True)),
    ('canopy-bay-valley', lambda: canopy_bay(valley=True)),
    ('canopy-bay-single-striped', lambda: canopy_bay(True, single=True)),
    ('canopy-board', canopy_board),
    ('canopy-column', canopy_column),
    ('canopy-fan', canopy_fan),
    ('bench-island', bench_island),
    ('bench-side', bench_side),
    ('bench-row', bench_row),
    ('name-board', name_board),
    ('name-board-classic', name_board_classic),
    ('secondary-board', secondary_board),
    ('roundel', roundel),
    ('number-sign', number_sign),
    ('indicator-1', lambda: indicator(1)),
    ('indicator-2', lambda: indicator(2)),
    ('train-board', train_board),
    ('clock', clock),
    ('shed-arch-bay', shed_arch_bay),
    ('shed-arch-end', shed_arch_end),
    ('shed-arch-column', shed_arch_column),
    ('shed-ridge-bay', shed_ridge_bay),
    ('shed-ridge-column', shed_ridge_column),
    ('shed-ridge-hanger', shed_ridge_hanger),
]

# ---------------------------------------------------------------- write

def export(name, build):
    for o in list(bpy.context.scene.collection.objects):
        bpy.data.objects.remove(o)
    objs = build.write(name)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    for path in (os.path.join(SIM, f'{name}.glb'),):
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                                  export_apply=True, export_yup=True, export_materials='EXPORT')
    preview(name, objs)

def preview(name, objs):
    lo = Vector([min(v[i] for o in objs for v in o.bound_box) for i in range(3)])
    hi = Vector([max(v[i] for o in objs for v in o.bound_box) for i in range(3)])
    mid = (lo + hi) / 2
    size = max(hi - lo)
    scene = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    cam.data.lens = 35
    cam.location = mid + Vector((size * 0.9, -size * 1.0, size * 0.45))
    cam.rotation_euler = (mid - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sun = bpy.data.objects.get('sun') or bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    if sun.name not in scene.collection.objects:
        scene.collection.objects.link(sun)
    sun.rotation_euler = (0.7, 0.2, 0.6)
    sun.data.energy = 3.5
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 1200, 800
    world = scene.world or bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.66, 0.7, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    ground = bpy.data.objects.get('platform')
    if not ground:
        me = bpy.data.meshes.new('platform')
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=1)
        bm.to_mesh(me)
        ground = bpy.data.objects.new('platform', me)
        me.materials.append(mat('platform', '8f8a84', 0.9))
    if ground.name not in scene.collection.objects:
        scene.collection.objects.link(ground)
    ground.location = (mid.x, mid.y, -0.001)
    ground.scale = (size, size, 1)
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85
    scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

only = argv[2:] if len(argv) > 2 else None
for name, make in PIECES:
    if only and name not in only:
        continue
    export(name, make())
    print('PIECE', name)

# Every piece side by side in one file, to open and look around; and a short
# run of canopy over a bench and a board, to see them together.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
x = 0.0
for name, make in PIECES:
    objs = make().write(name)
    lo = min(v[0] for o in objs for v in o.bound_box)
    w = max(v[0] for o in objs for v in o.bound_box) - lo
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    for o in objs:
        bpy.context.scene.collection.objects.unlink(o)
        col.objects.link(o)
        o.location.x = x - lo
    x += w + 3.0
# An assembled stretch beside them: five bays of canopy on their columns over
# a 9 m island platform, benches either side of the columns, the principal
# name board at the platform's end across it, a roundel either side of a
# column, a number board and a secondary board beyond the roof, placed as the
# sim places them; their faces painted with one Station's tiles (faces.ts).
FACES = json.load(open(os.path.join(SIM, 'faces.json'))) if os.path.exists(os.path.join(SIM, 'faces.json')) else None
SAMPLE = 'vasairoad'
PAINT = {  # face material: (atlas, tile)
    'board_face': ('board', lambda: FACES['stations'].index(SAMPLE)),
    'classic_face': ('classic', lambda: FACES['stations'].index(SAMPLE)),
    'canopy_face': ('canopy', lambda: FACES['stations'].index(SAMPLE)),
    'secondary_face': ('secondary', lambda: FACES['stations'].index(SAMPLE)),
    'roundel_face': ('roundel', lambda: FACES['stations'].index(SAMPLE)),
    'sign_face': ('numbers', lambda: FACES['labels'].index('4|5')),
    'sign_back': ('numbers', lambda: FACES['labels'].index('5|4')),
    'indicator1_face': ('indicator1', lambda: 0),
    'indicator1_back': ('indicator1', lambda: 1),
    'indicator2_face': ('indicator2', lambda: 0),
    'indicator2_back': ('indicator2', lambda: 1),
    'train_board_face': ('trainBoard', lambda: 0),
    'train_board_back': ('trainBoard', lambda: 1),
    'clock_face': ('clock', lambda: 0),
    'clock_back': ('clock', lambda: 0),
}
PAINTED = {}
def painted(m, over=None):
    """A copy of face material m showing a tile of its atlas (faces.ts): the
    sample's, or the one `over` names for this placing."""
    if not FACES or m not in PAINT:
        return None
    atlas, tile = PAINT[m]
    i = (over or {}).get(m, tile())
    key = (m, i)
    if key in PAINTED:
        return PAINTED[key]
    a = FACES[atlas]
    col, row = i % a['cols'], i // a['cols']
    mt = MATS[m].copy()
    mt.name = f'{m}:{i}'
    nt = mt.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(SIM, atlas + '.png'), check_existing=True)
    uv = nt.nodes.new('ShaderNodeUVMap')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (1 / a['cols'], 1 / a['rows'], 1)
    mp.inputs['Location'].default_value = (col / a['cols'], (a['rows'] - 1 - row) / a['rows'], 0)
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector'])
    nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
    nt.links.new(tex.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
    if atlas.startswith('indicator') or atlas in ('trainBoard', 'numbers', 'clock'):  # LEDs and a lit plate: they light themselves
        nt.links.new(tex.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Emission Color'])
        # The indicators' plates are lit from within; the train board's dim rows
        # and the number boards' blue only glow a little.
        nt.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 2.0 if atlas.startswith('indicator') or atlas == 'clock' else 0.6
    PAINTED[key] = mt
    return mt

def placed(name, make, at, rot=0.0, scale_x=1.0, col_name='assembled', paint=True, tiles=None):
    col = bpy.data.collections.get(col_name)
    if not col:
        col = bpy.data.collections.new(col_name)
        bpy.context.scene.collection.children.link(col)
    for o in make().write(name):
        bpy.context.scene.collection.objects.unlink(o)
        col.objects.link(o)
        o.location = at
        o.rotation_euler = (0, 0, rot)
        o.scale = (scale_x, 1, 1)
        m = o.data.materials[0].name
        if paint and painted(m, tiles):
            o.data.materials[0] = painted(m, tiles)
ax, ay = 0.0, -45.0
pw = 9.0
me = bpy.data.meshes.new('assembled:platform')
bm = bmesh.new()
bmesh.ops.create_cube(bm, size=1)
bm.to_mesh(me); bm.free()
slab = bpy.data.objects.new('assembled:platform', me)
me.materials.append(mat('platform_top', '8f8a84', 0.9))
slab.scale = (pw, 5 * C['BAY'] + 10, 0.9)
slab.location = (ax, ay + 2.5 * C['BAY'], -0.45)
bpy.context.scene.collection.objects.link(slab)
# The floor's edge bands along both long edges (floor-edge.png, FLOOR).
F = L['FLOOR']
if FACES and 'floorEdge' in FACES:
    fm = mat('floor_edge', '8e8c87', 0.85)
    nt = fm.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(SIM, 'floor-edge.png'), check_existing=True)
    nt.links.new(tex.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
    y0, y1 = ay - 5, ay + 5 * C['BAY'] + 5
    for side in (-1, 1):
        fb = Build()
        xe, xi = ax + side * pw / 2, ax + side * (pw / 2 - F['BAND'])
        reps = (y1 - y0) / F['REPEAT']
        # u from the edge inward, v along; wound to face up either side.
        quad = [(xe, y0, 0.002), (xi, y0, 0.002), (xi, y1, 0.002), (xe, y1, 0.002)]
        uvs = [(0, reps), (1, reps), (1, 0), (0, 0)]
        if side < 0:
            quad, uvs = quad[::-1], uvs[::-1]
        fb.face('floor_edge', quad, uvs)
        for o in fb.write(f'floor-edge-{side}'):
            bpy.context.scene.collection.objects.unlink(o)
            bpy.data.collections['assembled'].objects.link(o) if 'assembled' in bpy.data.collections else bpy.context.scene.collection.objects.link(o)
for i in range(5):
    y = ay + i * C['BAY']
    placed('canopy-bay-striped' if i >= 3 else 'canopy-bay', (lambda: canopy_bay(True)) if i >= 3 else canopy_bay, (ax, y, 0), scale_x=(pw - 1.2) / C['WIDTH'])
    for s in (-1, 1):
        placed('canopy-fan', canopy_fan, (ax + s * FAN_X * (pw - 1.2) / C['WIDTH'], y + C['BAY'] / 2, 0), rot=math.radians(25 * i + 40 * s))
    placed('canopy-column', canopy_column, (ax, y, 0))
    # Down the middle between the columns, back-to-back and backless in turn;
    # the two-seaters in from either edge, facing their tracks.
    if i:
        placed('bench-island' if i % 2 else 'bench-row', bench_island if i % 2 else bench_row, (ax, y, 0))
    for side in (-1, 1):
        placed('bench-side', bench_side, (ax + side * (pw / 2 - L['PLATFORM']['SIDE_BENCH_IN']), y + C['BAY'] * 0.3, 0), rot=0.0 if side > 0 else math.pi)
# At the platform's ends, boards turned to face along it, toward the arriving
# train: the newer kind at this end, the classic one at the far end.
placed('name-board', name_board, (ax, ay - 5 + L['PLATFORM']['END_BOARD_IN'], 0), rot=math.pi / 2)
placed('name-board-classic', name_board_classic, (ax, ay + 5 * C['BAY'] + 5 - L['PLATFORM']['END_BOARD_IN'], 0), rot=math.pi / 2)
# Over each side of the island, at the trusses: platform 4 on the -x side
# (the pieces turned round), 5 on the +x; the indicators and the train boards
# likewise.
k = (pw - 1.2) / C['WIDTH']
hx = HANG_X * k
num = lambda n: FACES['labels'].index(n) if FACES else 0
for side, n in ((-1, '4'), (1, '5')):
    turn = math.pi if side < 0 else 0.0
    at = lambda bay: (ax + side * hx, ay + (bay + 0.5) * C['BAY'], 0)
    placed('number-sign', number_sign, at(3), rot=turn, tiles={'sign_face': num(n), 'sign_back': num(n)})
    placed('indicator-2', lambda: indicator(2), at(2), rot=turn)
    placed('indicator-1', lambda: indicator(1), at(4), rot=turn)
    placed('train-board', train_board, at(1), rot=turn)
placed('clock', clock, (ax + hx, ay + 0.5 * C['BAY'], 0))
placed('roundel', roundel, (ax, ay + C['BAY'], 0))
placed('canopy-board', canopy_board, (ax, ay, 0), scale_x=(pw - 1.2) / C['WIDTH'])  # the roof's near end
placed('secondary-board', secondary_board, (ax + 3.0, ay + 5 * C['BAY'] + 3, 0))
# A side platform across a track from the island, on its -x side, the track
# along its +x edge: the single roof, its columns under the high back edge.
sw = 6.0
sx0 = ax - pw / 2 - 5.3 - sw / 2   # the island's edge, a track's 5.3 m, the side platform's middle
me = bpy.data.meshes.new('assembled:side-platform')
bm = bmesh.new()
bmesh.ops.create_cube(bm, size=1)
bm.to_mesh(me); bm.free()
side_slab = bpy.data.objects.new('assembled:side-platform', me)
me.materials.append(slab.data.materials[0])
side_slab.scale = (sw, 5 * C['BAY'] + 10, 0.9)
side_slab.location = (sx0, ay + 2.5 * C['BAY'], -0.45)
bpy.context.scene.collection.objects.link(side_slab)
span = sw - 1.2
for i in range(5):
    at = (sx0 - sw / 2 + 0.6, ay + i * C['BAY'], 0)
    placed('canopy-bay-single', lambda: canopy_bay(single=True), at, scale_x=span / (C['WIDTH'] / 2))
    placed('canopy-fan', canopy_fan, (at[0] + FAN_X * span / (C['WIDTH'] / 2), at[1] + C['BAY'] / 2, 0), rot=math.radians(30 * i))
    placed('canopy-column', canopy_column, at)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))

kit = {
    '_': 'Written by pnpm bake:platform from scripts/platform/layout.json: what the sim places the pieces by. Frame: x across, y along, z up from the platform top (glTF: x, y up, -z along).',
    'bay': C['BAY'],
    'width': C['WIDTH'],
    'widthMin': C['WIDTH_MIN'],
    'widthMax': C['WIDTH_MAX'],
    'eaves': C['EAVES'],
    'columnTop': COLUMN_TOP,
    'fan': {'x': FAN_X},
    'hangAt': L['PLATFORM']['HANG_AT'],
    'indicatorHeight': {1: indicator_height(1), 2: indicator_height(2)},
    'benches': {'island': L['BENCH_ISLAND']['LENGTH'], 'side': L['BENCH_SIDE']['LENGTH'], 'row': L['BENCH_ROW']['SEATS'] * L['BENCH_ROW']['SEAT_L']},
    'boardWidth': L['NAME_BOARD']['WIDTH'],
    'classicWidth': L['NAME_BOARD_CLASSIC']['WIDTH'],
    'secondaryWidth': L['SECONDARY_BOARD']['WIDTH'],
    'platform': {k: v for k, v in L['PLATFORM'].items() if not k.startswith('_')},
    'shed': {'bay': SH['BAY'], 'span': SH['SPAN'], 'gap': SH['GAP'], 'inset': SH['ARCH']['IN'], 'spring': SH['ARCH']['SPRING'], 'eaves': SH['RIDGE']['EAVES']},
    # How wide each board hung from the roof is: under a shed, its hanger is stretched to it.
    'hung': {'number-sign': L['NUMBER_SIGN']['SIZE'], 'indicator-1': L['INDICATOR']['WIDTH'], 'indicator-2': L['INDICATOR']['WIDTH'],
             'train-board': L['TRAIN_BOARD']['WIDTH'], 'clock': L['CLOCK']['WIDTH']},
}
json.dump(kit, open(os.path.join(SIM, 'kit.json'), 'w'), indent=1)
json.dump(kit, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
