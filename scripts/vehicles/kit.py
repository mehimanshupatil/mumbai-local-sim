# Our own city traffic (#118), built in Blender: a low-floor city bus in the red of Mumbai's buses
# (no operator's name, logo or emblem), a small tall hatchback and a black-and-yellow taxi on its
# body, an auto rickshaw, a scooter and a motorbike with their riders; shapes and sizes from
# layout.json, read off reference photos of Mumbai's streets, nothing copied from a model or photo.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [vehicle ...]
#
# Each is one mesh coloured by vertex (`Col`; Blender's glTF exporter writes it as COLOR_1, after
# a white COLOR_0 of its own). Its UV's u says what a face is: 0 paint, 1 paint the sim tints per
# instance (a car's body, a two-wheeler's), 5 a rider's shirt (tinted by a second colour), 2 glass
# (lit at night), 3 a headlamp, 4 a tail lamp, 10–11 the front route board and 20–21 the rear one
# (the fraction and v are where on the board, which the sim draws). Facing +x, up +z, the kerb side
# +y, its wheels on the ground at z 0, its middle at the origin.
#
# Writes <out>/<vehicle>.glb, vehicles.jpg and kit.blend, and the GLBs and kit.json in <sim>.
import bpy, bmesh, json, math, os, shutil, sys

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
ONLY = argv[2:]
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
C = L['COLOURS']
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)
scene = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

CHAMFER = 0.13
PAINT, TINT, GLASS, HEAD, TAIL, SHIRT = 0.0, 1.0, 2.0, 3.0, 4.0, 5.0

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

def material():
    m = bpy.data.materials.get('bus')
    if m:
        return m
    m = bpy.data.materials.new('bus')
    m.use_nodes = True
    t = m.node_tree
    bsdf = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    attr = t.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Col'
    t.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.5
    return m

class Mesh:
    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')
        self.col = self.bm.loops.layers.color.new('Col')

    def face(self, pts, colour, uv, normal=None):
        vs = [self.bm.verts.new(p) for p in pts]
        if normal is not None:
            a, b, c = pts[0], pts[1], pts[2]
            e1 = [b[i] - a[i] for i in range(3)]
            e2 = [c[i] - a[i] for i in range(3)]
            n = (e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0])
            if sum(n[i] * normal[i] for i in range(3)) < 0:
                vs.reverse()
        f = self.bm.faces.new(vs)
        for loop in f.loops:
            loop[self.uv].uv = uv(loop.vert.co) if callable(uv) else (uv, 0.0)
            loop[self.col] = srgb(colour)
        return f

    def box(self, x0, x1, y0, y1, z0, z1, colour, uv=PAINT, skip=()):
        cx, cy, cz = (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2
        sides = {
            '+x': ([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], (1, 0, 0)),
            '-x': ([(x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1)], (-1, 0, 0)),
            '+y': ([(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)], (0, 1, 0)),
            '-y': ([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], (0, -1, 0)),
            '+z': ([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], (0, 0, 1)),
            '-z': ([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)], (0, 0, -1)),
        }
        for k, (pts, n) in sides.items():
            if k not in skip:
                self.face(pts, colour, uv, n)

    def panel(self, a_cuts, b_cuts, at, normal, paint):
        """A flat panel cut into cells by a_cuts × b_cuts; paint(a, b) gives a cell's (colour, uv) or None for
        a hole; neighbouring cells along a with the same paint are one quad."""
        a_cuts, b_cuts = sorted(set(a_cuts)), sorted(set(b_cuts))
        for j in range(len(b_cuts) - 1):
            b0, b1 = b_cuts[j], b_cuts[j + 1]
            if b1 - b0 < 1e-4:
                continue
            run = None
            for i in range(len(a_cuts)):
                cell = None
                if i < len(a_cuts) - 1 and a_cuts[i + 1] - a_cuts[i] > 1e-4:
                    cell = paint((a_cuts[i] + a_cuts[i + 1]) / 2, (b0 + b1) / 2)
                key = None if cell is None else (cell[0], cell[1] if not callable(cell[1]) else id(cell[2]))
                if run and (key != run[1] or i == len(a_cuts) - 1 or cell is None):
                    a0, a1 = run[0], a_cuts[i]
                    self.face([at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)], run[2][0], run[2][1], normal)
                    run = None
                if cell is not None and run is None and i < len(a_cuts) - 1:
                    run = (a_cuts[i], key, cell)

    def obj(self, name):
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        o = bpy.data.objects.new(name, me)
        o.data.materials.append(material())
        scene.collection.objects.link(o)
        return o

