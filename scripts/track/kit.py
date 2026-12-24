# Our own track kit, built in Blender from the measurements in layout.json
# (Indian Railways broad gauge). No drawing or model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir>
#
# Every piece is laid in its own frame: Blender x across (left is -x), y along
# the through track from the piece's start, z up from the ballast's top (the
# sleepers' undersides). The sim's frame is Blender's turned Y-up as glTF has
# it: three.js (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material, plus kit.json saying where
# each piece's tracks leave it, so the sim can lay plain track on from there):
#   sleeper            one plain-track sleeper, pads and clips; the sim
#                      instances it and sweeps the rail profile (kit.json)
#   turnout-<N>-<L|R>  1 in N, left or right: blades, closures, crossing,
#                      check rails, stretcher bar, point machine, sleepers
#   scissors-<N>       two crossovers between a pair of Tracks, through a diamond
#   diamond-<N>        two tracks crossing at 1 in N
#   buffer-stop        the end of a track
import bpy, bmesh, json, math, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
# Factory startup's cube, camera and light: not ours.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)

SIM_PIECES = {'sleeper', 'buffer-stop'}
G = L['GAUGE']
RAIL = L['RAIL']
SL = L['SLEEPER']
TB = L['TIMBER']
FW = L['FLANGEWAY']
HEAD_HW = max(w for w, h in RAIL['PROFILE'] if h > 0.13)  # the head's half-width
RAIL_Z = SL['HEIGHT_SEAT'] + SL['PAD']                     # the rail's foot, on its pad on the seat
STEP = 0.25                                                # path sampling, m
MIN_CROSSING_SIN = 0.04                                    # flatter than about 1 in 25 is a toe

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

mat('rail', '6b5546', 0.8, 0.3)          # rusted web and foot
mat('rail_head', 'b9b6b0', 0.25, 0.9)    # the running surface, polished by wheels
mat('sleeper', '9c978d', 0.9)            # concrete
mat('pad', '2a2a2a', 0.9)                # rubber pads and liners
mat('clip', '3b3d3f', 0.5, 0.6)          # elastic rail clips, baseplates, chairs
mat('machine', '5b6b5e', 0.6, 0.2)       # point machine housing
mat('buffer_red', 'b3261e', 0.5)
mat('buffer_white', 'e8e4da', 0.5)
mat('steel', '4a4c4e', 0.5, 0.6)
mat('buffer_head', 'a7abae', 0.35, 0.8)   # a buffer's face, rubbed bright

# ---------------------------------------------------------------- geometry

