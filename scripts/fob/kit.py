# Our own foot-over-bridge kit (#148), built in Blender from the measurements
# in layout.json: the steel bridges that cross a Western line Station's tracks,
# with stairs down to its platforms, read off reference footage. No drawing or
# model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Every piece is built in its own frame: Blender x along the bridge (across the
# tracks), y across its walkway, z up from the platform's top. glTF turns it
# Y-up: three.js (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material; kit.json gives the sim the
# measurements it places them by):
#   fob-span        one BAY of deck from x = 0 to BAY: plate girders, the walkway
#                   between railings, a pale blue gable roof on posts (the sim
#                   repeats it along the bridge and stretches it to fit)
#   fob-span-truss  the older kind: the walkway between two Warren trusses, a
#                   band of bright blue sheet along their foot, the roof on top
#   fob-pier        two round concrete columns and a crosshead under the deck, at x = 0
#   fob-stair       a staircase down from the deck's side: its top at y = 0 on
#                   the walk's level, running down along +y to the platform at
#                   y = run; x across it
#   fob-escalator   an escalator, in the stair's frame: its top at y = 0 on the
#                   walk's level, its foot on the platform at y = run
#   fob-lift        a lift shaft, its face against the deck's side at y = 0,
#                   running DEPTH along +y; x across it
import bpy, bmesh, json, math, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)

D, T, P, S, K = L['DECK'], L['TRUSS'], L['PIER'], L['STAIR'], L['COLOURS']
X = L['ESCALATOR']
LF = L['LIFT']
RP = L['RAMP']
BAY, W = D['BAY'], D['WIDTH']
# A tube light 1.2 m long, one to a bay of the deck and every few metres down a stair, under the roof.
TUBE_LEN, TUBE_EVERY = 1.2, 4.0
# The walk's level: the girders under the slab, the slab on them.
WALK = D['SOFFIT'] + D['GIRDER'] + D['SLAB']

# The staircase: risers no higher than RISER, half of them above the landing.
N = math.ceil(WALK / S['RISER'])
RISE = WALK / N
N1 = N // 2
LANDING_Y = S['TOP'] + (N1 - 1) * S['TREAD']
LOWER_Y = LANDING_Y + S['LANDING']
RUN = LOWER_Y + (N - N1 - 1) * S['TREAD']

# The escalator: flat at the deck, up the slope at ANGLE, flat on the platform.
X_SLOPE = WALK / math.tan(math.radians(X['ANGLE']))
X_RUN = X['FLAT_TOP'] + X_SLOPE + X['FLAT_FOOT']
# The ramp's line: (y, z) at each break, from the deck's side down to its foot.
def _ramp_breaks():
    pts = [(0.0, WALK), (RP['TOP'], WALK)]
    y, z = RP['TOP'], WALK
    while z > 1e-6:
        dz = min(RP['DROP'], z)
        y, z = y + dz * RP['SLOPE'], z - dz
        pts.append((y, z))
        if z > 1e-6:
            y += RP['LANDING']
            pts.append((y, z))
    pts.append((y + RP['FOOT'], 0.0))
    return pts
RAMP_BREAKS = _ramp_breaks()
RAMP_RUN = RAMP_BREAKS[-1][0]
def ramp_line(y):
    for (ya, za), (yb, zb) in zip(RAMP_BREAKS, RAMP_BREAKS[1:]):
        if y <= yb:
            return za + (zb - za) * (y - ya) / max(1e-6, yb - ya)
    return 0.0
def x_line(y):
    """The escalator's steps' line: their height at y along it."""
    if y <= X['FLAT_TOP']:
        return WALK
    if y >= X['FLAT_TOP'] + X_SLOPE:
        return 0.0
    return WALK * (1 - (y - X['FLAT_TOP']) / X_SLOPE)
X_PROFILE = [0.0, X['FLAT_TOP'], X['FLAT_TOP'] + X_SLOPE, X_RUN]

# ---------------------------------------------------------------- materials

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