def windows(x0, x1, w, pillar):
    """Windows of about w between x0 and x1, pillar apart: their [from, to]."""
    n = max(1, round((x1 - x0 + pillar) / (w + pillar)))
    ww = (x1 - x0 - (n - 1) * pillar) / n
    return [(x0 + i * (ww + pillar), x0 + i * (ww + pillar) + ww) for i in range(n)]

class Board:
    """A route board's cells: uv u = base + across, v = up, across read left to right as seen."""
    def __init__(self, base, a0, a1, b0, b1, flip):
        self.base, self.a0, self.a1, self.b0, self.b1, self.flip = base, a0, a1, b0, b1, flip

    def uv(self, axis):
        def f(co):
            a = co[axis]
            t = (a - self.a0) / (self.a1 - self.a0)
            return (self.base + min(0.999, max(0.0, 1 - t if self.flip else t)), (co.z - self.b0) / (self.b1 - self.b0))
        return f

def tyre(m, ax, y0, y1, r, side, seg=12, hub=True):
    """A wheel along y from y0 to y1 (y1 the outer face), centred at x ax, on the ground."""
    p = lambda t, yy: (ax + math.cos(t) * r, yy, r + math.sin(t) * r)
    for i in range(seg):
        t0, t1 = 2 * math.pi * i / seg, 2 * math.pi * (i + 1) / seg
        m.face([p(t0, y0), p(t1, y0), p(t1, y1), p(t0, y1)], C['tyre'], PAINT, (math.cos((t0 + t1) / 2), 0, math.sin((t0 + t1) / 2)))
        m.face([(ax, y1, r), p(t0, y1), p(t1, y1)], C['hub'] if hub and i % 2 == 0 else C['tyre'], PAINT, (0, side, 0))

def wheel_well(m, a0, a1, side, hw, fl, top, r, depth, width):
    """A dark wheel well cut into a side, and its wheel."""
    y = hw * side
    yi = (hw - depth) * side
    m.face([(a0, yi, fl), (a1, yi, fl), (a1, yi, top), (a0, yi, top)], C['skirt'], PAINT, (0, side, 0))
    m.face([(a0, yi, top), (a1, yi, top), (a1, y, top), (a0, y, top)], C['skirt'], PAINT, (0, 0, -1))
    for a, n in ((a0, 1), (a1, -1)):
        m.face([(a, yi, fl), (a, y, fl), (a, y, top), (a, yi, top)], C['skirt'], PAINT, (n, 0, 0))
    tyre(m, (a0 + a1) / 2, (hw - width) * side, (hw - 0.04) * side, r, side)