class Build:
    """Geometry of one piece, one bmesh per material."""
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, c, size, rot_z=0.0, top_scale=1.0):
        """A box centred at c (x, y, z bottom), size (sx, sy, sz); top face scaled across by top_scale."""
        bm = self.get(m)
        sx, sy, sz = size
        ca, sa = math.cos(rot_z), math.sin(rot_z)
        def p(x, y, z):
            return bm.verts.new((c[0] + x * ca - y * sa, c[1] + x * sa + y * ca, c[2] + z))
        b = [p(-sx / 2, -sy / 2, 0), p(sx / 2, -sy / 2, 0), p(sx / 2, sy / 2, 0), p(-sx / 2, sy / 2, 0)]
        t = [p(-sx / 2 * top_scale, -sy / 2 * top_scale, sz), p(sx / 2 * top_scale, -sy / 2 * top_scale, sz),
             p(sx / 2 * top_scale, sy / 2 * top_scale, sz), p(-sx / 2 * top_scale, sy / 2 * top_scale, sz)]
        bm.faces.new(b[::-1]); bm.faces.new(t)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((b[i], b[j], t[j], t[i]))

    def cyl(self, m, x, z, y0, y1, r, seg=24):
        """A round bar along y from y0 to y1, its axis at (x, z): capped both ends."""
        bm = self.get(m)
        ring = lambda y: [bm.verts.new((x + r * math.cos(2 * math.pi * k / seg), y, z + r * math.sin(2 * math.pi * k / seg))) for k in range(seg)]
        a, b = ring(y0), ring(y1)
        if y1 < y0:
            a, b = b, a
        bm.faces.new(a); bm.faces.new(b[::-1])
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((a[k], a[j], b[j], b[k]))

    def sweep(self, path, profile, z0, m_body, m_top=None, top_from=None):
        """Sweep a symmetric profile [(half-width, height)] along a 2D path. The faces above
        height top_from go to m_top (the rail head's running surface)."""
        path = simplify(path)
        if len(path) < 2:
            return
        pts = profile[:]  # right side, foot to top
        ring = [(w, h) for w, h in pts] + [(-w, h) for w, h in reversed(pts)]
        rings = []
        for i, (x, y) in enumerate(path):
            a = path[max(0, i - 1)]; b = path[min(len(path) - 1, i + 1)]
            tx, ty = b[0] - a[0], b[1] - a[1]
            n = math.hypot(tx, ty) or 1
            nx, ny = ty / n, -tx / n  # right of travel
            rings.append([(x + nx * w, y + ny * w, z0 + h) for w, h in ring])
        for k, mname in ((0, m_body), (1, m_top or m_body)):
            bm = self.get(mname)
            vs = [[bm.verts.new(v) for v in r] for r in rings]
            n = len(ring)
            for i in range(len(vs) - 1):
                for j in range(n - 1):
                    top = top_from is not None and ring[j][1] >= top_from and ring[j + 1][1] >= top_from
                    if (k == 1) != bool(top) and m_top:
                        continue
                    bm.faces.new((vs[i][j], vs[i][j + 1], vs[i + 1][j + 1], vs[i + 1][j]))
            if k == 0:
                for r in (vs[0], vs[-1]):
                    f = bm.faces.new(r if r is vs[-1] else r[::-1])
            if not m_top:
                break

    def rail(self, path, z0=None):
        self.sweep(path, RAIL['PROFILE'], RAIL_Z if z0 is None else z0, 'rail', 'rail_head', top_from=0.16)

    def write(self, name):
        objs = []
        for m, bm in self.bm.items():
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            me = bpy.data.meshes.new(f'{name}:{m}')
            bm.to_mesh(me)
            bm.free()
            me.materials.append(MATS[m])
            o = bpy.data.objects.new(f'{name}:{m}', me)
            bpy.context.scene.collection.objects.link(o)
            objs.append(o)
        return objs

# ---------------------------------------------------------------- paths

def simplify(path, tol=0.002):
    """Drop the points a rail sweep needs no ring at: those within tol of the chord
    between their neighbours kept, so straights are one span and curves stay true."""
    if len(path) < 3:
        return path
    out = [path[0]]
    for i in range(1, len(path) - 1):
        a, p, b = out[-1], path[i], path[i + 1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        n = math.hypot(dx, dy) or 1e-9
        if abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / n > tol or math.dist(a, b) > 12:
            out.append(p)
    out.append(path[-1])
    return out

def line(a, b, step=STEP):
    n = max(1, int(math.dist(a, b) / step))
    return [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n + 1)]

