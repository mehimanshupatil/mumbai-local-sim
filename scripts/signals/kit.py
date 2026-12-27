# Our own colour-light signals (#120), built in Blender from the measurements in
# layout.json. No drawing is copied; the plates' numbers are made up (the sim draws them).
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each piece stands in its own frame: Blender x across the line, y along it, z up.
# A head's lamps face -y, toward a train coming along +y. The sim's frame is
# Blender's turned Y-up as glTF has it: three.js (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material; the lamps a material each,
# lamp_red, lamp_yellow, lamp_green, lamp_yellow2, lamp_white, lamp_calling,
# lamp_shunt, which the sim lights per instance):
#   post-signal      a four-aspect head on a post, beside its track (x 0 is the post)
#   gantry-head      the same head hung from a gantry: its hanger's top at z 0
#   gantry-bay       a bay of lattice girder, BAY long across the tracks (x 0 to BAY), its underside at z 0
#   gantry-leg       a leg 1 m tall, which the sim stretches from the ground to the girder
#   gantry-hanger    a rod 1 m long down from z 0, which the sim stretches from the girder to a head
#   route-indicator  the junction indicator's arm, from the head's top (z 0) up to the right
#   calling-on       a calling-on head, its top at z 0
#   shunt            a ground shunt signal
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

mat('concrete', 'bdb8ad', 0.95)
mat('steel', '8d9093', 0.45, 0.7)          # galvanised
mat('head_black', '141516', 0.55)
mat('plate_white', 'eeebe3', 0.6)
mat('face', 'ffffff', 0.6)                 # the number, the sim paints it from its atlas
# The lamps: one material each, which the sim lights per instance by the aspect shown.
for n, h in (('lamp_red', '3a0d0b'), ('lamp_yellow', '3a2c08'), ('lamp_green', '0b2a16'), ('lamp_yellow2', '3a2c08'),
             ('lamp_white', '2c2c2a'), ('lamp_calling', '2c2c2a'), ('lamp_shunt', '2c2c2a')):
    mat(n, h, 0.2)