def build_bus(name, b):
    m = Mesh()
    Lb, W, H = b['length'], b['width'], b['height']
    hx, hw = Lb / 2, W / 2
    fl, top = b['floor'], H - CHAMFER
    wheel = b['wheel']
    arch_top = wheel * 2 + 0.05
    arch = [(a - wheel - 0.14, a + wheel + 0.14) for a in b['axles']]
    decks = b['decks']
    wins = [windows(-hx + 0.35, hx - 0.45, b['window'], b['pillar']) for _ in decks]

    # The sides: skirt, red, the cream stripe, the windows between pillars; on the kerb side the doors.
    for side in (1, -1):
        y = hw * side
        doors = b['doors'] if side > 0 else []
        doors = [(min(d), max(d)) for d in doors]

        def paint(x, z, side=side, doors=doors):
            if any(a0 < x < a1 for a0, a1 in arch) and z < arch_top:
                return None
            if any(d0 < x < d1 for d0, d1 in doors) and z < decks[0][1]:
                return (C['glass'], GLASS) if z > fl + 0.05 else (C['skirt'], PAINT)
            if z < b['skirt']:
                return (C['skirt'], PAINT)
            if b['stripe'][0] < z < b['stripe'][1]:
                return (C['stripe'], PAINT)
            for (z0, z1), ws in zip(decks, wins):
                if z0 < z < z1 and any(w0 < x < w1 for w0, w1 in ws):
                    return (C['glass'], GLASS)
            return (C['red'], PAINT)

        xs = [-hx, hx] + [a for r in arch for a in r] + [a for d in doors for a in d] + [a for ws in wins for w in ws for a in w]
        zs = [fl, top, arch_top, fl + 0.05, b['skirt'], *b['stripe'], *[z for d in decks for z in d]]
        m.panel(xs, zs, lambda a, bb, y=y: (a, y, bb), (0, side, 0), paint)
        for a0, a1 in arch:
            wheel_well(m, a0, a1, side, hw, fl, arch_top, wheel, 0.42, 0.36)
    # The front: bumper, headlamps, the windscreen, the route board, (upstairs) the front windows.
    fb = Board(10.0, -hw + 0.25, hw - 0.25, b['board'][0], b['board'][1], False)
    def front(y, z):
        if z < b['skirt']:
            return (C['bumper'], PAINT)
        if 0.62 < z < 0.84 and hw - 0.5 < abs(y) < hw - 0.12:
            return (C['head'], HEAD)
        if b['windscreen'][0] < z < b['windscreen'][1] and abs(y) < hw - 0.09:
            return (C['glass'], GLASS)
        if b['board'][0] < z < b['board'][1] and abs(y) < hw - 0.25:
            return (C['board'], fb.uv(1), fb)
        if b['stripe'][0] < z < b['stripe'][1]:
            return (C['stripe'], PAINT)
        return (C['red'], PAINT)
    ys = [-hw, hw, -hw + 0.09, hw - 0.09, -hw + 0.25, hw - 0.25, -hw + 0.5, hw - 0.5, -hw + 0.12, hw - 0.12]
    zs = [fl, top, b['skirt'], 0.62, 0.84, *b['windscreen'], *b['board'], *b['stripe']]
    m.panel(ys, zs, lambda a, z: (hx, a, z), (1, 0, 0), front)

    # The back: bumper, tail lamps, the rear window, the route number board.
    rb0, rb1 = top - 0.5, top - 0.24
    rb = Board(20.0, -hw + 0.6, hw - 0.6, rb0, rb1, True)
    rear_glass = (decks[-1][0] + 0.3, decks[-1][1] - 0.2)
    def back(y, z):
        if z < b['skirt']:
            return (C['bumper'], PAINT)
        if 0.7 < z < 1.02 and abs(y) > hw - 0.36:
            return (C['tail'], TAIL)
        if rb0 < z < rb1 and abs(y) < hw - 0.6:
            return (C['board'], rb.uv(1), rb)
        if rear_glass[0] < z < min(rear_glass[1], rb0 - 0.06) and abs(y) < hw - 0.3:
            return (C['glass'], GLASS)
        if b['stripe'][0] < z < b['stripe'][1]:
            return (C['stripe'], PAINT)
        return (C['red'], PAINT)
    ys = [-hw, hw, -hw + 0.36, hw - 0.36, -hw + 0.6, hw - 0.6, -hw + 0.3, hw - 0.3]
    zs = [fl, top, b['skirt'], 0.7, 1.02, rb0, rb1, rear_glass[0], min(rear_glass[1], rb0 - 0.06), *b['stripe']]
    m.panel(ys, zs, lambda a, z: (-hx, a, z), (-1, 0, 0), back)

    # The roof: chamfered all round, and a light grey pod for the battery or air conditioning.
    i = CHAMFER
    m.face([(-hx + i, -hw + i, H), (hx - i, -hw + i, H), (hx - i, hw - i, H), (-hx + i, hw - i, H)], C['roof'], PAINT, (0, 0, 1))
    for s in (1, -1):
        m.face([(-hx, hw * s, top), (hx, hw * s, top), (hx - i, (hw - i) * s, H), (-hx + i, (hw - i) * s, H)], C['red'], PAINT, (0, s, 1))
        m.face([(hx * s, -hw, top), (hx * s, hw, top), ((hx - i) * s, hw - i, H), ((hx - i) * s, -hw + i, H)], C['red'], PAINT, (s, 0, 1))
    m.face([(-hx, -hw, fl), (hx, -hw, fl), (hx, hw, fl), (-hx, hw, fl)], C['skirt'], PAINT, (0, 0, -1))
    if b.get('pod'):
        p0, p1, ph = b['pod']
        m.box(p0, p1, -hw + 0.35, hw - 0.35, H, H + ph, C['roof'], skip=('-z',))
    # Bumpers standing proud, front and back.
    m.box(hx, hx + 0.06, -hw + 0.05, hw - 0.05, fl, b['skirt'] - 0.06, C['bumper'], skip=('-x',))
    m.box(-hx - 0.06, -hx, -hw + 0.05, hw - 0.05, fl, b['skirt'] - 0.06, C['bumper'], skip=('+x',))
    o = m.obj(name)
    return o

