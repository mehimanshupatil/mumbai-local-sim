# Our own station equipment kit (#129), built in Blender from the measurements
# in layout.json: what stands at a Western line Station's entrances and on its
# platforms, read off reference footage. No drawing or model is copied; every
# name on a stall is made up (faces.ts).
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Every piece is built in its own frame: Blender x across (the side it faces is
# +x), y along, z up from the floor it stands on. glTF turns it Y-up: three.js
# (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material):
#   booking-office     the room at an entrance, its ticket windows facing +x under
#                      a canopy slab, its board along the top (office_face)
#   atvm               a ticket vending machine facing +x
#   entrance-indicator the train indicator on two posts, both ways (entrance_face)
#   stall-snack, stall-chai  a platform stall open to +x, its board on top both
#                      ways (stall_face: the sim picks the name per stall)
#   water-cooler       a drinking water cooler, its taps on +x
#   dustbin            a pair of bins on a post
#   shelter            a short roof on a row of posts over a bench, beyond a platform's roof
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

O, A, E, S, C, B, H = L['OFFICE'], L['ATVM'], L['ENTRANCE'], L['STALL'], L['COOLER'], L['DUSTBIN'], L['SHELTER']
mat('st_wall', O['WALL'], 0.85)
mat('st_dado', O['DADO_COLOUR'], 0.8)
mat('st_slab', 'b9b5ad', 0.9)
mat('st_grille', '2a2d30', 0.5, 0.5)
mat('st_dark', '17191b', 0.8)
mat('st_steel', 'b8bcc0', 0.3, 0.8)
mat('st_frame', '2b2d30', 0.5, 0.4)
mat('st_atvm', 'eef0f2', 0.4)
mat('st_atvm_blue', '1f4fa0', 0.45)
mat('st_screen', '0e2a4a', 0.2, 0.0, 0.6)
mat('st_stall', S['BODY'], 0.6, 0.3)
mat('st_awning', 'c8261e', 0.7)
mat('st_pack_a', 'e8b020', 0.6)
mat('st_pack_b', 'd2402a', 0.6)
mat('st_pack_c', '2f78c4', 0.6)
mat('st_tile', 'c9c2b4', 0.6)
mat('st_bin_wet', '2e8a3e', 0.6)
mat('st_bin_dry', '2a62b8', 0.6)
mat('st_roof', '8f969a', 0.55, 0.3)
mat('office_face', '1f4fa0', 0.5)       # painted by the sim from office.png
mat('entrance_face', '0b0c0d', 0.5)     # entrance.png, idle
mat('stall_face', 'c8261e', 0.5)        # a tile of stalls.png per stall
FACES = ('office_face', 'entrance_face', 'stall_face', 'st_roof', 'st_awning')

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

    def cylinder(self, m, x, y, z0, z1, r, seg=14):
        bm = self.get(m)
        ring = lambda z: [bm.verts.new((x + r * math.cos(t), y + r * math.sin(t), z)) for t in (2 * math.pi * k / seg for k in range(seg))]
        r0, r1 = ring(z0), ring(z1)
        bm.faces.new(r0[::-1]); bm.faces.new(r1)
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def quad(self, m, corners, uvs=None):
        bm = self.get(m)
        f = bm.faces.new([bm.verts.new(c) for c in corners])
        if uvs:
            uv = bm.loops.layers.uv.verify()
            for loop, t in zip(f.loops, uvs):
                loop[uv].uv = t

    def sign(self, m, x, y0, y1, z0, z1):
        """A face both ways at x, each read the right way round."""
        self.quad(m, [(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)], [(0, 0), (1, 0), (1, 1), (0, 1)])
        self.quad(m, [(-x, y1, z0), (-x, y0, z0), (-x, y0, z1), (-x, y1, z1)], [(0, 0), (1, 0), (1, 1), (0, 1)])

    def write(self, name):
        objs = []
        for m, bm in self.bm.items():
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            if m not in FACES:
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

def booking_office():
    b = Build()
    l, d, h = O['L'] / 2, O['D'] / 2, O['H']
    b.box('st_dado', (-d, -l, -O['BURY']), (d, l, O['DADO']))
    b.box('st_wall', (-d, -l, O['DADO']), (d, l, h))
    # The ticket windows along its front: grilled openings with a ledge under each.
    n, ww, wh, sill = O['WINDOWS'], O['WINDOW_W'], O['WINDOW_H'], O['SILL']
    for k in range(n):
        y = -l + (k + 0.5) * 2 * l / n
        b.box('st_dark', (d - 0.005, y - ww / 2, sill), (d + 0.01, y + ww / 2, sill + wh))
        for j in range(1, 6):
            yy = y - ww / 2 + j * ww / 6
            b.box('st_grille', (d + 0.01, yy - 0.006, sill), (d + 0.025, yy + 0.006, sill + wh))
        b.box('st_grille', (d, y - ww / 2 - 0.04, sill + wh), (d + 0.03, y + ww / 2 + 0.04, sill + wh + 0.05))
        b.box('st_slab', (d, y - ww / 2 - 0.05, sill - 0.05), (d + 0.3, y + ww / 2 + 0.05, sill))
    # A door at its end.
    b.box('st_dark', (-0.5, -l - 0.01, 0), (0.5, -l + 0.005, 2.1))
    # The roof slab, on over the windows as a canopy; the board under it along the front.
    b.box('st_slab', (-d - 0.15, -l - 0.15, h), (d + O['OVER'], l + 0.15, h + 0.15))
    zs = h - 0.05
    b.quad('office_face', [(d + 0.012, -l + 0.1, zs - O['SIGN_H']), (d + 0.012, l - 0.1, zs - O['SIGN_H']), (d + 0.012, l - 0.1, zs), (d + 0.012, -l + 0.1, zs)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    return b

def atvm():
    b = Build()
    w, d, h = A['W'] / 2, A['D'] / 2, A['H']
    b.box('st_atvm', (-d, -w, 0), (d, w, h))
    b.box('st_atvm_blue', (d, -w + 0.03, 0.08), (d + 0.02, w - 0.03, h - 0.08))
    # The screen in its hood, tilted back.
    s = A['SCREEN'] / 2
    z0, z1 = 1.05, 1.05 + A['SCREEN'] * 0.85
    b.box('st_atvm', (d, -s - 0.05, z1), (d + 0.18, s + 0.05, z1 + 0.04))
    for y in (-s - 0.05, s + 0.02):
        b.box('st_atvm', (d, y, z0), (d + 0.18, y + 0.03, z1 + 0.04))
    b.quad('st_screen', [(d + 0.15, -s, z0), (d + 0.15, s, z0), (d + 0.03, s, z1), (d + 0.03, -s, z1)])
    # The coin slot, the card reader and the tray.
    b.box('st_dark', (d + 0.02, w - 0.2, 0.92), (d + 0.03, w - 0.1, 0.98))
    b.box('st_dark', (d + 0.02, -0.15, 0.45), (d + 0.12, 0.15, 0.55))
    return b

def entrance_indicator():
    b = Build()
    w, h, z0, po = E['W'] / 2, E['H'], E['BOTTOM'], E['POST']
    for y in (-w + 0.25, w - 0.25):
        b.box('st_frame', (-po / 2, y - po / 2, 0), (po / 2, y + po / 2, z0 + h + 0.05))
    b.box('st_frame', (-0.08, -w - 0.06, z0 - 0.06), (0.08, w + 0.06, z0 + h + 0.06))
    b.sign('entrance_face', 0.086, -w, w, z0, z0 + h)
    return b

def stall(kind):
    b = Build()
    l, d, h, c = S['L'] / 2, S['D'] / 2, S['H'], S['COUNTER']
    t = 0.04
    # Back, ends and roof; the counter across the open front.
    b.box('st_stall', (-d, -l, 0), (-d + t, l, h))
    for y in (-l, l - t):
        b.box('st_stall', (-d, y, 0), (d, y + t, h))
    b.box('st_stall', (-d, -l, h - t), (d, l, h))
    b.box('st_stall', (d - t, -l, 0), (d, l, c))
    b.box('st_steel', (d - 0.3, -l, c), (d + 0.1, l, c + 0.03))
    # The shutter rolled up under the roof, and the awning out over the counter.
    b.box('st_frame', (d - 0.2, -l, h - 0.3), (d, l, h - t))
    aw = [(d, -l, h - 0.05), (d, l, h - 0.05), (d + S['AWNING'], l, h - 0.4), (d + S['AWNING'], -l, h - 0.4)]
    b.quad('st_awning', aw)
    b.quad('st_awning', aw[::-1])
    if kind == 'snack':
        # Shelves of packets along the back.
        for k, z in enumerate((1.1, 1.5, 1.9)):
            b.box('st_steel', (-d + t, -l + t, z - 0.02), (-d + 0.4, l - t, z))
            for j in range(9):
                y = -l + t + 0.05 + j * (2 * l - 2 * t - 0.1) / 9
                m = ('st_pack_a', 'st_pack_b', 'st_pack_c')[(j + k) % 3]
                b.box(m, (-d + t + 0.04, y, z), (-d + 0.34, y + 0.18, z + 0.24 - 0.04 * ((j * 7 + k) % 3)))
        # A strip of packets hung along the front.
        for j in range(8):
            y = -l + 0.15 + j * (2 * l - 0.3) / 7
            b.box(('st_pack_b', 'st_pack_a')[j % 2], (d - 0.12, y - 0.06, h - 0.75), (d - 0.1, y + 0.06, h - 0.35))
    else:
        # The urn and the glasses on the counter, a gas stove behind.
        b.cylinder('st_steel', d - 0.15, -l + 0.5, c + 0.03, c + 0.55, 0.17)
        b.cylinder('st_steel', d - 0.15, -l + 0.5, c + 0.55, c + 0.6, 0.06)
        for j in range(6):
            b.cylinder('st_tile', d - 0.12, 0.1 + j * 0.11, c + 0.03, c + 0.13, 0.035, 8)
        b.box('st_frame', (-d + t, -l + 0.4, 0.8), (-d + 0.5, l - 0.4, 0.9))
        for k, z in enumerate((1.4, 1.8)):
            b.box('st_steel', (-d + t, -l + t, z - 0.02), (-d + 0.35, l - t, z))
            for j in range(7):
                y = -l + t + 0.1 + j * (2 * l - 0.3) / 7
                b.box(('st_pack_c', 'st_pack_a')[(j + k) % 2], (-d + t + 0.04, y, z), (-d + 0.3, y + 0.16, z + 0.2))
    # The board on top, both ways.
    b.box('st_frame', (-0.04, -l, h), (0.04, l, h + S['SIGN_H'] + 0.04))
    b.sign('stall_face', 0.046, -l + 0.02, l - 0.02, h + 0.02, h + 0.02 + S['SIGN_H'])
    return b

def water_cooler():
    b = Build()
    w, d, h, p = C['W'] / 2, C['D'] / 2, C['H'], C['PLINTH']
    b.box('st_tile', (-d - 0.25, -w - 0.15, 0), (d + 0.35, w + 0.15, p))
    b.box('st_steel', (-d, -w, p), (d, w, p + h))
    b.box('st_steel', (d, -w + 0.05, p + 0.55), (d + 0.25, w - 0.05, p + 0.62))   # the drip tray
    for k in range(C['TAPS']):
        y = -w + (k + 0.5) * 2 * w / C['TAPS']
        b.box('st_frame', (d, y - 0.02, p + 0.85), (d + 0.12, y + 0.02, p + 0.9))
        b.box('st_frame', (d + 0.09, y - 0.015, p + 0.78), (d + 0.12, y + 0.015, p + 0.85))
    b.box('st_dark', (d, -w + 0.1, p + 1.0), (d + 0.005, w - 0.1, p + 1.2))   # a panel over the taps
    return b

def dustbin():
    b = Build()
    r, h = B['R'], B['H']
    b.box('st_frame', (-0.04, -0.04, 0), (0.04, 0.04, B['POST']))
    b.box('st_frame', (-0.03, -2.4 * r, B['POST'] - 0.12), (0.03, 2.4 * r, B['POST'] - 0.06))
    for y, m in ((-1.15 * r, 'st_bin_wet'), (1.15 * r, 'st_bin_dry')):
        b.cylinder(m, 0, y, B['POST'] - h, B['POST'] - 0.02, r)
        b.cylinder(m, 0, y, B['POST'] - 0.02, B['POST'] + 0.05, r * 0.8)
    return b

def shelter():
    b = Build()
    l, w, e = H['L'] / 2, H['W'] / 2, H['EAVES']
    rise = 0.35
    ys = [-l + 0.6 + k * (2 * l - 1.2) / max(1, H['POSTS'] - 1) for k in range(H['POSTS'])]
    for y in ys:
        b.box('st_frame', (-0.07, y - 0.07, 0), (0.07, y + 0.07, e + rise))
        b.box('st_frame', (-w + 0.1, y - 0.04, e - 0.08), (w - 0.1, y + 0.04, e + 0.02))
    for s in (-1, 1):
        q = [(0, -l, e + rise), (0, l, e + rise), (s * w, l, e), (s * w, -l, e)]
        b.quad('st_roof', q if s < 0 else q[::-1])
        b.quad('st_roof', q[::-1] if s < 0 else q)
    # The bench under it: a slatted seat on two legs.
    b.box('st_steel', (-0.25, -l + 0.4, 0.42), (0.25, l - 0.4, 0.46))
    for y in (-l + 0.8, l - 0.8):
        b.box('st_frame', (-0.04, y - 0.04, 0), (0.04, y + 0.04, 0.42))
    return b

PIECES = [
    ('booking-office', booking_office),
    ('atvm', atvm),
    ('entrance-indicator', entrance_indicator),
    ('stall-snack', lambda: stall('snack')),
    ('stall-chai', lambda: stall('chai')),
    ('water-cooler', water_cooler),
    ('dustbin', dustbin),
    ('shelter', shelter),
]

# ---------------------------------------------------------------- faces

def painted(m, tile=0):
    """The face material with its atlas on it, a tile chosen, for the renders."""
    atlas = {'office_face': 'office', 'entrance_face': 'entrance', 'stall_face': 'stalls'}.get(m)
    info = json.load(open(os.path.join(SIM, 'faces.json')))
    if not atlas or atlas not in info:
        return None
    key = f'{m}:{tile}'
    if key in bpy.data.materials:
        return bpy.data.materials[key]
    a = info[atlas]
    mt = MATS[m].copy()
    mt.name = key
    nt = mt.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(SIM, f'{atlas}.png'), check_existing=True)
    uv = nt.nodes.new('ShaderNodeUVMap')
    mp = nt.nodes.new('ShaderNodeMapping')
    col, row = tile % a['cols'], tile // a['cols']
    # The tile's corner, from the bottom left, as Blender reads an image.
    mp.inputs['Scale'].default_value = (1 / a['cols'], 1 / a['rows'], 1)
    mp.inputs['Location'].default_value = (col / a['cols'], 1 - (row + 1) / a['rows'], 0)
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector'])
    nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
    nt.links.new(tex.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
    return mt

def paint(objs, tile=0):
    for o in objs:
        m = o.data.materials[0].name
        p = painted(m, tile)
        if p:
            o.data.materials[0] = p

# ---------------------------------------------------------------- write

def camera_on(lo, hi, view):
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

def render(name, objs, view=(1.3, -0.9, 0.55)):
    lo = Vector([min((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    hi = Vector([max((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    lo.z = max(lo.z, -0.2)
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
    ground.location = ((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, 0.0)
    ground.scale = (size * 3, size * 3, 1)
    bpy.context.scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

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
    print('PIECE', name, 'TRIS', sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons))
    paint(objs)
    render(name, objs)

only = argv[2:] if len(argv) > 2 else None
for name, make in PIECES:
    if only and name not in only:
        continue
    export(name, make())

# Every piece side by side, painted, to open and look around.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
x = 0.0
everything = []
for i, (name, make) in enumerate(PIECES):
    objs = make().write(name)
    paint(objs, i % 8)
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    ys = [(o.matrix_world @ Vector(v)).y for o in objs for v in o.bound_box]
    for o in objs:
        bpy.context.scene.collection.objects.unlink(o)
        col.objects.link(o)
        o.location.y = x - min(ys)
    x += max(ys) - min(ys) + 1.5
    everything += objs
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
render('all', everything, (1.1, -0.15, 0.3))

kit = {
    '_': 'Written by pnpm bake:station from scripts/station/layout.json: what the sim places the pieces by. Frame: x across (a piece faces +x), y along, z up (glTF: x, y up, -z along).',
    'office': {'l': O['L'], 'd': O['D'], 'over': O['OVER']},
    'atvm': {'w': A['W'], 'd': A['D']},
    'entrance': {'w': E['W']},
    'stall': {'l': S['L'], 'd': S['D'] + S['AWNING']},
    'cooler': {'w': C['W'], 'd': C['D'] + 0.35},
    'shelter': {'l': H['L'], 'w': H['W']},
    'stalls': 8,
    'place': {k: v for k, v in L['PLACE'].items() if not k.startswith('_')},
}
json.dump(kit, open(os.path.join(SIM, 'kit.json'), 'w'), indent=1)
json.dump(kit, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