def offset(path, d):
    """A path moved d to its right (negative: left)."""
    out = []
    for i, (x, y) in enumerate(path):
        a = path[max(0, i - 1)]; b = path[min(len(path) - 1, i + 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        n = math.hypot(tx, ty) or 1
        out.append((x + ty / n * d, y - tx / n * d))
    return out

def length(path):
    return sum(math.dist(path[i - 1], path[i]) for i in range(1, len(path)))

def clip(path, s0, s1):
    """The part of a path between arc lengths s0 and s1."""
    out, s = [], 0.0
    for i in range(len(path)):
        if i:
            s += math.dist(path[i - 1], path[i])
        if s0 - 1e-9 <= s <= s1 + 1e-9:
            out.append(path[i])
    return out

def lead(N, R, side, until_sep):
    """A turnout's diverging centreline from its toe at the origin: a curve of radius R
    tangent to the through track, then straight at 1 in N, until it is until_sep across.
    side -1 diverges left (to -x)."""
    alpha = math.atan(1 / N)
    pts, s = [], 0.0
    while True:
        th = min(s / R, alpha)
        if s / R <= alpha:
            x, y = R * (1 - math.cos(th)), R * math.sin(th)
        else:
            xa, ya = R * (1 - math.cos(alpha)), R * math.sin(alpha)
            d = s - R * alpha
            x, y = xa + d * math.sin(alpha), ya + d * math.cos(alpha)
        pts.append((side * x, y))
        if x >= until_sep:
            return pts
        s += STEP

def cross(p, q):
    """Where two polylines cross: [(arc length on p, arc length on q, sin of the angle)]."""
    out, sp = [], 0.0
    for i in range(1, len(p)):
        a, b = p[i - 1], p[i]
        sq = 0.0
        for j in range(1, len(q)):
            c, d = q[j - 1], q[j]
            r = (b[0] - a[0], b[1] - a[1]); s = (d[0] - c[0], d[1] - c[1])
            den = r[0] * s[1] - r[1] * s[0]
            if abs(den) > 1e-12:
                t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den
                u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den
                if 0 <= t < 1 and 0 <= u < 1:
                    sin = abs(den) / (math.hypot(*r) * math.hypot(*s))
                    out.append((sp + t * math.hypot(*r), sq + u * math.hypot(*s), sin))
            sq += math.dist(c, d)
        sp += math.dist(a, b)
    return out

def at(path, s):
    """Point and unit tangent at arc length s."""
    acc = 0.0
    for i in range(1, len(path)):
        d = math.dist(path[i - 1], path[i])
        if acc + d >= s or i == len(path) - 1:
            t = 0 if d == 0 else (s - acc) / d
            a, b = path[i - 1], path[i]
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), ((b[0] - a[0]) / (d or 1), (b[1] - a[1]) / (d or 1))
        acc += d

def nearest_s(path, p):
    """Arc length along a path of the point nearest p."""
    best, acc, s_best = 1e9, 0.0, 0.0
    for i in range(1, len(path)):
        a, b = path[i - 1], path[i]
        d = math.dist(a, b) or 1e-9
        t = max(0, min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / d / d))
        q = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        if math.dist(p, q) < best:
            best, s_best = math.dist(p, q), acc + t * d
        acc += d
    return s_best

def rail_of(centre, d, track):
    """A rail d to the right of a track's centreline (negative: left), as lay_rails takes
    it: (path, track, gauge), gauge +1 where the rail's gauge side is to its right."""
    return (offset(centre, d), track, -1 if d > 0 else 1)