def build_car(name, b, taxi=False):
    """A small tall hatchback; a taxi is black with a yellow roof and pillars, a car tinted all over."""
    m = Mesh()
    Lc, W, H = b['length'], b['width'], b['height']
    xf, xr, hw = Lc / 2, -Lc / 2, W / 2
    fl, belt, hood, r = b['floor'], b['belt'], b['hood'], b['wheel']
    body = (C['black'], PAINT) if taxi else (C['white'], TINT)
    upper = (C['yellow'], PAINT) if taxi else body
    sill = 0.32
    arch_top = 2 * r + 0.06
    arch = [(a - r - 0.08, a + r + 0.08) for a in b['axles']]
    xh = xf - 0.75
    for side in (1, -1):
        y = hw * side
        def paint(x, z):
            if any(a0 < x < a1 for a0, a1 in arch) and z < arch_top:
                return None
            if z < sill:
                return (C['skirt'], PAINT)
            return body
        m.panel([xr, xf] + [a for r_ in arch for a in r_], [fl, sill, arch_top, hood], lambda a, z, y=y: (a, y, z), (0, side, 0), paint)
        m.panel([xr, xh], [hood, belt], lambda a, z, y=y: (a, y, z), (0, side, 0), lambda a, z: body)
        m.face([(xh, y, hood), (xf, y, hood), (xh, y, belt)], body[0], body[1], (0, side, 0))
        for a0, a1 in arch:
            wheel_well(m, a0, a1, side, hw, fl, arch_top, r, 0.3, 0.22)
    # The greenhouse: windows between pillars, raked at the front, nearly upright behind.
    gb0, gb1 = xr + 0.05, xh
    gt0, gt1 = xr + 0.18, xh - b['windscreen']
    ti = b['taper']
    for side in (1, -1):
        def at(a, z, side=side):
            t = (z - belt) / (H - belt)
            x0 = gb0 + (gt0 - gb0) * t
            x1 = gb1 + (gt1 - gb1) * t
            return (x0 + (x1 - x0) * a, (hw - ti * t) * side, z)
        def paint(a, z):
            if z < belt + 0.05 or z > H - 0.07:
                return upper
            if a < 0.1 or 0.5 < a < 0.56 or a > 0.94:
                return upper
            return (C['glass'], GLASS)
        m.panel([0, 0.1, 0.5, 0.56, 0.94, 1], [belt, belt + 0.05, H - 0.07, H], at, (0, side, 0.2), paint)
    m.face([(gb1, -hw, belt), (gb1, hw, belt), (gt1, hw - ti, H - 0.07), (gt1, -hw + ti, H - 0.07)], C['glass'], GLASS, (1, 0, 0.6))
    m.face([(gt1, -hw + ti, H - 0.07), (gt1, hw - ti, H - 0.07), (gt1, hw - ti, H), (gt1, -hw + ti, H)], upper[0], upper[1], (1, 0, 0))
    m.face([(gb0, -hw, belt), (gb0, hw, belt), (gt0, hw - ti, H - 0.1), (gt0, -hw + ti, H - 0.1)], C['glass'], GLASS, (-1, 0, 0.1))
    m.face([(gt0, -hw + ti, H - 0.1), (gt0, hw - ti, H - 0.1), (gt0, hw - ti, H), (gt0, -hw + ti, H)], upper[0], upper[1], (-1, 0, 0))
    m.face([(gt0, -hw + ti, H), (gt1, -hw + ti, H), (gt1, hw - ti, H), (gt0, hw - ti, H)], upper[0], upper[1], (0, 0, 1))
    if taxi:
        # The taxi's yellow runs down the pillars; a small roof sign.
        m.box(-0.18, 0.18, -0.2, 0.2, H, H + 0.12, C['yellow'], skip=('-z',))
    # The hood, the shelf behind the rear glass, the front and the back.
    m.face([(xh, -hw, belt), (xh, hw, belt), (xf, hw, hood), (xf, -hw, hood)], body[0], body[1], (0.3, 0, 1))
    m.face([(xr, -hw, belt), (gb0, -hw, belt), (gb0, hw, belt), (xr, hw, belt)], body[0], body[1], (0, 0, 1))
    def front(yy, z):
        if z < 0.42:
            return (C['bumper'], PAINT)
        if 0.52 < z < 0.66 and hw - 0.42 < abs(yy) < hw - 0.08:
            return (C['head'], HEAD)
        if 0.44 < z < 0.6 and abs(yy) < 0.36:
            return (C['skirt'], PAINT)
        return body
    m.panel([-hw, hw, -hw + 0.08, hw - 0.08, -hw + 0.42, hw - 0.42, -0.36, 0.36], [fl, 0.42, 0.44, 0.52, 0.6, 0.66, hood], lambda a, z: (xf, a, z), (1, 0, 0), front)
    def back(yy, z):
        if z < 0.4:
            return (C['bumper'], PAINT)
        if 0.6 < z < 0.84 and abs(yy) > hw - 0.26:
            return (C['tail'], TAIL)
        return body
    m.panel([-hw, hw, -hw + 0.26, hw - 0.26], [fl, 0.4, 0.6, 0.84, belt], lambda a, z: (xr, a, z), (-1, 0, 0), back)
    m.face([(xr, -hw, fl), (xf, -hw, fl), (xf, hw, fl), (xr, hw, fl)], C['skirt'], PAINT, (0, 0, -1))
    return m.obj(name)