class Build:
    """Geometry of one piece, one bmesh per material."""
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, c, size, top_scale=1.0):
        """A box centred at (x, y) with its bottom at z, size (sx, sy, sz)."""
        bm = self.get(m)
        sx, sy, sz = size
        p = lambda x, y, z: bm.verts.new((c[0] + x, c[1] + y, c[2] + z))
        b = [p(-sx / 2, -sy / 2, 0), p(sx / 2, -sy / 2, 0), p(sx / 2, sy / 2, 0), p(-sx / 2, sy / 2, 0)]
        t = [p(-sx / 2 * top_scale, -sy / 2 * top_scale, sz), p(sx / 2 * top_scale, -sy / 2 * top_scale, sz),
             p(sx / 2 * top_scale, sy / 2 * top_scale, sz), p(-sx / 2 * top_scale, sy / 2 * top_scale, sz)]
        bm.faces.new(b[::-1]); bm.faces.new(t)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((b[i], b[j], t[j], t[i]))

    def cyl(self, m, x, y, z0, z1, r, seg=12):
        """An upright round post."""
        bm = self.get(m)
        ring = lambda z: [bm.verts.new((x + r * math.cos(2 * math.pi * k / seg), y + r * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)]
        a, b = ring(z0), ring(z1)
        bm.faces.new(a[::-1]); bm.faces.new(b)
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((a[k], a[j], b[j], b[k]))

    def disc_y(self, m, x, y, z, r, depth, seg=20):
        """A disc facing -y: its face at y - depth/2, its back at y + depth/2."""
        bm = self.get(m)
        ring = lambda yy: [bm.verts.new((x + r * math.cos(2 * math.pi * k / seg), yy, z + r * math.sin(2 * math.pi * k / seg))) for k in range(seg)]
        a, b = ring(y - depth / 2), ring(y + depth / 2)
        bm.faces.new(a); bm.faces.new(b[::-1])
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((a[j], a[k], b[k], b[j]))

    def bar(self, m, p, q, r, seg=6):
        """A round bar from p to q."""
        bm = self.get(m)
        p, q = Vector(p), Vector(q)
        d = (q - p).normalized()
        u = d.orthogonal().normalized()
        v = d.cross(u)
        ring = lambda c: [bm.verts.new(c + (u * math.cos(2 * math.pi * k / seg) + v * math.sin(2 * math.pi * k / seg)) * r) for k in range(seg)]
        a, b = ring(p), ring(q)
        bm.faces.new(a[::-1]); bm.faces.new(b)
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((a[k], a[j], b[j], b[k]))

    def face(self, y, x0, x1, z0, z1, toward):
        """A UV-mapped quad in the plane y, facing -y (toward=-1) or +y (toward=1),
        its texture upright and unmirrored as seen from that side."""
        bm = self.get('face')
        uv = bm.loops.layers.uv.verify()
        if toward < 0:
            corners = [((x0, y, z0), (0, 0)), ((x1, y, z0), (1, 0)), ((x1, y, z1), (1, 1)), ((x0, y, z1), (0, 1))]
        else:
            corners = [((x1, y, z0), (0, 0)), ((x0, y, z0), (1, 0)), ((x0, y, z1), (1, 1)), ((x1, y, z1), (0, 1))]
        f = bm.faces.new([bm.verts.new(p) for p, _ in corners])
        for loop, (_, t) in zip(f.loops, corners):
            loop[uv].uv = t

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

KIT = {'place': {k: v for k, v in L['PLACE'].items() if not k.startswith('_')}, 'pieces': {}}
H_ = L['HEAD']

def signal_head(b, x, z0):
    """A four-aspect head centred on x, its bottom at z0: backplate, box behind,
    four lamps in hoods from the bottom red, yellow, green, the second yellow."""
    w, h, t, d = H_['W'], H_['H'], H_['T'], H_['BOX_D']
    b.box('head_black', (x, t / 2 + d / 2, z0 + 0.06), (w * 0.75, d, h - 0.12))
    b.box('head_black', (x, 0, z0), (w, t, h))
    r, pitch = H_['LAMP_R'], H_['LAMP_PITCH']
    z = z0 + h / 2 - 1.5 * pitch
    for k, m in enumerate(('lamp_red', 'lamp_yellow', 'lamp_green', 'lamp_yellow2')):
        zc = z + k * pitch
        b.disc_y(m, x, -t / 2 - 0.012, zc, r, 0.02)
        b.disc_y('head_black', x, -t / 2 - 0.002, zc, r + 0.02, 0.006)       # the lamp's rim
        b.box('head_black', (x, -t / 2 - H_['HOOD_L'] / 2, zc + r + 0.01), (2 * r + 0.06, H_['HOOD_L'], 0.012))
        for sx in (-1, 1):                                                  # the hood's sides, tapering
            b.box('head_black', (x + sx * (r + 0.03), -t / 2 - H_['HOOD_L'] / 4, zc + 0.02), (0.012, H_['HOOD_L'] / 2, r + 0.02))
    return z0 + h

def post_signal():
    P = L['POST']
    b = Build()
    px, py, pz = P['PLINTH']
    b.box('concrete', (0, 0, -0.1), (px, py, pz + 0.1))
    b.cyl('steel', 0, 0, pz, P['H'], P['D'] / 2, 12)
    # The head on a bracket off the post, toward the track (+x: the post stands on its track's left).
    hx = 0.32
    b.box('steel', (hx / 2, 0.06, P['HEAD_Z'] + 0.3), (abs(hx), 0.06, 0.06))
    b.box('steel', (hx / 2, 0.06, P['HEAD_Z'] + H_['H'] - 0.3), (abs(hx), 0.06, 0.06))
    top = signal_head(b, hx, P['HEAD_Z'])
    # A stage under the head and a ladder up the back of the post to it.
    sw, sd = P['STAGE']
    b.box('steel', (hx * 0.6, 0.25, P['HEAD_Z'] - 0.06), (sw, sd, 0.04))
    lw = P['LADDER_W']
    for sx in (-1, 1):
        b.bar('steel', (sx * lw / 2, 0.18, pz), (sx * lw / 2, 0.18, P['HEAD_Z']), 0.018)
    z = pz + 0.3
    while z < P['HEAD_Z'] - 0.1:
        b.bar('steel', (-lw / 2, 0.18, z), (lw / 2, 0.18, z), 0.012)
        z += 0.3
    # The number plate, facing the train.
    w, hh, zp = P['PLATE']
    b.box('plate_white', (0, -P['D'] / 2 - 0.012, zp), (w, 0.02, hh))
    b.face(-P['D'] / 2 - 0.024, -w / 2 + 0.02, w / 2 - 0.02, zp + 0.02, zp + hh - 0.02, -1)
    KIT['pieces']['post-signal'] = {'kind': 'post', 'headX': hx, 'top': top, 'headZ': P['HEAD_Z']}
    return b

def gantry_head():
    b = Build()
    hang = 0.35
    b.box('steel', (0, 0.1, -hang), (0.08, 0.08, hang))
    top = signal_head(b, 0, -hang - H_['H'])
    w = 0.3
    b.box('plate_white', (0, 0.01, -hang - H_['H'] - 0.3), (w, 0.02, 0.2))
    b.face(-0.002, -w / 2 + 0.02, w / 2 - 0.02, -hang - H_['H'] - 0.28, -hang - H_['H'] - 0.12, -1)
    KIT['pieces']['gantry-head'] = {'kind': 'hung', 'drop': hang + H_['H'] + 0.3}
    return b

def gantry_bay():
    G = L['GANTRY']
    b = Build()
    n, d, w, c = G['BAY'], G['DEPTH'], G['WIDTH'], G['CHORD']
    for sy in (-1, 1):
        for zz in (0, d):
            b.box('steel', (n / 2, sy * w / 2, zz - c / 2), (n, c, c))
        b.bar('steel', (0, sy * w / 2, 0), (0, sy * w / 2, d), c / 3)
        b.bar('steel', (0, sy * w / 2, 0), (n / 2, sy * w / 2, d), c / 3)       # the lattice
        b.bar('steel', (n / 2, sy * w / 2, d), (n, sy * w / 2, 0), c / 3)
    for zz in (0, d):
        b.bar('steel', (0, -w / 2, zz), (0, w / 2, zz), c / 3)
    b.box('steel', (n / 2, 0, d + c / 2), (n, w, 0.02))                          # the walkway on top
    KIT['pieces']['gantry-bay'] = {'kind': 'bay', 'length': n, 'depth': d}
    return b

def gantry_hanger():
    b = Build()
    b.box('steel', (0, 0.1, -1.0), (0.07, 0.07, 1.0))
    KIT['pieces']['gantry-hanger'] = {'kind': 'hanger'}
    return b

def gantry_leg():
    G = L['GANTRY']
    b = Build()
    b.box('steel', (0, 0, 0), (G['LEG'], G['WIDTH'], 1.0), 0.6)
    KIT['pieces']['gantry-leg'] = {'kind': 'leg'}
    return b

def route_indicator():
    R = L['ROUTE']
    b = Build()
    a = math.radians(R['ANGLE'])
    n, p, r = R['LAMPS'], R['PITCH'], R['LAMP_R']
    ux, uz = math.cos(a), math.sin(a)
    # The arm: a black bar of lamps leaning up and out to the right.
    for k in range(n):
        x, z = ux * (k + 0.8) * p, uz * (k + 0.8) * p + 0.05
        b.box('head_black', (x, 0, z - 0.07), (0.15, 0.07, 0.15))
        b.disc_y('lamp_white', x, -0.04, z, r, 0.02)
    b.box('head_black', (0, 0.05, 0), (0.18, 0.1, 0.12))
    KIT['pieces']['route-indicator'] = {'kind': 'arm'}
    return b

def calling_on():
    C = L['CALLING_ON']
    b = Build()
    b.box('head_black', (0, 0, -C['H']), (C['W'], 0.07, C['H']))
    b.disc_y('lamp_calling', 0, -0.045, -C['H'] / 2, C['LAMP_R'], 0.02)
    b.box('head_black', (0, -0.035 - 0.07, -C['H'] / 2 + C['LAMP_R'] + 0.01), (2 * C['LAMP_R'] + 0.04, 0.14, 0.01))
    KIT['pieces']['calling-on'] = {'kind': 'head', 'below': C['BELOW']}
    return b

def shunt():
    S = L['SHUNT']
    b = Build()
    b.box('concrete', (0, 0, -0.05), (0.35, 0.35, 0.15))
    b.cyl('steel', 0, 0, 0.1, S['H'] - S['FACE_R'], 0.04, 8)
    zc = S['H']
    b.box('head_black', (0, 0.06, zc - S['FACE_R']), (2 * S['FACE_R'], 0.12, 2 * S['FACE_R']))
    b.disc_y('plate_white', 0, -0.01, zc, S['FACE_R'], 0.02, 24)
    for sx in (-1, 1):
        b.disc_y('lamp_shunt', sx * S['FACE_R'] * 0.55, -0.03, zc, S['LAMP_R'], 0.02)
    KIT['pieces']['shunt'] = {'kind': 'ground'}
    return b

def export(name, build):
    for o in list(bpy.context.scene.collection.objects):
        bpy.data.objects.remove(o)
    objs = build.write(name)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    for path in (os.path.join(OUT, f'{name}.glb'), os.path.join(SIM, f'{name}.glb')):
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
    cam.data.lens = 50
    cam.location = mid + Vector((size * 0.9, -size * 1.6, size * 0.35))
    cam.rotation_euler = (mid - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sun = bpy.data.objects.get('sun') or bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    if sun.name not in scene.collection.objects:
        scene.collection.objects.link(sun)
    sun.rotation_euler = (0.8, 0.2, -0.5)
    sun.data.energy = 3.5
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 900, 900
    world = scene.world or bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.52, 0.46, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85
    scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

pieces = [('post-signal', post_signal), ('gantry-head', gantry_head), ('gantry-bay', gantry_bay), ('gantry-leg', gantry_leg), ('gantry-hanger', gantry_hanger),
          ('route-indicator', route_indicator), ('calling-on', calling_on), ('shunt', shunt)]
only = argv[2:] if len(argv) > 2 else None
for name, make in pieces:
    if only and name not in only:
        continue
    export(name, make())
    print('PIECE', name)

# Every piece side by side in one file, to open and look around.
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
    x += 3.0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old.update({k: v for k, v in KIT.items() if k != 'pieces'})
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
