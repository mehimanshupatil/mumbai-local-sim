# Our own lineside equipment (#126), built in Blender from layout.json.
# No drawing or model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each piece in its own frame: Blender x across the line (the track on -x),
# y along it, z up from the ground. three.js (x, y, z) = Blender (x, z, -y).
# A wall or fence bay runs along y from 0 to BAY; the sim stretches it a
# little along y to meet the next.
#
# Pieces: relay-hut, location-box, trough (2 m of the section the sim sweeps),
# wall-precast, wall-brick, fence, railing (between tracks), and grass tufts
# (tuft-dry, tuft-green, tuft-tall) centred on their foot.
import bpy, bmesh, json, math, os, random, sys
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

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

MATS = {}
def mat(name, hex_, rough=0.8, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(hex_)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    MATS[name] = m

mat('concrete', 'b3ada2', 0.95)
mat('concrete_dark', '8a857c', 0.95)
mat('hut_paint', 'd8c79a', 0.85)      # a cream wash
mat('hut_band', '8c3b2a', 0.8)        # the red-oxide band and door frame
mat('steel_door', '5d6b73', 0.6, 0.3)
mat('cabinet', 'a7acae', 0.5, 0.4)
mat('plaster', 'cbbd9f', 0.9)
mat('plaster_band', '6b5a48', 0.9)
mat('iron', '4a4844', 0.6, 0.5)
mat('railing', '35302c', 0.6, 0.4)
mat('palisade', '7a3e3a', 0.7, 0.3)    # faded maroon paint on steel
mat('grime', '6e695f', 0.95)          # the wet, dirty foot of a wall (#156)
for _k, _t in L['TUFT']['KINDS'].items():
    mat(_k, _t['COLOUR'], 0.9)
mat('glass', '2a3033', 0.2)
CL = L['CLUTTER']
mat('plate', CL['PLATE']['COLOUR'], 0.5)
mat('rust', CL['RUST'], 0.85, 0.4)
mat('timber', '5a4634', 0.9)   # painted steel, dark brown-black, weathered

class Build:
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, lo, hi, top_dx=0.0, bottom=True):
        """An axis box from lo to hi; top_dx shifts its top face's -x edge down (a slope)."""
        bm = self.get(m)
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        b = [bm.verts.new(p) for p in ((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0))]
        t = [bm.verts.new(p) for p in ((x0, y0, z1 - top_dx), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1 - top_dx))]
        if bottom:
            bm.faces.new(b[::-1])
        bm.faces.new(t)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((b[i], b[j], t[j], t[i]))

    def bar(self, m, a, c, w):
        """A square bar w thick from a to c, in the x-z plane (its width along y)."""
        bm = self.get(m)
        dx, dz = c[0] - a[0], c[2] - a[2]
        n = math.hypot(dx, dz) or 1
        px, pz = -dz / n * w / 2, dx / n * w / 2
        ring = lambda p: [bm.verts.new((p[0] + sx * px, p[1] + sy * w / 2, p[2] + sx * pz)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        r0, r1 = ring(a), ring(c)
        bm.faces.new(r0[::-1])
        bm.faces.new(r1)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def write(self, name):
        objs = []
        for m, bm in self.bm.items():
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            me = bpy.data.meshes.new(f'{name}:{m}')
            bm.to_mesh(me)
            bm.free()
            soft = getattr(self, 'soft', None)
            if soft and len(soft) == len(me.polygons):
                # Soft normals for a tuft: each blade's own, mostly up (glTF keeps them).
                ns = []
                for poly in me.polygons:
                    n = Vector(soft[poly.index][1]).normalized()
                    ns.extend([n] * poly.loop_total)
                me.normals_split_custom_set(ns)
            me.materials.append(MATS[m])
            o = bpy.data.objects.new(f'{name}:{m}', me)
            bpy.context.scene.collection.objects.link(o)
            objs.append(o)
        return objs

KIT = {'place': {k: v for k, v in L['PLACE'].items() if not k.startswith('_')}, 'pieces': {}}
T = L['TROUGH']
KIT['trough'] = {'w': T['W'], 'h': T['H'], 'sunk': T['SUNK']}

def relay_hut():
    H = L['HUT']; b = Build()
    l, w, h, p = H['L'], H['W'], H['H'], H['PLINTH']
    b.box('concrete_dark', (-w / 2 - 0.05, -0.05, -0.3), (w / 2 + 0.05, l + 0.05, p))
    b.box('hut_paint', (-w / 2, 0, p), (w / 2, l, h - 0.35), bottom=False)
    b.box('hut_band', (-w / 2 - 0.005, -0.005, h - 0.35), (w / 2 + 0.005, l + 0.005, h), bottom=False)
    o = H['ROOF_OVER']
    b.box('concrete', (-w / 2 - o, -o, h), (w / 2 + o, l + o, h + H['ROOF_T']))
    # The door on the track's side, framed; vents high on the far side.
    dw, dh = H['DOOR_W'], H['DOOR_H']
    b.box('hut_band', (-w / 2 - 0.02, l / 2 - dw / 2 - 0.08, p), (-w / 2 + 0.001, l / 2 + dw / 2 + 0.08, p + dh + 0.08), bottom=False)
    b.box('steel_door', (-w / 2 - 0.035, l / 2 - dw / 2, p), (-w / 2 - 0.015, l / 2 + dw / 2, p + dh), bottom=False)
    # A concrete rain shade (chajja) over the door.
    sd, st = H['SHADE']
    b.box('concrete', (-w / 2 - sd, l / 2 - dw / 2 - 0.25, p + dh + 0.12), (-w / 2, l / 2 + dw / 2 + 0.25, p + dh + 0.12 + st))
    # Louvred vents high on the far side: a frame and slats.
    vw, vh = H['VENT']
    for y in (l * 0.25, l * 0.75):
        z0, z1 = h - 0.5 - vh, h - 0.5
        b.box('iron', (w / 2 - 0.001, y - vw / 2, z0), (w / 2 + 0.02, y + vw / 2, z1), bottom=False)
        for k in range(4):
            z = z0 + 0.04 + k * (vh - 0.06) / 4
            b.box('hut_band', (w / 2 + 0.02, y - vw / 2 + 0.03, z), (w / 2 + 0.05, y + vw / 2 - 0.03, z + 0.025), top_dx=0.02, bottom=False)
    # A barred window in the end wall.
    ww, wh, wz = H['WINDOW']
    b.box('hut_band', (-ww / 2 - 0.05, l, p + wz - 0.05), (ww / 2 + 0.05, l + 0.015, p + wz + wh + 0.05), bottom=False)
    b.box('glass', (-ww / 2, l + 0.015, p + wz), (ww / 2, l + 0.02, p + wz + wh), bottom=False)
    for k in range(5):
        x = -ww / 2 + (k + 1) * ww / 6
        b.box('iron', (x - 0.008, l + 0.02, p + wz), (x + 0.008, l + 0.036, p + wz + wh), bottom=False)
    # Cables in: pipes from the ground into the plinth on the track's side.
    for y in (0.5, 0.8, 1.1):
        b.box('iron', (-w / 2 - 0.12, y - 0.04, -0.1), (-w / 2 - 0.04, y + 0.04, p - 0.05))
    KIT['pieces']['relay-hut'] = {'length': l, 'width': w}
    return b

def location_box():
    B = L['BOX']; b = Build()
    l, w, h, p = B['L'], B['W'], B['H'], B['PLINTH']
    b.box('concrete', (-w / 2 - 0.06, -0.06, -0.2), (w / 2 + 0.06, l + 0.06, p))
    b.box('cabinet', (-w / 2, 0, p), (w / 2, l, p + h), top_dx=B['LID_RISE'], bottom=False)
    # The doors' seam and handles, on the track's side.
    b.box('iron', (-w / 2 - 0.01, l / 2 - 0.006, p + 0.08), (-w / 2 + 0.001, l / 2 + 0.006, p + h - 0.12), bottom=False)
    for s in (-1, 1):
        b.box('iron', (-w / 2 - 0.03, l / 2 + s * 0.06 - 0.01, p + h * 0.5), (-w / 2, l / 2 + s * 0.06 + 0.01, p + h * 0.5 + 0.12), bottom=False)
        # Hinges down each door's outer edge.
        for zf in (0.2, 0.8):
            y = l / 2 + s * (l / 2 - 0.03)
            b.box('iron', (-w / 2 - 0.02, y - 0.015, p + h * zf), (-w / 2, y + 0.015, p + h * zf + 0.08), bottom=False)
    # A hood over the lid, overhanging all round, and louvred vents in each end.
    o = B['HOOD']
    b.box('cabinet', (-w / 2 - o, -o, p + h - 0.02), (w / 2 + o, l + o, p + h + 0.03), top_dx=B['LID_RISE'])
    for ye, s in ((0.0, -1), (l, 1)):
        for k in range(B['LOUVRES']):
            z = p + h * 0.55 + k * 0.06
            b.box('iron', (-w / 2 + 0.08, min(ye, ye + s * 0.02), z), (w / 2 - 0.08, max(ye, ye + s * 0.02), z + 0.025), top_dx=0.015, bottom=False)
    # The yellow warning plate on the door, beside the seam.
    PL = CL['PLATE']
    b.box('plate', (-w / 2 - 0.012, l / 2 + 0.05, p + h * 0.62), (-w / 2 - 0.002, l / 2 + 0.05 + PL['W'], p + h * 0.62 + PL['H']), bottom=False)
    KIT['pieces']['location-box'] = {'length': l, 'width': w}
    return b

def box_fence():
    """A steel picket fence round a location box (its frame: the track at -x, the box from y = 0 to its length), a gate on the far side."""
    B, F = L['BOX'], CL['FENCE']
    b = Build()
    l, w, g, h = B['L'], B['W'], F['GAP'], F['H']
    x0, x1, y0, y1 = -w / 2 - g, w / 2 + g, -g, l + g
    def run(a, c, gate=False):
        (ax, ay), (cx, cy) = a, c
        n = max(1, round(math.hypot(cx - ax, cy - ay) / F['PICKET']))
        for k in range(n + 1):
            f = k / n
            if gate and 0.3 < f < 0.7:
                continue
            x, y = ax + (cx - ax) * f, ay + (cy - ay) * f
            b.box('palisade', (x - 0.012, y - 0.012, 0), (x + 0.012, y + 0.012, h))
        for z in (0.15, h - 0.12):
            b.box('palisade', (min(ax, cx) - 0.015, min(ay, cy) - 0.015, z), (max(ax, cx) + 0.015, max(ay, cy) + 0.015, z + 0.035))
    run((x0, y0), (x0, y1)); run((x0, y1), (x1, y1)); run((x1, y1), (x1, y0), gate=True); run((x1, y0), (x0, y0))
    for x, y in ((x0, y0), (x0, y1), (x1, y0), (x1, y1)):
        b.box('palisade', (x - 0.03, y - 0.03, -0.1), (x + 0.03, y + 0.03, h + 0.05))
    KIT['pieces']['box-fence'] = {'length': l, 'width': x1 - x0, 'reach': w / 2 + g}
    return b

def sleeper_stack():
    """Spare concrete sleepers stacked on timber packing, along y."""
    S_ = CL['SLEEPER']
    b = Build()
    gap = 0.12
    span = S_['ROW'] * S_['W'] + (S_['ROW'] - 1) * gap
    z = 0.0
    for t in range(S_['LAYERS']):
        for y in (0.4, S_['L'] - 0.5):     # the packing, across the row
            b.box('timber', (-span / 2 - 0.05, y - 0.05, z), (span / 2 + 0.05, y + 0.05, z + 0.06))
        z += 0.06
        for k in range(S_['ROW'] - (t == S_['LAYERS'] - 1)):
            x = -span / 2 + k * (S_['W'] + gap)
            b.box('concrete_dark', (x, 0.0, z), (x + S_['W'], S_['L'], z + S_['H']))
            for y in (0.55, S_['L'] - 0.75):     # the rail seats
                b.box('iron', (x + 0.03, y, z + S_['H']), (x + S_['W'] - 0.03, y + 0.2, z + S_['H'] + 0.02))
        z += S_['H']
    KIT['pieces']['sleeper-stack'] = {'length': S_['L'], 'width': span + 0.1}
    return b

def spare_rails():
    """Three spare rails lying side by side along y, rusty, on two sleeper offcuts."""
    b = Build()
    for k in range(3):
        x = (k - 1) * 0.32
        y0 = k * 0.6
        y1 = y0 + CL['RAIL_L'] - 1.2
        b.box('rust', (x - 0.075, y0, 0.0), (x + 0.075, y1, 0.012))       # foot
        b.box('rust', (x - 0.009, y0, 0.012), (x + 0.009, y1, 0.13))      # web
        b.box('rust', (x - 0.036, y0, 0.13), (x + 0.036, y1, 0.172))      # head
    for y in (2.0, CL['RAIL_L'] - 3.0):
        b.box('concrete_dark', (-0.6, y, -0.06), (0.6, y + 0.24, 0.0))
    KIT['pieces']['spare-rails'] = {'length': CL['RAIL_L'], 'width': 0.9}
    return b

def rubble():
    """A heap of rubble about 3 m along y: broken sleepers, chair plates and lumps of concrete."""
    import random
    rnd = random.Random(7)
    b = Build()
    b.box('concrete_dark', (-0.5, 0.2, 0.0), (-0.25, 1.6, 0.2))
    b.box('concrete_dark', (0.15, 1.1, 0.0), (0.4, 2.5, 0.2))
    b.box('concrete_dark', (-0.35, 1.3, 0.2), (0.3, 1.55, 0.38))
    for _ in range(14):     # lumps
        x, y, s_ = rnd.uniform(-0.4, 0.4), rnd.uniform(0.0, 3.0), rnd.uniform(0.08, 0.18)
        b.box('concrete', (x - s_, y - s_ * 0.8, 0), (x + s_, y + s_ * 0.8, s_ * rnd.uniform(0.6, 1.2)), top_dx=s_ * 0.4)
    for _ in range(8):      # chair plates and bits of iron
        x, y = rnd.uniform(-0.45, 0.45), rnd.uniform(0.2, 2.8)
        b.box('rust', (x - 0.09, y - 0.17, 0), (x + 0.09, y + 0.17, 0.02))
    KIT['pieces']['rubble'] = {'length': 3.0, 'width': 1.2}
    return b

def trough():
    b = Build()
    w, h, s = T['W'], T['H'], T['SUNK']
    b.box('concrete', (-w / 2, 0, -s), (w / 2, T['PIECE_L'], h - s), bottom=False)
    KIT['pieces']['trough'] = {'length': T['PIECE_L']}
    return b

def wall_precast():
    W = L['WALL']; P = W['PRECAST']; b = Build()
    bay, foot, ps = W['BAY'], W['FOOT'], P['POST']
    b.box('concrete_dark', (-ps / 2, 0, -foot), (ps / 2, ps, P['H'] + P['CAP']))
    # A cap on the post, a little wider, and the grime up the panels' foot on both faces.
    b.box('concrete_dark', (-ps / 2 - 0.02, -0.02, P['H'] + P['CAP']), (ps / 2 + 0.02, ps + 0.02, P['H'] + P['CAP'] + 0.06))
    t2 = P['PANEL_T'] / 2
    b.box('grime', (-t2 - 0.002, ps, -foot), (t2 + 0.002, bay, P['GRIME']), bottom=False)
    n, gap = P['PANELS'], P['GAP']
    ph = (P['H'] + foot - (n - 1) * gap) / n
    for k in range(n):
        z0 = -foot + k * (ph + gap)
        b.box('concrete', (-P['PANEL_T'] / 2, ps, z0), (P['PANEL_T'] / 2, bay, z0 + ph), bottom=False)
    KIT['pieces']['wall-precast'] = {'length': bay, 'height': P['H']}
    return b

def wall_brick():
    W = L['WALL']; B = W['BRICK']; b = Build()
    bay, foot, t = W['BAY'], W['FOOT'], B['T']
    b.box('plaster', (-t / 2, 0, B['BAND']), (t / 2, bay, B['H']), bottom=False)
    b.box('plaster_band', (-t / 2 - 0.005, 0, -foot), (t / 2 + 0.005, bay, B['BAND']), bottom=False)
    b.box('concrete', (-t / 2 - 0.03, 0, B['H']), (t / 2 + 0.03, bay, B['H'] + B['COPING']), bottom=False)
    pr = B['PIER']
    b.box('plaster', (-pr / 2, 0, -foot), (pr / 2, pr, B['PIER_H']))
    b.box('concrete', (-pr / 2 - 0.03, -0.03, B['PIER_H']), (pr / 2 + 0.03, pr + 0.03, B['PIER_H'] + 0.06))
    KIT['pieces']['wall-brick'] = {'length': bay, 'height': B['H']}
    return b

def fence():
    F = L['FENCE']; b = Build()
    bay, h, ps, foot = F['BAY'], F['H'], F['POST'], F['FOOT']
    b.box('iron', (-ps / 2, 0, -foot), (ps / 2, ps, h + 0.08))
    wr = F['WIRE']
    for k in range(F['STRANDS']):
        z = 0.2 + k * (h - 0.25) / (F['STRANDS'] - 1)
        b.box('iron', (-wr / 2, ps, z), (wr / 2, bay, z + wr), bottom=False)
    # The post's top arm leaning out, carrying barbed strands.
    al, ang = F['ARM']
    ax, az = al * math.sin(math.radians(ang)), al * math.cos(math.radians(ang))
    b.bar('iron', (0, ps / 2, h + 0.05), (ax, ps / 2, h + 0.05 + az), ps * 0.8)
    for k in range(F['BARBS']):
        f = (k + 1) / F['BARBS']
        b.box('iron', (ax * f - wr / 2, ps, h + 0.05 + az * f), (ax * f + wr / 2, bay, h + 0.05 + az * f + wr), bottom=False)
    KIT['pieces']['fence'] = {'length': bay, 'height': h}
    return b

def palisade():
    P = L['PALISADE']; b = Build()
    bay, h, ps, foot = P['BAY'], P['H'], P['POST'], P['FOOT']
    pw, ph = P['PLINTH']
    b.box('concrete', (-pw / 2, 0, -foot), (pw / 2, bay, ph), bottom=False)
    b.box('palisade', (-ps / 2, 0, ph - 0.05), (ps / 2, ps, h + P['TIP']))
    r = P['RAIL']
    for z in P['RAILS']:
        b.box('palisade', (-r / 2, ps, z), (r / 2, bay, z + r))
    bw, bt = P['BAR']
    n = max(1, round((bay - ps) / P['PITCH']))
    for k in range(1, n):
        y = ps + k * (bay - ps) / n
        b.box('palisade', (-bt / 2, y - bw / 2, ph), (bt / 2, y + bw / 2, h + P['TIP'] * 0.6))
    KIT['pieces']['palisade'] = {'length': bay, 'height': h}
    return b

def railing():
    R = L['RAILING']; b = Build()
    bay, h, ps, foot = R['BAY'], R['H'], R['POST'], R['FOOT']
    kw, kh = R['KERB']
    b.box('concrete', (-kw / 2, 0, -0.2), (kw / 2, bay, kh), bottom=False)
    # The post at the bay's start, and its stay down to the ballast on +x.
    b.box('railing', (-ps / 2, 0, -foot), (ps / 2, ps, h + 0.02))
    sx, sz = R['STAY']
    b.bar('railing', (ps / 2, ps / 2, sz), (sx, ps / 2, -0.05), R['RAIL'] * 0.8)
    tw, tt = R['TOP']
    b.box('railing', (-tw / 2, ps, h - tt), (tw / 2, bay, h), bottom=True)
    r, z0 = R['RAIL'], R['BOTTOM']
    b.box('railing', (-r / 2, ps, z0), (r / 2, bay, z0 + 0.012))
    b.box('railing', (-0.006, ps, z0), (0.006, bay, z0 + r))
    # Upright bars between them, evenly across the bay.
    br = R['BAR']
    n = max(1, round((bay - ps) / R['PITCH']))
    for k in range(1, n):
        y = ps + k * (bay - ps) / n
        b.box('railing', (-br / 2, y - br / 2, z0 + 0.012), (br / 2, y + br / 2, h - tt), bottom=False)
    KIT['pieces']['railing'] = {'length': bay, 'height': h}
    return b


def tuft(kind):
    """A tuft of grass: blades from a small disc, each a strip tapering to a point,
    leaning out and bowing as it rises; shaded soft, its normals mostly up, so it
    reads as a clump rather than as flat blades."""
    T = L['TUFT']; K = T['KINDS'][kind]; b = Build()
    rnd = random.Random(K['SEED'])
    bm = b.get(kind)
    soft = []
    for _ in range(K['BLADES']):
        r = T['SPREAD'] / 2 * math.sqrt(rnd.random())
        a = rnd.random() * 2 * math.pi
        x0, y0 = r * math.cos(a), r * math.sin(a)
        h = rnd.uniform(*K['H'])
        out = a + rnd.uniform(-0.6, 0.6)
        ox, oy = math.cos(out), math.sin(out)
        lean = T['LEAN'] * h * rnd.uniform(0.5, 1.3)
        face = out + math.pi / 2 + rnd.uniform(-0.5, 0.5)
        fx, fy = math.cos(face), math.sin(face)
        w = T['W'] * rnd.uniform(0.7, 1.3)
        rows = []
        for i, t in enumerate((0.0, 0.45, 0.8, 1.0)):
            cx = x0 + ox * lean * t * t
            cy = y0 + oy * lean * t * t
            z = h * t * (1 - 0.15 * t)
            hw = w / 2 * (1 - t)
            if t < 1:
                rows.append((bm.verts.new((cx - fx * hw, cy - fy * hw, z)), bm.verts.new((cx + fx * hw, cy + fy * hw, z))))
            else:
                rows.append((bm.verts.new((cx, cy, z)),))
        for i in range(len(rows) - 1):
            lo, hi = rows[i], rows[i + 1]
            f = bm.faces.new((lo[0], lo[1], hi[1], hi[0]) if len(hi) == 2 else (lo[0], lo[1], hi[0]))
            soft.append((f, (ox * 0.35, oy * 0.35, 1.0)))
    b.soft = soft
    KIT['pieces'][kind] = {'length': T['SPREAD'], 'height': max(K['H'])}
    return b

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
    lo.z = max(lo.z, 0)
    mid = (lo + hi) / 2
    size = max(hi - lo)
    scene = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    cam.data.lens = 40
    cam.location = mid + Vector((-size * 1.3, -size * 1.1, size * 0.7))
    cam.rotation_euler = (mid - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sun = bpy.data.objects.get('sun') or bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    if sun.name not in scene.collection.objects:
        scene.collection.objects.link(sun)
    sun.rotation_euler = (0.8, 0.2, -2.2)
    sun.data.energy = 3.5
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 900, 700
    world = scene.world or bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.52, 0.46, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85
    scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

pieces = [('relay-hut', relay_hut), ('location-box', location_box), ('trough', trough),
          ('wall-precast', wall_precast), ('wall-brick', wall_brick), ('fence', fence), ('palisade', palisade), ('railing', railing),
          ('tuft-dry', lambda: tuft('tuft-dry')), ('tuft-green', lambda: tuft('tuft-green')), ('tuft-tall', lambda: tuft('tuft-tall')),
          ('box-fence', box_fence), ('sleeper-stack', sleeper_stack), ('spare-rails', spare_rails), ('rubble', rubble)]
only = argv[2:] if len(argv) > 2 else None
for name, make in pieces:
    if only and name not in only:
        continue
    export(name, make())
    print('PIECE', name)

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
x = 0.0
for name, make in pieces:
    objs = make().write(name)
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    for o in objs:
        bpy.context.scene.collection.objects.unlink(o)
        col.objects.link(o)
        o.location.x = x
    x += 6.0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old.update({k: v for k, v in KIT.items() if k != 'pieces'})
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