def build_auto(name, b):
    """An auto rickshaw: a black tub and cowl, the yellow band and windscreen frame, a black soft top on pillars."""
    m = Mesh()
    hw = b['width'] / 2
    c0, c1 = b['cowl']
    ch = b['cowlHalf']
    t0, t1 = b['tub']
    tf, belt = b['tubFloor'], b['belt']
    bz0, bz1 = b['band']
    sz0, sz1 = b['screen']
    k0, k1 = b['canopy']
    r = b['wheel']
    # The tub: open above its sides' top, the seat inside.
    m.box(t0, t1, -hw, hw, tf, belt, C['black'], skip=('+z', '+x'))
    m.box(t0, t0 + 0.08, -hw, hw, belt, k0, C['black'], skip=('-z',))
    m.box(t0 + 0.1, t0 + 0.6, -hw + 0.05, hw - 0.05, tf, 0.78, C['seat'], skip=('-z',))
    m.box(t0 + 0.08, t0 + 0.22, -hw + 0.05, hw - 0.05, 0.78, 1.25, C['seat'], skip=('-z',))
    m.face([(t0 - 0.001, -hw + 0.08, 0.62), (t0 - 0.001, -hw + 0.3, 0.62), (t0 - 0.001, -hw + 0.3, 0.78), (t0 - 0.001, -hw + 0.08, 0.78)], C['tail'], TAIL, (-1, 0, 0))
    m.face([(t0 - 0.001, hw - 0.3, 0.62), (t0 - 0.001, hw - 0.08, 0.62), (t0 - 0.001, hw - 0.08, 0.78), (t0 - 0.001, hw - 0.3, 0.78)], C['tail'], TAIL, (-1, 0, 0))
    # The cowl: black below the belt, the yellow band, the windscreen in a yellow frame; narrow at the nose.
    def section(x):
        u = (x - t1) / (c1 - t1)
        return hw + (ch - hw) * u
    xs = [t1, (t1 + c1) / 2, c1]
    for i in range(len(xs) - 1):
        xa, xb = xs[i], xs[i + 1]
        ya, yb = section(xa), section(xb)
        for side in (1, -1):
            for z0, z1, col in ((tf, bz0, C['black']), (bz0, bz1, C['yellow'])):
                m.face([(xa, ya * side, z0), (xb, yb * side, z0), (xb, yb * side, z1), (xa, ya * side, z1)], col, PAINT, (0.3, side, 0))
    yn = section(c1)
    def nose(yy, z):
        if 0.62 < z < 0.74 and abs(yy) > yn - 0.14:
            return (C['head'], HEAD)
        return (C['black'], PAINT) if z < bz0 else (C['yellow'], PAINT)
    m.panel([-yn, yn, -yn + 0.14, yn - 0.14], [tf, 0.62, 0.74, bz0, bz1], lambda a, z: (c1, a, z), (1, 0, 0), nose)
    m.face([(t1, -hw, bz1), (c1, -yn, bz1), (c1, yn, bz1), (t1, hw, bz1)], C['yellow'], PAINT, (0, 0, 1))
    m.face([(t1, -hw, tf), (c1, -yn, tf), (c1, yn, tf), (t1, hw, tf)], C['black'], PAINT, (0, 0, -1))
    # The windscreen, leaning back a little, in its yellow frame; pillars up to the top.
    xs0, xs1 = c1 - 0.12, c1 - 0.22
    f = 0.05
    m.face([(xs0, -yn, sz0), (xs0, yn, sz0), (xs1, yn, sz1), (xs1, -yn, sz1)], C['glass'], GLASS, (1, 0, 0.2))
    for side in (1, -1):
        m.box(xs1 - 0.03, xs0, (yn - f) * side if side > 0 else -yn, yn if side > 0 else (-yn + f), sz0, k0, C['yellow'])
    m.box(xs1 - 0.03, xs0, -yn, yn, bz1, sz0, C['yellow'], skip=('-z',))
    m.box(t0, t0 + 0.06, -hw, -hw + 0.05, belt, k0, C['black'])
    m.box(t0, t0 + 0.06, hw - 0.05, hw, belt, k0, C['black'])
    # The soft top, overhanging a little at the front.
    m.box(t0 - 0.04, c1 - 0.12, -hw - 0.02, hw + 0.02, k0, k1, C['black'])
    # The wheels: one in front under a mudguard with its lamp, two behind under the tub.
    tyre(m, c1 - 0.3, -0.06, 0.06, r, 1, hub=False)
    m.box(c1 - 0.5, c1 - 0.08, -0.1, 0.1, 2 * r + 0.02, 2 * r + 0.08, C['black'])
    for side in (1, -1):
        tyre(m, t0 + 0.45, (hw - 0.2) * side, (hw - 0.06) * side, r, side, hub=False)
    return m.obj(name)