def lay_rails(b, rails, check=4.0, wing=3.0):
    """Lay rails [(path, track, gauge)], joined where they cross as a crossing is built.

    Where two rails cross, the two rays on the field side of each other run right up to
    the crossing point: at an acute crossing they are the nose's V, at an obtuse one (the
    middle of a diamond) a knuckle. Each of the other two rays carries the other rail's
    wheel flanges across, so it stops a flangeway short. At an acute crossing that stopped
    rail bends there (the throat) and runs on beside the other rail's nose as a wing rail;
    and each track's other rail gets a check rail opposite, so the wheelset is held to the
    nose side as it crosses the gap."""
    d = FW + 2 * HEAD_HW  # rail centre to rail centre across a flangeway
    events = {i: [] for i in range(len(rails))}
    checks = []
    for i in range(len(rails)):
        for j in range(i + 1, len(rails)):
            for si, sj, sin in cross(rails[i][0], rails[j][0]):
                if sin < MIN_CROSSING_SIN:
                    continue  # a toe, where a route leaves another tangentially: no crossing
                X, ti = at(rails[i][0], si)
                _, tj = at(rails[j][0], sj)
                gi = (ti[1] * rails[i][2], -ti[0] * rails[i][2])  # gauge-side normals
                gj = (tj[1] * rails[j][2], -tj[0] * rails[j][2])
                # +1: the ray onward (after the crossing) is on the other rail's field side
                fi = 1 if ti[0] * gj[0] + ti[1] * gj[1] < 0 else -1
                fj = 1 if tj[0] * gi[0] + tj[1] * gi[1] < 0 else -1
                ri, rj = (ti[0] * fi, ti[1] * fi), (tj[0] * fj, tj[1] * fj)
                acute = ri[0] * rj[0] + ri[1] * rj[1] > 0
                g = d / sin
                # Each rail: which ray runs to the point, which stops (and the wing it becomes).
                events[i].append((si, fi, g, rj if acute else None, gj))
                events[j].append((sj, fj, g, ri if acute else None, gi))
                if acute:
                    for k in (i, j):
                        for m, r in enumerate(rails):
                            if m != k and r[1] == rails[k][1]:
                                checks.append((m, nearest_s(r[0], X)))
    for i, (path, track, gauge) in enumerate(rails):
        total = length(path)
        start, pre = 0.0, []
        for s, f, g, wing_dir, gnorm in sorted(events[i]):
            # f +1: the onward ray runs to the point, the ray arriving stops short.
            end = s - g if f > 0 else s
            piece = clip(path, start, end) + ([at(path, end)[0]] if f > 0 else [])
            post = []
            if f > 0 and wing_dir:
                k = at(path, end)[0]
                post = [(k[0] + wing_dir[0] * t, k[1] + wing_dir[1] * t) for t in (0.5, g + wing)]
                post.append((post[-1][0] + wing_dir[0] * 0.5 + gnorm[0] * 0.06, post[-1][1] + wing_dir[1] * 0.5 + gnorm[1] * 0.06))
            b.rail(pre + piece + post)
            start = s if f > 0 else s + g
            pre = []
            if f < 0 and wing_dir:  # the onward ray stops short: its wing reaches back past the nose
                # The wing runs from the throat on past the nose, along the other rail's
                # nose leg, just as for a rail arriving the other way: only its order in
                # the path is reversed.
                k = at(path, start)[0]
                pre = [(k[0] + wing_dir[0] * t, k[1] + wing_dir[1] * t) for t in (g + wing, 0.5)]
                pre.insert(0, (pre[0][0] + wing_dir[0] * 0.5 + gnorm[0] * 0.06, pre[0][1] + wing_dir[1] * 0.5 + gnorm[1] * 0.06))
                pre.append(k)
            elif f < 0:
                pre = [at(path, start)[0]]
            else:
                pre = [at(path, s)[0]]
        b.rail(pre + clip(path, start, total))
    for m, s in checks:
        check_rail(b, rails[m][0], s, check, rails[m][2])

def check_rail(b, running, s_mid, length_, side):
    """A check rail beside a running rail, on its gauge side (side +1 right of travel),
    flangeway apart, its ends flared."""
    d = side * (2 * HEAD_HW + FW)
    total = length(running)
    s0, s1 = max(0, s_mid - length_ / 2), min(total, s_mid + length_ / 2)
    core = offset(clip(running, s0, s1), d)
    if len(core) < 2:
        return
    (x0, y0), (tx0, ty0) = core[0], at(running, s0)[1]
    (x1, y1), (tx1, ty1) = core[-1], at(running, s1)[1]
    flare = 0.6
    nx0, ny0 = ty0 * side * 0.06, -tx0 * side * 0.06
    nx1, ny1 = ty1 * side * 0.06, -tx1 * side * 0.06
    path = [(x0 - tx0 * flare + nx0, y0 - ty0 * flare + ny0)] + core + [(x1 + tx1 * flare + nx1, y1 + ty1 * flare + ny1)]
    b.rail(path)

def sleepers_square(b, y0, y1, extent, pitch=TB['PITCH'], width=TB['WIDTH']):
    """Turnout sleepers square to the through track, each long enough for every rail
    over it (extent(y) -> (x_min, x_max)), with a baseplate under each rail."""
    n = int((y1 - y0) / pitch)
    for k in range(n + 1):
        y = y0 + k * pitch
        lo, hi = extent(y)
        lo -= TB['OVERHANG']; hi += TB['OVERHANG']
        b.box('sleeper', ((lo + hi) / 2, y, 0), (hi - lo, width, TB['HEIGHT']), top_scale=1.0)