MATS = {}
def mat(name, hex_, rough=0.7, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(hex_)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    MATS[name] = m
    return m

mat('fob_girder', K['GIRDER'], 0.6, 0.3)
mat('fob_rail', K['RAILING'], 0.5, 0.4)
mat('fob_roof', K['ROOF'], 0.5, 0.3)          # the sim paints some Stations' the bright blue
mat('fob_roof_under', 'aeb5ba', 0.7, 0.2)     # the sheet's galvanised underside
mat('fob_roof_bright', K['ROOF_BRIGHT'], 0.45, 0.3)
mat('fob_truss', K['TRUSS'], 0.55, 0.4)
mat('fob_concrete', K['CONCRETE'], 0.85)
mat('fob_tread', K['TREAD'], 0.9)
mat('fob_red', 'a8322b', 0.6)
mat('fob_white', 'ece9e2', 0.6)
mat('esc_clad', X['CLAD'], 0.25, 0.85)       # brushed stainless
mat('esc_step', X['STEP'], 0.6, 0.5)
mat('esc_edge', X['EDGE'], 0.5)
mat('esc_rail', X['HANDRAIL'], 0.4)
mat('lift_frame', LF['FRAME'], 0.5, 0.4)
mat('lift_glass', LF['GLASS'], 0.12, 0.3)
mat('lift_door', LF['DOOR_STEEL'], 0.25, 0.85)
mat('fob_tube', 'f4f6f8', 0.4)                  # the tube lights' diffusers, lit by the sim at night
# Thin sheets seen from both sides keep the winding they were built with.
SHEETS = ('fob_roof', 'fob_roof_under', 'fob_roof_bright')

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
        bm = self.get(m)
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        v = [bm.verts.new(p) for p in [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                                        (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]]
        for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
            bm.faces.new([v[i] for i in f])

    def beam(self, m, a, b, w, h=None):
        """A square-ish member from a to b, w by h."""
        h = h or w
        bm = self.get(m)
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
        u = d.cross(ref).normalized() * (w / 2)
        v = d.cross(u).normalized() * (h / 2)
        ring = lambda p: [bm.verts.new(p + s * u + t * v) for s, t in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
        r0, r1 = ring(a), ring(b)
        bm.faces.new(r0[::-1]); bm.faces.new(r1)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def cylinder(self, m, x, y, z0, z1, r, seg=16):
        bm = self.get(m)
        ring = lambda z: [bm.verts.new((x + r * math.cos(t), y + r * math.sin(t), z)) for t in (2 * math.pi * k / seg for k in range(seg))]
        r0, r1 = ring(z0), ring(z1)
        bm.faces.new(r0[::-1]); bm.faces.new(r1)
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def quad(self, m, corners):
        bm = self.get(m)
        bm.faces.new([bm.verts.new(c) for c in corners])

    def write(self, name):
        objs = []
        for m, bm in self.bm.items():
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            if m not in SHEETS:
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            me = bpy.data.meshes.new(f'{name}:{m}')
            bm.to_mesh(me)
            bm.free()
            me.materials.append(MATS[m])
            o = bpy.data.objects.new(f'{name}:{m}', me)
            bpy.context.scene.collection.objects.link(o)
            objs.append(o)
        return objs

# ---------------------------------------------------------------- pieces

def rib(t):
    """The corrugation's height at t along the sheet's width: a trapezoid wave."""
    p = D['RIB_PITCH']
    f = (t % p) / p
    if f < 0.2:
        return D['RIB_HEIGHT'] * f / 0.2
    if f < 0.5:
        return D['RIB_HEIGHT']
    if f < 0.7:
        return D['RIB_HEIGHT'] * (1 - (f - 0.5) / 0.2)
    return 0.0

def rib_stops(length):
    p = D['RIB_PITCH']
    ts = sorted({round(k * p + f * p, 5) for k in range(int(length / p) + 1) for f in (0, 0.2, 0.5, 0.7)} | {0.0, length})
    return [t for t in ts if 0 <= t <= length]

def gable(b, x0, x1, eaves, half, rise, top='fob_roof'):
    """A shallow gable of corrugated sheet from x0 to x1, its ribs running down
    the slopes: eaves at y = +-half and height eaves, the ridge rise higher at y = 0."""
    xs = [x0 + t for t in rib_stops(x1 - x0)]
    for s in (-1, 1):
        for layer, m, dz in (('top', top, 0.0), ('under', 'fob_roof_under', -0.004)):
            for i in range(len(xs) - 1):
                xa, xb = xs[i], xs[i + 1]
                ra, rb = rib(xa - x0) + dz, rib(xb - x0) + dz
                q = [(xa, 0.0, eaves + rise + ra), (xb, 0.0, eaves + rise + rb), (xb, s * half, eaves + rb), (xa, s * half, eaves + ra)]
                up = (s < 0) == (layer == 'top')
                b.quad(m, q if up else q[::-1])
    b.box(top, (x0, -0.15, eaves + rise + D['RIB_HEIGHT']), (x1, 0.15, eaves + rise + D['RIB_HEIGHT'] + 0.03))

def railing(b, x0, x1, y, z, bars=True):
    """A railing along x at y, standing on z: posts at its ends, three rails, bars between."""
    h = D['RAIL']
    for x in (x0, x1):
        b.box('fob_rail', (x - 0.04, y - 0.04, z), (x + 0.04, y + 0.04, z + h))
    for zz in (z + 0.1, z + h / 2, z + h - 0.03):
        b.box('fob_rail', (x0, y - 0.025, zz - 0.025), (x1, y + 0.025, zz + 0.025))
    if bars:
        n = max(1, int((x1 - x0) / 0.15))
        for k in range(1, n):
            x = x0 + (x1 - x0) * k / n
            b.box('fob_rail', (x - 0.008, y - 0.008, z + 0.1), (x + 0.008, y + 0.008, z + h - 0.03))

def tube(b, x, y, z, along_x=True):
    """A tube light's batten hung under the roof at (x, y), its underside at z, along the walk."""
    h, w = TUBE_LEN / 2, 0.05
    if along_x:
        b.box('fob_tube', (x - h, y - w, z), (x + h, y + w, z + 0.06))
    else:
        b.box('fob_tube', (x - w, y - h, z), (x + w, y + h, z + 0.06))

def tubes_along(b, run, z_at):
    """Tubes across a stair, escalator or ramp running along y, every TUBE_EVERY, under its ridge
    (across, so a sloping roof never drops through one)."""
    y = TUBE_EVERY / 2
    while y < run - 0.5:
        tube(b, 0.0, y, z_at(y) - 0.35)
        y += TUBE_EVERY

def roof_over(b, top='fob_roof'):
    """Posts at the bay's start on both sides, eaves beams, a rafter, and the gable."""
    E = WALK + D['EAVES']
    for s in (-1, 1):
        y = s * (W / 2 + 0.06)
        b.box('fob_rail', (-0.05, y - 0.05, WALK), (0.05, y + 0.05, E))
        b.box('fob_rail', (0, y - 0.05, E - 0.12), (BAY, y + 0.05, E))
        b.beam('fob_rail', (0, y, E), (0, 0, E + D['RISE']), 0.08, 0.12)
    gable(b, 0.0, BAY, E - D['OVER'] * D['RISE'] / (W / 2), W / 2 + 0.06 + D['OVER'], D['RISE'] * (1 + D['OVER'] / (W / 2)), top)

def deck(b):
    """The slab the walkway is, wider than the walk by the fascia."""
    b.box('fob_concrete', (0, -W / 2 - 0.1, WALK - D['SLAB']), (BAY, W / 2 + 0.1, WALK))

def fob_span():
    b = Build()
    Z0, G = D['SOFFIT'], D['GIRDER']
    for s in (-1, 1):
        yc = s * (W / 2 - 0.35)
        # A plate girder: flanges and web.
        b.box('fob_girder', (0, yc - 0.15, Z0), (BAY, yc + 0.15, Z0 + 0.03))
        b.box('fob_girder', (0, yc - 0.01, Z0 + 0.03), (BAY, yc + 0.01, Z0 + G - 0.03))
        b.box('fob_girder', (0, yc - 0.15, Z0 + G - 0.03), (BAY, yc + 0.15, Z0 + G))
        # The fascia plate along the side, over the slab's edge.
        y = s * (W / 2 + 0.12)
        b.box('fob_girder', (0, y - 0.01, Z0 + 0.35), (BAY, y + 0.01, WALK + 0.12))
        railing(b, 0.0, BAY, s * (W / 2 + 0.02), WALK)
    # A cross beam between the girders at mid-bay.
    b.box('fob_girder', (BAY / 2 - 0.1, -W / 2 + 0.35, Z0 + G - 0.3), (BAY / 2 + 0.1, W / 2 - 0.35, Z0 + G))
    deck(b)
    roof_over(b)
    tube(b, BAY / 2, 0.0, WALK + D['EAVES'] - 0.1)
    return b

def fob_span_truss():
    b = Build()
    Z0, E, ch, wb = D['SOFFIT'], WALK + D['EAVES'], T['CHORD'], T['WEB']
    for s in (-1, 1):
        y = s * (W / 2 + 0.12)
        # The truss: chords along the bay, a vertical at its start, diagonals to mid-bay's top.
        b.box('fob_truss', (0, y - ch / 2, Z0), (BAY, y + ch / 2, Z0 + ch))
        b.box('fob_truss', (0, y - ch / 2, E - ch), (BAY, y + ch / 2, E))
        b.box('fob_truss', (-wb / 2, y - wb / 2, Z0 + ch), (wb / 2, y + wb / 2, E - ch))
        b.beam('fob_truss', (0, y, Z0 + ch), (BAY / 2, y, E - ch), wb)
        b.beam('fob_truss', (BAY / 2, y, E - ch), (BAY, y, Z0 + ch), wb)
        # The band of bright sheet along its foot, outside; a rail inside above it.
        yo = s * (W / 2 + 0.12 + ch / 2 + 0.01)
        b.box('fob_roof_bright', (0, yo - 0.006, WALK - 0.25), (BAY, yo + 0.006, WALK + T['CLAD']))
        railing(b, 0.0, BAY, s * (W / 2 + 0.02), WALK, bars=False)
    # Cross girders under the slab, from chord to chord, at the bay's start and middle.
    for x in (0.0, BAY / 2):
        b.box('fob_truss', (x - 0.1, -W / 2 - 0.12, Z0), (x + 0.1, W / 2 + 0.12, WALK - D['SLAB']))
    deck(b)
    # The roof on the top chords.
    gable(b, 0.0, BAY, E - D['OVER'] * D['RISE'] / (W / 2), W / 2 + 0.12 + D['OVER'], D['RISE'] * (1 + D['OVER'] / (W / 2)))
    for s in (-1, 1):
        b.beam('fob_truss', (0, s * (W / 2 + 0.12), E), (0, 0, E + D['RISE']), 0.08, 0.12)
    tube(b, BAY / 2, 0.0, E - 0.1)
    return b

def fob_pier():
    b = Build()
    r, top = P['D'] / 2, D['SOFFIT'] - P['CAP']
    e = 0.006
    for s in (-1, 1):
        y = s * (W / 2 - 0.35)
        b.cylinder('fob_red', 0, y, -P['BURY'], P['RED'], r + e)
        b.cylinder('fob_white', 0, y, P['RED'], P['RED'] + P['WHITE'], r + e)
        b.cylinder('fob_concrete', 0, y, P['RED'] + P['WHITE'], top + 0.05, r)
    b.box('fob_concrete', (-0.35, -W / 2 - 0.1, top), (0.35, W / 2 + 0.1, D['SOFFIT']))
    return b

def fob_stair():
    b = Build()
    hw = S['WIDTH'] / 2
    th = 0.08
    # The landing at the top, the treads, the landing halfway, the treads below.
    b.box('fob_concrete', (-hw, 0, WALK - 0.25), (hw, S['TOP'], WALK))
    pitch = []   # (y, z) along the steps' nosings, for the stringers, rails and roof
    for k in range(1, N1):
        y0 = S['TOP'] + (k - 1) * S['TREAD']
        z = WALK - k * RISE
        b.box('fob_tread', (-hw, y0, z - th), (hw, y0 + S['TREAD'], z))
    zl = WALK - N1 * RISE
    b.box('fob_concrete', (-hw, LANDING_Y, zl - 0.25), (hw, LOWER_Y, zl))
    for k in range(N1 + 1, N):
        y0 = LOWER_Y + (k - N1 - 1) * S['TREAD']
        z = WALK - k * RISE
        b.box('fob_tread', (-hw, y0, z - th), (hw, y0 + S['TREAD'], z))
    flights = [((S['TOP'], WALK), (LANDING_Y, zl)), ((LOWER_Y, zl), (RUN, 0.0))]
    for s in (-1, 1):
        x = s * (hw + 0.08)
        for (ya, za), (yb, zb) in flights:
            # A stringer under the treads' ends.
            b.beam('fob_girder', (x, ya, za - 0.2), (x, yb, zb - 0.2), 0.1, 0.35)
            # The railing along it: posts every metre and a half, rails following the slope.
            n = max(1, round(math.hypot(yb - ya, zb - za) / 1.5))
            for k in range(n + 1):
                f = k / n
                y, z = ya + (yb - ya) * f, za + (zb - za) * f
                b.box('fob_rail', (x - 0.035, y - 0.035, z), (x + 0.035, y + 0.035, z + D['RAIL']))
            for dz in (0.4, D['RAIL'] - 0.03):
                b.beam('fob_rail', (x, ya, za + dz), (x, yb, zb + dz), 0.05)
        # Along the landings.
        for (ya, yb, z) in ((0.0, S['TOP'], WALK), (LANDING_Y, LOWER_Y, zl)):
            b.box('fob_girder', (x - 0.05, ya, z - 0.4), (x + 0.05, yb, z - 0.05))
            for dz in (0.4, D['RAIL'] - 0.03):
                b.box('fob_rail', (x - 0.025, ya, z + dz - 0.025), (x + 0.025, yb, z + dz + 0.025))
        # Posts under the landing and under each flight's middle, down below the platform.
        for y, z in ((LANDING_Y + S['LANDING'] / 2, zl - 0.25), ((S['TOP'] + LANDING_Y) / 2, (WALK + zl) / 2 - 0.4), ((LOWER_Y + RUN) / 2, zl / 2 - 0.4)):
            b.box('fob_girder', (x - 0.1, y - 0.1, -S['BURY']), (x + 0.1, y + 0.1, z))
    # The foot: a concrete plinth under the last treads, down below the platform.
    b.box('fob_concrete', (-hw - 0.15, RUN - 0.9, -S['BURY']), (hw + 0.15, RUN + 0.3, 0.02))
    # The roof over it, EAVES above the steps' line from the deck's to the foot, a
    # shallow gable across; its posts on the stringers every few metres.
    E0, E1 = WALK + D['EAVES'], S['EAVES']
    roof_z = lambda y: E0 + (E1 - E0) * min(1.0, max(0.0, (y - S['TOP'] * 0.5) / (RUN - S['TOP'] * 0.5)))
    def nosing(y):
        if y <= S['TOP']:
            return WALK
        if y <= LANDING_Y:
            return WALK + (zl - WALK) * (y - S['TOP']) / (LANDING_Y - S['TOP'])
        if y <= LOWER_Y:
            return zl
        return zl * (1 - (y - LOWER_Y) / max(1e-6, RUN - LOWER_Y))
    half, rise = hw + 0.4, 0.25
    # The roof's line is straight but for its knee over the top landing.
    ys = [0.0, S['TOP'] * 0.5, RUN]
    xs = sorted(set(rib_stops(2 * half)) | {round(half, 5)})
    for s in (-1, 1):
        for layer, m, dz in (('top', 'fob_roof', 0.0), ('under', 'fob_roof_under', -0.004)):
            for i in range(len(ys) - 1):
                ya, yb = ys[i], ys[i + 1]
                # Ribs run down the stair, across x: sample the wave across each slope.
                for j in range(len(xs) - 1):
                    ta, tb = xs[j], xs[j + 1]
                    if (s < 0 and tb > half + 1e-6) or (s > 0 and ta < half - 1e-6):
                        continue
                    fa, fb = abs(ta - half) / half, abs(tb - half) / half
                    xa, xb = ta - half, tb - half
                    za = lambda y, f: roof_z(y) + rise * (1 - f) + dz
                    q = [(xa, ya, za(ya, fa) + rib(ta)), (xb, ya, za(ya, fb) + rib(tb)), (xb, yb, za(yb, fb) + rib(tb)), (xa, yb, za(yb, fa) + rib(ta))]
                    b.quad(m, q if layer == 'top' else q[::-1])
        x = s * (hw + 0.08)
        for y in [0.15] + [k * 3.0 for k in range(1, int(RUN / 3.0) + 1)] + [RUN - 0.1]:
            b.box('fob_rail', (x - 0.04, y - 0.04, nosing(y)), (x + 0.04, y + 0.04, roof_z(y)))
        b.beam('fob_rail', (x, 0.0, roof_z(0.0) - 0.06), (x, RUN, roof_z(RUN) - 0.06), 0.08, 0.12)
    tubes_along(b, RUN, lambda y: roof_z(y) + rise)
    return b

def along_profile(b, m, x0, x1, dz0, dz1, ys=None):
    """A solid between x0 and x1 following the escalator's line from dz0 to dz1 above it, all its length."""
    ys = ys or X_PROFILE
    bm = b.get(m)
    rows = [[bm.verts.new(v) for v in ((x0, y, x_line(y) + dz0), (x1, y, x_line(y) + dz0), (x1, y, x_line(y) + dz1), (x0, y, x_line(y) + dz1))] for y in ys]
    bm.faces.new(rows[0][::-1]); bm.faces.new(rows[-1])
    for r0, r1 in zip(rows, rows[1:]):
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

def fob_escalator():
    b = Build()
    hw, sw = X['WIDTH'] / 2, X['STEP_W'] / 2
    # The truss under the steps, clad in steel: its outer sides, its underside, the deck between balustrade and edge.
    along_profile(b, 'esc_clad', -hw, -sw - 0.06, -X['DEPTH'], 0.06)
    along_profile(b, 'esc_clad', sw + 0.06, hw, -X['DEPTH'], 0.06)
    along_profile(b, 'esc_clad', -sw - 0.06, sw + 0.06, -X['DEPTH'], -X['DEPTH'] + 0.05)
    # The steps: plates on the flats, a tread and riser each up the slope, their front edges yellow.
    tread = X['RISER'] / math.tan(math.radians(X['ANGLE']))
    b.box('esc_step', (-sw, 0.0, WALK - 0.05), (sw, X['FLAT_TOP'], WALK))
    b.box('esc_step', (-sw, X['FLAT_TOP'] + X_SLOPE, -0.05), (sw, X_RUN, 0.0))
    n = int(X_SLOPE / tread)
    for k in range(n):
        y0 = X['FLAT_TOP'] + k * tread
        z = WALK - (k + 1) * X['RISER'] * (X_SLOPE / (n * tread))
        b.box('esc_step', (-sw, y0, z - 0.04), (sw, y0 + tread, z))
        b.box('esc_step', (-sw, y0 + tread - 0.01, z - 0.04), (sw, y0 + tread, z + X['RISER'] - 0.04))
        b.box('esc_edge', (-sw, y0, z), (sw, y0 + 0.04, z + 0.004))
    # The yellow lines down both sides of the steps, the comb plates at each end.
    for x in (-sw, sw - 0.04):
        along_profile(b, 'esc_edge', x, x + 0.04, 0.005, 0.012)
    for y0, y1, z in ((0.0, 0.35, WALK), (X_RUN - 0.35, X_RUN, 0.0)):
        b.box('esc_clad', (-sw, y0, z), (sw, y1, z + 0.01))
    # The balustrades: steel panels on the skirts, a black handrail on each, turned down past the ends.
    for x in (-sw - 0.06, sw + 0.03):
        along_profile(b, 'esc_clad', x, x + 0.03, 0.0, X['BALUSTRADE'], [0.4] + X_PROFILE[1:3] + [X_RUN - 0.4])
    for x in (-sw - 0.045, sw + 0.045):
        hz = X['BALUSTRADE'] + 0.04
        pts = [(x, -0.1, WALK + hz - 0.5), (x, 0.15, WALK + hz), (x, X['FLAT_TOP'], WALK + hz),
               (x, X['FLAT_TOP'] + X_SLOPE, hz), (x, X_RUN - 0.15, hz), (x, X_RUN + 0.1, hz - 0.5)]
        for a, c in zip(pts, pts[1:]):
            b.beam('esc_rail', a, c, 0.08, 0.07)
    # A roof of the bridge's sheet over it, a shallow gable across, on posts each side.
    half, rise, e = hw + 0.3, 0.2, X['EAVES']
    ys = [0.0, X['FLAT_TOP'], X['FLAT_TOP'] + X_SLOPE, X_RUN]
    for sgn in (-1, 1):
        for ya, yb in zip(ys, ys[1:]):
            q = [(0, ya, x_line(ya) + e + rise), (sgn * half, ya, x_line(ya) + e), (sgn * half, yb, x_line(yb) + e), (0, yb, x_line(yb) + e + rise)]
            b.quad('fob_roof', q if sgn > 0 else q[::-1])
            b.quad('fob_roof_under', [(px, py, pz - 0.004) for px, py, pz in (q[::-1] if sgn > 0 else q)])
        x = sgn * (hw + 0.05)
        for y in [0.3] + [k * 3.0 for k in range(1, int(X_RUN / 3.0) + 1)] + [X_RUN - 0.2]:
            b.box('fob_rail', (x - 0.04, y - 0.04, x_line(y)), (x + 0.04, y + 0.04, x_line(y) + e))
        along_profile(b, 'fob_rail', x - 0.04, x + 0.04, e - 0.12, e)
    tubes_along(b, X_RUN, lambda y: x_line(y) + e + rise)
    # The pit's edge round its foot, in the platform.
    b.box('fob_concrete', (-hw - 0.1, X_RUN - 2.4, -0.6), (hw + 0.1, X_RUN + 0.15, 0.0))
    return b

def profile_solid(b, m, x0, x1, dz0, dz1, line, ys):
    """A solid between x0 and x1 from dz0 to dz1 above a line, sampled at ys."""
    bm = b.get(m)
    rows = [[bm.verts.new(v) for v in ((x0, y, line(y) + dz0), (x1, y, line(y) + dz0), (x1, y, line(y) + dz1), (x0, y, line(y) + dz1))] for y in ys]
    bm.faces.new(rows[0][::-1]); bm.faces.new(rows[-1])
    for r0, r1 in zip(rows, rows[1:]):
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

def fob_ramp():
    b = Build()
    hw = RP['WIDTH'] / 2
    ys = [y for y, _ in RAMP_BREAKS]
    # The deck: a concrete slab following the ramp's line, its foot sunk into the platform.
    profile_solid(b, 'fob_concrete', -hw - 0.15, hw + 0.15, -RP['DEPTH'], 0.0, ramp_line, ys)
    # A kerb along each edge, then the railing on it: posts every metre and a half, two rails and a middle one.
    for s in (-1, 1):
        x0, x1 = (-hw - 0.15, -hw) if s < 0 else (hw, hw + 0.15)
        profile_solid(b, 'fob_concrete', x0, x1, 0.0, RP['KERB'], ramp_line, ys)
        x = s * (hw + 0.075)
        n = max(1, round(RAMP_RUN / 1.5))
        for k in range(n + 1):
            y = RAMP_RUN * k / n
            z = ramp_line(y) + RP['KERB']
            b.box('fob_rail', (x - 0.03, y - 0.03, z), (x + 0.03, y + 0.03, z + D['RAIL']))
        for dz in (0.1, 0.55, D['RAIL'] - 0.03):
            profile_solid(b, 'fob_rail', x - 0.025, x + 0.025, RP['KERB'] + dz, RP['KERB'] + dz + 0.05, ramp_line, ys)
    # Pairs of steel columns under it and a cross beam on each, down below the platform, where it stands high enough.
    y = RP['COLUMN_EVERY'] / 2
    while y < RAMP_RUN:
        z = ramp_line(y) - RP['DEPTH']
        if z > 0.6:
            for s in (-1, 1):
                x = s * (hw - 0.2)
                b.box('fob_girder', (x - 0.12, y - 0.12, -S['BURY']), (x + 0.12, y + 0.12, z - 0.3))
            b.box('fob_girder', (-hw - 0.1, y - 0.15, z - 0.3), (hw + 0.1, y + 0.15, z))
        y += RP['COLUMN_EVERY']
    # The roof over it, the bridge's gable EAVES above the walk, on posts each side.
    half, rise, e = hw + 0.45, 0.25, RP['EAVES']
    for sgn in (-1, 1):
        for ya, yb in zip(ys, ys[1:]):
            q = [(0, ya, ramp_line(ya) + e + rise), (sgn * half, ya, ramp_line(ya) + e), (sgn * half, yb, ramp_line(yb) + e), (0, yb, ramp_line(yb) + e + rise)]
            b.quad('fob_roof', q if sgn > 0 else q[::-1])
            b.quad('fob_roof_under', [(px, py, pz - 0.004) for px, py, pz in (q[::-1] if sgn > 0 else q)])
        x = sgn * (hw + 0.075)
        for y in [0.2] + [k * 3.0 for k in range(1, int(RAMP_RUN / 3.0) + 1)] + [RAMP_RUN - 0.2]:
            b.box('fob_rail', (x - 0.04, y - 0.04, ramp_line(y) + RP['KERB']), (x + 0.04, y + 0.04, ramp_line(y) + e))
        profile_solid(b, 'fob_rail', x - 0.04, x + 0.04, e - 0.12, e, ramp_line, ys)
    tubes_along(b, RAMP_RUN, lambda y: ramp_line(y) + e + rise)
    return b

def fob_lift():
    b = Build()
    hw, d, p = LF['WIDTH'] / 2, LF['DEPTH'], LF['POST']
    top = WALK + LF['HEAD']
    # The shaft's floor slab and its pit edge in the platform, the roof slab.
    b.box('fob_concrete', (-hw - 0.1, -0.1, -S['BURY']), (hw + 0.1, d + 0.1, 0.05))
    b.box('lift_frame', (-hw - 0.15, -0.15, top), (hw + 0.15, d + 0.15, top + 0.25))
    # Corner posts, and bands round it at the platform's door head, the walk and below the roof.
    for x in (-hw, hw - p):
        for y in (0.0, d - p):
            b.box('lift_frame', (x, y, 0.0), (x + p, y + p, top))
    for z in (LF['DOOR_H'], WALK - 0.3, WALK + LF['DOOR_H'], top - 0.25):
        b.box('lift_frame', (-hw, -0.02, z), (hw, p, z + 0.18))
        b.box('lift_frame', (-hw, d - p, z), (hw, d + 0.02, z + 0.18))
        b.box('lift_frame', (-hw - 0.02, 0, z), (-hw + p, d, z + 0.18))
        b.box('lift_frame', (hw - p, 0, z), (hw + 0.02, d, z + 0.18))
    # Glazing between the posts on all four faces, the doorways left out.
    t = 0.03
    def glaze(face, z0, z1, gap=None):
        """Glass on one face from z0 to z1, around a doorway (centred, gap wide) if any."""
        spans = [(-hw + p, hw - p)] if gap is None else [(-hw + p, -gap / 2 - 0.08), (gap / 2 + 0.08, hw - p)]
        for a, c in spans:
            if face in ('front', 'back'):
                y = 0.06 if face == 'front' else d - 0.06 - t
                b.box('lift_glass', (a, y, z0), (c, y + t, z1))
            else:
                x = -hw + 0.06 if face == 'left' else hw - 0.06 - t
                b.box('lift_glass', (x, a + hw, z0), (x + t, c + hw, z1))
    glaze('left', 0.0, top - 0.25); glaze('right', 0.0, top - 0.25)
    glaze('back', 0.0, LF['DOOR_H'], LF['DOOR']); glaze('back', LF['DOOR_H'] + 0.18, top - 0.25)
    glaze('front', 0.0, WALK - 0.3); glaze('front', WALK - 0.12, WALK, None)
    glaze('front', WALK, WALK + LF['DOOR_H'], LF['DOOR']); glaze('front', WALK + LF['DOOR_H'] + 0.18, top - 0.25)
    # The doors: two steel leaves in a frame, onto the platform at the back and onto the walk at the front.
    for y0, z0 in ((d - 0.02, 0.0), (-0.06, WALK)):
        g = LF['DOOR'] / 2
        b.box('lift_frame', (-g - 0.08, y0, z0), (-g, y0 + 0.08, z0 + LF['DOOR_H'] + 0.08))
        b.box('lift_frame', (g, y0, z0), (g + 0.08, y0 + 0.08, z0 + LF['DOOR_H'] + 0.08))
        b.box('lift_frame', (-g, y0, z0 + LF['DOOR_H']), (g, y0 + 0.08, z0 + LF['DOOR_H'] + 0.08))
        for a, c in ((-g, -0.01), (0.01, g)):
            b.box('lift_door', (a, y0 + 0.02, z0), (c, y0 + 0.05, z0 + LF['DOOR_H']))
    # A link across to the deck's walk and its railings either side.
    b.box('fob_concrete', (-g - 0.3, -0.16, WALK - 0.25), (g + 0.3, 0.0, WALK))
    return b

PIECES = [
    ('fob-span', fob_span),
    ('fob-span-truss', fob_span_truss),
    ('fob-pier', fob_pier),
    ('fob-stair', fob_stair),
    ('fob-escalator', fob_escalator),
    ('fob-lift', fob_lift),
    ('fob-ramp', fob_ramp),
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
    tris = sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)
    print('PIECE', name, 'TRIS', tris)
    render(name, objs)

def camera_on(lo, hi, view=(0.9, -1.0, 0.45)):
    mid = (lo + hi) / 2
    size = max(hi - lo)
    scene = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    cam.data.lens = 35
    cam.location = mid + Vector(view) * size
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
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85

def render(name, objs, view=(0.9, -1.0, 0.45)):
    lo = Vector([min((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    hi = Vector([max((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    camera_on(lo, hi, view)
    ground = bpy.data.objects.get('ground')
    if not ground:
        me = bpy.data.meshes.new('ground')
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=1)
        bm.to_mesh(me)
        ground = bpy.data.objects.new('ground', me)
        me.materials.append(mat('ground', '8f8a84', 0.9))
    if ground.name not in bpy.context.scene.collection.objects:
        bpy.context.scene.collection.objects.link(ground)
    size = max(hi - lo)
    ground.location = ((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, -0.001)
    ground.scale = (size * 2, size * 2, 1)
    bpy.context.scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

only = argv[2:] if len(argv) > 2 else None
for name, make in PIECES:
    if only and name not in only:
        continue
    export(name, make())

# Put together, as the sim puts them: a side platform, two tracks, an island,
# two tracks; a bridge across them all, a pier and a stair on each platform,
# the deck running on over the outer tracks.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
col = bpy.data.collections.new('assembled')
bpy.context.scene.collection.children.link(col)
def placed(name, make, at, rot=0.0, sx=1.0):
    objs = make().write(name)
    for o in objs:
        bpy.context.scene.collection.objects.unlink(o)
        col.objects.link(o)
        o.location = at
        o.rotation_euler = (0, 0, rot)
        o.scale = (sx, 1, 1)
    return objs
def slab(name, x, w, length=80.0):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me)
    me.materials.append(MATS.get('ground') or mat('ground', '8f8a84', 0.9))
    o.scale = (w, length, 0.9)
    o.location = (x, 0, -0.45)
    col.objects.link(o)
side_x, side_w = -14.0, 6.0
isl_x, isl_w = 0.0, 9.0
slab('side', side_x, side_w)
slab('island', isl_x, isl_w)
x0, x1 = side_x - side_w / 2 + 0.5, isl_x + isl_w / 2 + 10.6 + L['PLACE']['END']
n = max(1, round((x1 - x0) / BAY))
sx = (x1 - x0) / n / BAY
objs = []
for k in range(n):
    objs += placed('fob-span', fob_span, (x0 + k * BAY * sx, 0, 0), sx=sx)
for x in (side_x - 0.5, isl_x + 2.6, x1 - 0.4):
    objs += placed('fob-pier', fob_pier, (x, 0, 0))
# Stairs along each platform from the deck's side: the side platform's at its back, the island's in its middle.
yd = W / 2 + 0.14
objs += placed('fob-stair', fob_stair, (side_x - side_w / 2 + S['WIDTH'] / 2 + 0.4, yd, 0))
objs += placed('fob-stair', fob_stair, (isl_x - 1.0, -yd, 0), rot=math.pi)
# And an escalator down the island the other way from its stair.
objs += placed('fob-escalator', fob_escalator, (isl_x - 1.0, yd, 0))
# And a lift on the side platform the other way from its stair.
objs += placed('fob-lift', fob_lift, (side_x - side_w / 2 + S['WIDTH'] / 2 + 0.4, -yd, 0), rot=math.pi)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
render('assembled', objs, (0.55, -0.9, 0.35))

kit = {
    '_': 'Written by pnpm bake:fob from scripts/fob/layout.json: what the sim places the pieces by. Frame: x along the bridge, y across its walkway, z up from the platform top (glTF: x, y up, -z across).',
    'bay': BAY,
    'width': W,
    'soffit': D['SOFFIT'],
    'walk': WALK,
    'pierHalf': W / 2 + 0.1,
    'stair': {'width': S['WIDTH'], 'run': RUN, 'risers': N},
    'escalator': {'width': X['WIDTH'] + 0.7, 'run': X_RUN},
    'lift': {'width': LF['WIDTH'] + 0.3, 'depth': LF['DEPTH'] + 0.15},
    'ramp': {'width': RP['WIDTH'] + 1.2, 'run': RAMP_RUN},
    'place': {k: v for k, v in L['PLACE'].items() if not k.startswith('_')},
}
json.dump(kit, open(os.path.join(SIM, 'kit.json'), 'w'), indent=1)
json.dump(kit, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
print('WALK', WALK, 'RUN', RUN, 'RISERS', N)