def rider(m, x_seat, z_seat, x_bar, z_bar):
    """A helmeted rider sitting at x_seat, hands on the bar at x_bar."""
    m.box(x_seat - 0.16, x_seat + 0.12, -0.18, 0.18, z_seat + 0.05, z_seat + 0.62, C['white'], SHIRT)
    m.box(x_seat - 0.12, x_seat + 0.1, -0.11, 0.11, z_seat + 0.62, z_seat + 0.7, C['skin'])
    m.box(x_seat - 0.14, x_seat + 0.12, -0.13, 0.13, z_seat + 0.7, z_seat + 0.96, C['helmet'])
    m.box(x_seat + 0.12, x_seat + 0.125, -0.08, 0.08, z_seat + 0.76, z_seat + 0.86, C['glass'], GLASS)
    for side in (1, -1):
        # Arm from the shoulder to the bar, thigh forward, shin down to the footrest.
        m.box(x_seat, x_bar, 0.17 * side if side > 0 else -0.24, 0.24 if side > 0 else -0.17, z_bar - 0.03, z_bar + 0.05, C['white'], SHIRT)
        m.box(x_seat - 0.1, x_seat + 0.32, 0.06 * side if side > 0 else -0.2, 0.2 if side > 0 else -0.06, z_seat - 0.02, z_seat + 0.12, C['trouser'])
        m.box(x_seat + 0.22, x_seat + 0.34, 0.08 * side if side > 0 else -0.2, 0.2 if side > 0 else -0.08, 0.32, z_seat, C['trouser'])