def plates(b, rails, ys, size=(0.34, 0.2, SL['PAD'])):
    """A baseplate wherever a rail crosses a sleeper square to the track at y."""
    for r in rails:
        for y in ys:
            for i in range(1, len(r)):
                (ax, ay), (bx, by) = r[i - 1], r[i]
                if (ay - y) * (by - y) <= 0 and ay != by:
                    x = ax + (bx - ax) * (y - ay) / (by - ay)
                    b.box('clip', (x, y, TB['HEIGHT']), size)
                    break

KIT = {'frame': 'Blender x across (left -x), y along, z up from the ballast top; three.js (x, y, z) = Blender (x, z, -y)',
       'gauge': G, 'rail': {'profile': RAIL['PROFILE'], 'foot_z': RAIL_Z, 'top_z': RAIL_Z + RAIL['HEIGHT']},
       'sleeper': {'pitch': SL['PITCH'], 'length': SL['LENGTH']}, 'pieces': {}}

def end(x, y, heading):
    """Where a track leaves a piece: its centre and heading (radians from +y, positive to +x)."""
    return {'x': round(x, 4), 'y': round(y, 4), 'heading': round(heading, 6)}

# ---------------------------------------------------------------- pieces

def psc_sleeper(b, y):
    """A normal PSC sleeper across the track at y (layout.json SLEEPER: RDSO/T-2496): lofted
    through its sections from end to end, each a base, a shoulder SHOULDER_DROP below the top,
    and the top; heights level across the middle, up to the seats and on to the ends."""
    bm = b.get('sleeper')
    half = SL['LENGTH'] / 2
    lv, seat_in, seat_out = SL['LEVEL_HALF'], SL['SEAT_CENTRE'] - SL['SEAT_WIDTH'] / 2, SL['SEAT_CENTRE'] + SL['SEAT_WIDTH'] / 2
    def height(a):
        if a <= lv:
            return SL['HEIGHT_MIDDLE']
        if a <= seat_in:
            return SL['HEIGHT_MIDDLE'] + (SL['HEIGHT_SEAT'] - SL['HEIGHT_MIDDLE']) * (a - lv) / (seat_in - lv)
        if a <= seat_out:
            return SL['HEIGHT_SEAT']
        return SL['HEIGHT_SEAT'] + (SL['HEIGHT_END'] - SL['HEIGHT_SEAT']) * (a - seat_out) / (half - seat_out)
    f = lambda a: max(0.0, (a - lv) / (half - lv))  # 0 across the middle, 1 at the ends
    def section(x):
        a = abs(x)
        h, wb, wt = height(a), SL['WIDTH_BASE_MIDDLE'] + (SL['WIDTH_BASE_END'] - SL['WIDTH_BASE_MIDDLE']) * f(a), SL['WIDTH_TOP']
        hs = h - SL['SHOULDER_DROP']
        # At the middle the sides run straight from base to top; at the ends, the shoulder.
        straight = wb - (wb - wt) * hs / h
        ws = straight + (SL['WIDTH_SHOULDER_END'] - straight) * f(a)
        return [bm.verts.new((x, y + v, z)) for v, z in ((-wb / 2, 0), (wb / 2, 0), (ws / 2, hs), (wt / 2, h), (-wt / 2, h), (-ws / 2, hs))]
    stations = sorted({0.0, lv, seat_in, seat_out, half, -lv, -seat_in, -seat_out, -half})
    rings = [section(x) for x in stations]
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1][::-1])
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(6):
            j = (i + 1) % 6
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

def plain_sleeper():
    b = Build()
    psc_sleeper(b, 0)
    for sx in (-1, 1):
        x = sx * G / 2
        b.box('pad', (x, 0, SL['HEIGHT_SEAT']), (0.16, 0.18, SL['PAD']))
        for side in (-1, 1):
            # an elastic rail clip: a toe on the rail foot, a heel in the insert
            cx = x + side * 0.1
            b.box('clip', (cx, 0, SL['HEIGHT_SEAT'] - 0.01), (0.05, 0.06, 0.07))      # insert shoulder
            b.box('clip', (x + side * 0.072, 0, RAIL_Z + 0.008), (0.05, 0.02, 0.018))   # toe
            b.box('clip', ((cx + x + side * 0.072) / 2, 0, RAIL_Z + 0.02), (0.06, 0.016, 0.03))
    KIT['pieces']['sleeper'] = {'length': SL['WIDTH_BASE_END'], 'ends': []}
    return b

def turnout(Nkey, side):
    T = L['TURNOUTS'][Nkey]
    N, R = T['N'], T['R']
    sep = L['SPLIT']['CENTRES']
    y_start = -3.0
    div = lead(N, R, side, sep)
    y_end = div[-1][1]
    main = line((0, y_start), (0, y_end))
    div_full = line((0, y_start), (0, 0))[:-1] + div
    # Rails: outer and inner of each route. side -1: the diverging route goes left.
    main_out = offset(main, -side * G / 2)      # the through rail on the far side from the turn
    main_in = offset(main, side * G / 2)        # the through rail on the turn's side
    div_out = offset(div_full, side * G / 2)    # the curve's outer rail: the turn side's stock rail
    div_in = offset(div_full, -side * G / 2)    # the curve's inner rail
    b = Build()
    toe = -y_start  # arc length of the toe along each path
    # Stock rails, unbroken; the switch blades from the toe, carried on as closure rails
    # into the crossing. The straight blade lies closed against the curved stock rail;
    # the curved blade stands open from the straight one.
    sw = T['SWITCH']
    straight = [(x - side * 0.035 * max(0, 1 - (y / sw)), y) for x, y in clip(main_in, toe, length(main_in))]
    curved = [(x + side * 0.115 * max(0, 1 - (y / sw)), y) for x, y in clip(div_in, toe, length(div_in))]
    # Gauge sides as rail_of gives them: a rail left of its track's centre has its gauge side to its right.
    lay_rails(b, [(main_out, 'main', side), (straight, 'main', -side),
                  (div_out, 'div', -side), (curved, 'div', side)], check=T['CHECK'])
    # Stretcher bars and the point machine beside the toe.
    for y in (0.25, 0.9):
        b.box('clip', (0, y, RAIL_Z + 0.02), (G + 0.1, 0.06, 0.03))
    mx = -side * (G / 2 + 1.0)
    b.box('machine', (mx, 0.4, TB['HEIGHT'] - 0.05), (0.42, 1.3, 0.36))
    b.box('steel', ((mx - side * -0.21 + -side * G / 2) / 2, 0.4, RAIL_Z + 0.02), (abs(mx) - G / 2, 0.04, 0.03))
    # Sleepers square to the through track, lengthening as the routes part.
    xs = lambda path, y: [p[0] for p in path if abs(p[1] - y) <= STEP]
    def extent(y):
        v = xs(main_out, y) + xs(div_out, y)
        return (min(v) if v else -G / 2), (max(v) if v else G / 2)
    sleepers_square(b, y_start + 0.3, y_end - 0.3, extent)
    ys = [y_start + 0.3 + k * TB['PITCH'] for k in range(int((y_end - y_start - 0.6) / TB['PITCH']) + 1)]
    plates(b, [main_out, div_out, main_in, div_in], ys)
    a = math.atan(1 / N)
    KIT['pieces'][f'turnout-{Nkey}-{"L" if side < 0 else "R"}'] = {
        'kind': 'turnout', 'n': N, 'side': 'left' if side < 0 else 'right', 'length': round(y_end - y_start, 3),
        'toe': end(0, 0, 0),
        'ends': [end(0, y_start, math.pi), end(0, y_end, 0), end(div[-1][0], y_end, side * a)]}
    return b