def build_two(name, b, scooter):
    """A scooter (step-through, its body tinted) or a motorbike (tank tinted), with its rider."""
    m = Mesh()
    r = b['wheel']
    a = b['scooterAxles'] if scooter else b['bikeAxles']
    for ax in a:
        tyre(m, ax, -0.05, 0.05, r, 1, seg=10, hub=False)
    fx, rx = a
    if scooter:
        m.box(rx - 0.15, -0.05, -0.17, 0.17, 0.32, 0.72, C['white'], TINT)
        m.box(-0.05, fx - 0.2, -0.16, 0.16, 0.28, 0.36, C['skirt'])
        m.box(fx - 0.22, fx - 0.08, -0.2, 0.2, 0.32, 1.0, C['white'], TINT)
        m.box(rx - 0.05, -0.08, -0.15, 0.15, 0.72, 0.8, C['black'])
        m.box(fx - 0.18, fx - 0.06, -0.32, 0.32, 1.0, 1.06, C['skirt'])
        m.face([(fx - 0.079, -0.07, 0.82), (fx - 0.079, 0.07, 0.82), (fx - 0.079, 0.07, 0.94), (fx - 0.079, -0.07, 0.94)], C['head'], HEAD, (1, 0, 0))
        m.face([(rx - 0.151, -0.06, 0.6), (rx - 0.151, 0.06, 0.6), (rx - 0.151, 0.06, 0.68), (rx - 0.151, -0.06, 0.68)], C['tail'], TAIL, (-1, 0, 0))
        rider(m, -0.38, 0.8, fx - 0.12, 1.03)
    else:
        m.box(-0.25, 0.3, -0.12, 0.12, 0.3, 0.6, C['skirt'])
        m.box(0.0, 0.42, -0.15, 0.15, 0.68, 0.9, C['white'], TINT)
        m.box(rx, 0.05, -0.12, 0.12, 0.72, 0.82, C['black'])
        m.box(rx - 0.05, rx + 0.35, -0.1, 0.1, 0.55, 0.72, C['white'], TINT)
        m.box(0.42, fx - 0.06, -0.05, 0.05, r, 0.95, C['chrome'])
        m.box(fx - 0.2, fx - 0.08, -0.36, 0.36, 1.0, 1.05, C['skirt'])
        m.box(fx - 0.1, fx, -0.09, 0.09, 0.82, 0.98, C['skirt'])
        m.face([(fx + 0.001, -0.06, 0.85), (fx + 0.001, 0.06, 0.85), (fx + 0.001, 0.06, 0.95), (fx + 0.001, -0.06, 0.95)], C['head'], HEAD, (1, 0, 0))
        m.face([(rx - 0.051, -0.05, 0.6), (rx - 0.051, 0.05, 0.6), (rx - 0.051, 0.05, 0.68), (rx - 0.051, -0.05, 0.68)], C['tail'], TAIL, (-1, 0, 0))
        rider(m, -0.3, 0.82, fx - 0.14, 1.02)
    return m.obj(name)

def export(o, path):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_normals=True,
                              export_image_format='NONE', export_vertex_color='MATERIAL', export_apply=True)

info = {}
BUILDS = {
    'bus': lambda: build_bus('bus', L['BUS']),
    'car': lambda: build_car('car', L['CAR']),
    'taxi': lambda: build_car('taxi', L['CAR'], taxi=True),
    'auto': lambda: build_auto('auto', L['AUTO']),
    'scooter': lambda: build_two('scooter', L['TWO'], True),
    'motorbike': lambda: build_two('motorbike', L['TWO'], False),
}
SIZE = {'bus': L['BUS'], 'car': L['CAR'], 'taxi': L['CAR'], 'auto': L['AUTO']}
row = 0.0
for name, make in BUILDS.items():
    o = make()
    if not ONLY or name in ONLY:
        export(o, os.path.join(SIM, name + '.glb'))
        shutil.copyfile(os.path.join(SIM, name + '.glb'), os.path.join(OUT, name + '.glb'))
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    dims = o.dimensions
    info[name] = {'length': round(dims.x, 3), 'width': round(dims.y, 3), 'height': round(dims.z, 3), 'tris': tris}
    print('VEHICLE', name, tris)
    o.location.y = row
    o.rotation_euler.z = math.radians(-30)
    row += dims.y + 1.6
json.dump({'_': 'Written by scripts/vehicles/kit.py (pnpm bake:vehicles).', 'vehicles': info}, open(os.path.join(SIM, 'kit.json'), 'w'), indent=2)

# A render of them, from the front and the kerb side, under the sky.
scene.render.engine = 'CYCLES'
scene.cycles.samples = L['SAMPLES']
scene.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
bg.inputs['Color'].default_value = (0.75, 0.82, 0.95, 1)
bg.inputs['Strength'].default_value = 1.0
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3
sun.rotation_euler = (math.radians(40), 0, math.radians(-30))
scene.collection.objects.link(sun)
bpy.ops.mesh.primitive_plane_add(size=80, location=(0, row / 2, 0))
ground = bpy.data.materials.new('ground')
ground.use_nodes = True
next(n for n in ground.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = srgb('8a8478')
bpy.context.object.data.materials.append(ground)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
cam.data.lens = 30
cam.location = (16, row / 2 + 2, 6.5)
cam.rotation_euler = (math.radians(70), 0, math.radians(95))
scene.camera = cam
scene.render.resolution_x, scene.render.resolution_y = 1800, 800
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.filepath = os.path.join(OUT, 'vehicles.jpg')
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