def scissors():
    S = L['SCISSORS']
    N, D = S['N'], S['CENTRES']
    T = L['TURNOUTS'][str(N) if str(N) in L['TURNOUTS'] else '8.5']
    a = math.atan(1 / N)
    # Each crossover: a turnout's lead curve off one Track, straight across, and the
    # mirror curve onto the other. The two cross mid-way, through a diamond.
    half = lead(N, T['R'], -1, D / 2)
    ymid = half[-1][1]
    leg = half + [(-D - x + 0, 2 * ymid - y) for x, y in reversed(half)][1:]
    span = 2 * ymid
    y0, y1 = -3.0, span + 3.0
    A = line((0, y0), (0, y1))
    B = line((-D, y0), (-D, y1))
    leg1 = leg
    leg2 = [(-D - x, y) for x, y in leg1]
    rails = [rail_of(c, sd * G / 2, k) for k, c in (('A', A), ('B', B), ('1', leg1), ('2', leg2)) for sd in (-1, 1)]
    b = Build()
    lay_rails(b, rails, check=3.0)
    def extent(y):
        return -D - G / 2, G / 2
    sleepers_square(b, y0 + 0.3, y1 - 0.3, extent)
    ys = [y0 + 0.3 + k * TB['PITCH'] for k in range(int((y1 - y0 - 0.6) / TB['PITCH']) + 1)]
    plates(b, [r[0] for r in rails], ys)
    KIT['pieces'][f'scissors-{N}'] = {
        'kind': 'scissors', 'n': N, 'centres': D, 'length': round(y1 - y0, 3),
        'ends': [end(0, y0, math.pi), end(0, y1, 0), end(-D, y0, math.pi), end(-D, y1, 0)]}
    return b

def diamond(N):
    th = math.atan(1 / N)
    half = 12.0
    P = line((0, -half), (0, half))
    Q = line((-math.sin(th) * half, -math.cos(th) * half), (math.sin(th) * half, math.cos(th) * half))
    rails = [rail_of(c, sd * G / 2, k) for k, c in (('P', P), ('Q', Q)) for sd in (-1, 1)]
    b = Build()
    lay_rails(b, rails, check=3.0)
    def extent(y):
        x = math.tan(th) * y
        return min(-G / 2, x - G / 2 / math.cos(th)), max(G / 2, x + G / 2 / math.cos(th))
    sleepers_square(b, -half + 0.3, half - 0.3, extent)
    KIT['pieces'][f'diamond-{N}'] = {
        'kind': 'diamond', 'n': N, 'length': 2 * half,
        'ends': [end(0, -half, math.pi), end(0, half, 0),
                 end(Q[0][0], Q[0][1], math.pi + th), end(Q[-1][0], Q[-1][1], th)]}
    return b

def buffer_stop():
    B_ = L['BUFFER']
    b = Build()
    ln = B_['LENGTH']
    for sx in (-1, 1):
        b.rail(line((sx * G / 2, 0), (sx * G / 2, ln)))
        # Raking struts from the rails up to the beam: old rail bent up, as stops are built.
        b.box('steel', (sx * G / 2, ln - 1.1, RAIL_Z), (0.12, 2.0, 0.12))
        b.box('steel', (sx * G / 2, ln - 0.2, RAIL_Z), (0.14, 0.14, B_['HEIGHT'] + 0.1))
    # The beam centred on the buffers' axis, which is a coach's own (AXIS_Z above rail top).
    za = RAIL_Z + RAIL['HEIGHT'] + B_['AXIS_Z']
    zb = za - 0.2
    face = ln - 0.45                       # the beam's face, toward the train
    b.box('buffer_red', (0, ln - 0.3, zb), (B_['BEAM_W'], 0.3, 0.4))
    for k in range(5):  # white bands across the red beam
        b.box('buffer_white', (-B_['BEAM_W'] / 2 + 0.26 + k * 0.52, face - 0.01, zb + 0.02), (0.18, 0.02, 0.36))
    for sx in (-1, 1):  # the two buffers, round, to meet a Rake's face to face
        x = sx * B_['CENTRES'] / 2
        b.cyl('steel', x, za, face, face - 0.28, B_['HOUSING_D'] / 2)
        b.cyl('steel', x, za, face - 0.28, face - 0.46, B_['STEM_D'] / 2, 16)
        b.cyl('buffer_head', x, za, face - 0.46, face - 0.46 - B_['HEAD_T'], B_['HEAD_D'] / 2, 32)
    for k in range(int(ln / SL['PITCH'])):
        psc_sleeper(b, 0.3 + k * SL['PITCH'])
    KIT['pieces']['buffer-stop'] = {'kind': 'buffer', 'length': ln, 'ends': [end(0, 0, math.pi)]}
    return b

# ---------------------------------------------------------------- write

def export(name, build):
    for o in list(bpy.context.scene.collection.objects):
        bpy.data.objects.remove(o)
    objs = build.write(name)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    # The sim draws its turnouts, diamonds and scissors from the baked rails
    # (pnpm bake:rails), so it takes only the sleeper and the buffer stop.
    paths = [os.path.join(OUT, f'{name}.glb')] + ([os.path.join(SIM, f'{name}.glb')] if name in SIM_PIECES else [])
    for path in paths:
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                                  export_apply=True, export_yup=True, export_materials='EXPORT')
    preview(name, objs)

def preview(name, objs):
    lo = Vector((min(v[0] for o in objs for v in o.bound_box), min(v[1] for o in objs for v in o.bound_box), 0))
    hi = Vector((max(v[0] for o in objs for v in o.bound_box), max(v[1] for o in objs for v in o.bound_box), 1))
    mid = (lo + hi) / 2
    size = max(hi.x - lo.x, hi.y - lo.y)
    scene = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    cam.data.lens = 35
    cam.location = mid + Vector((size * 0.55, -size * 0.45, size * 0.5))
    d = mid - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sun = bpy.data.objects.get('sun') or bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    if sun.name not in scene.collection.objects:
        scene.collection.objects.link(sun)
    sun.rotation_euler = (0.7, 0.2, 0.6)
    sun.data.energy = 3.5
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 1400, 900
    world = scene.world or bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.52, 0.46, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    ground = bpy.data.objects.get('ballast')
    if not ground:
        me = bpy.data.meshes.new('ballast')
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=1)
        bm.to_mesh(me)
        ground = bpy.data.objects.new('ballast', me)
        me.materials.append(mat('ballast', '6e665c', 1.0))
    if ground.name not in scene.collection.objects:
        scene.collection.objects.link(ground)
    ground.location = (mid.x, mid.y, -0.001)
    ground.scale = (size, size, 1)
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85
    scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

pieces = [('sleeper', plain_sleeper)]
for Nk in [k for k in L['TURNOUTS'] if not k.startswith('_')]:
    for side in (-1, 1):
        pieces.append((f'turnout-{Nk}-{"L" if side < 0 else "R"}', lambda Nk=Nk, side=side: turnout(Nk, side)))
pieces.append((f'scissors-{L["SCISSORS"]["N"]}', scissors))
for N in L['DIAMONDS']:
    pieces.append((f'diamond-{N}', lambda N=N: diamond(N)))
pieces.append(('buffer-stop', buffer_stop))

only = argv[2:] if len(argv) > 2 else None
for name, make in pieces:
    if only and name not in only:
        continue
    export(name, make())
    print('PIECE', name, KIT['pieces'].get(name, {}).get('length'))

# Every piece side by side in one file, to open and look around (named in the outliner).
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
x = 0.0
for name, make in pieces:
    objs = make().write(name)
    w = max(v[0] for o in objs for v in o.bound_box) - min(v[0] for o in objs for v in o.bound_box)
    lo = min(v[0] for o in objs for v in o.bound_box)
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    for o in objs:
        bpy.context.scene.collection.objects.unlink(o)
        col.objects.link(o)
        o.location.x = x - lo
    x += w + 4.0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old.update({k: v for k, v in KIT.items() if k != 'pieces'})
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
