# Our own lineside signs, built in Blender from the measurements in layout.json.
# No drawing or model is copied; the boards' wording is our own.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each piece stands in its own frame: Blender x across the line, y along it,
# z up from the ballast top. A plate or board faces -y, toward a train coming
# along +y. The sim's frame is Blender's turned Y-up as glTF has it: three.js
# (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material):
#   km-post        concrete post, the kilometre plate on top (material `face`,
#                  UV 0-1 over each face of the plate: the sim shows one tile
#                  of the atlas per post)
#   half-post      the same, smaller, for the half kilometres
#   warning-board  a banded yellow board on two posts, before a station
#   notice-board   a white notice on two banded posts past a platform's end
#                  (material `notice`: the sim shows one tile of notice.png)
#   track-board    a square board on a post: speed, T/P or whistle (material
#                  `board`: one tile of boards.png)
#   stop-board     the same, lower, beyond a buffer stop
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
mat('paint_white', 'eeebe3', 0.6)
mat('paint_black', '1a1a1a', 0.6)
mat('paint_yellow', 'f0c419', 0.55)
mat('steel', '5c5f62', 0.5, 0.6)
mat('face', 'ffffff', 0.6)        # the sim paints it with the atlas
mat('notice', 'ffffff', 0.6)      # the sim paints it with the notices' atlas
mat('board', 'ffffff', 0.55)      # the sim paints it with the track boards' atlas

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

    def face(self, y, x0, x1, z0, z1, toward, m='face'):
        """A UV-mapped quad in the plane y, facing -y (toward=-1) or +y (toward=1),
        its texture upright and unmirrored as seen from that side."""
        bm = self.get(m)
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

def post(P, name):
    """A concrete post with a plate on top, numbered on both faces."""
    b = Build()
    s, h = P['SECTION'], P['HEIGHT']
    w, ph, t, rim = P['PLATE_W'], P['PLATE_H'], P['PLATE_T'], P['RIM']
    # The post, and the plate standing on its head, painted white, its faces
    # carrying the number inside a rim; nothing in front of either face.
    b.box('concrete', (0, 0, 0), (s, s, h))
    z0 = h
    b.box('paint_white', (0, 0, z0), (w, t, ph))
    for toward in (-1, 1):
        # Far enough out that the depth buffer keeps it in front of the plate.
        y = toward * (t / 2 + 0.006)
        b.face(y, -w / 2 + rim, w / 2 - rim, z0 + rim, z0 + ph - rim, toward)
    KIT['pieces'][name] = {'kind': 'post', 'height': h + ph, 'plate': [w, ph]}
    return b

def km_post():
    return post(L['POST'], 'km-post')

def half_post():
    return post(L['HALF_POST'], 'half-post')

def warning_board():
    W = L['WARNING']
    b = Build()
    w, h, t, z = W['BOARD_W'], W['BOARD_H'], W['BOARD_T'], W['BOARD_Z']
    for sx in (-1, 1):
        b.cyl('steel', sx * W['POST_GAP'] / 2, t / 2 + W['POST_D'] / 2, 0, z + h, W['POST_D'] / 2)
    b.box('paint_yellow', (0, 0, z), (w, t, h))
    # Black bands across its face, evenly spaced; the back is left plain.
    n, bh = W['BANDS'], W['BAND_H']
    gap = (h - n * bh) / (n + 1)
    for k in range(n):
        b.box('paint_black', (0, -t / 2 - 0.005, z + gap + k * (bh + gap)), (w * 0.999, 0.01, bh))
    KIT['pieces']['warning-board'] = {'kind': 'board', 'height': z + h}
    return b

def notice_board():
    N = L['NOTICE']
    b = Build()
    w, h, t, z, p = N['BOARD_W'], N['BOARD_H'], N['BOARD_T'], N['BOARD_Z'], N['POST']
    # Two square posts behind the board, banded black and yellow from the ground to its top.
    for sx in (-1, 1):
        x, y = sx * N['POST_GAP'] / 2, t / 2 + p / 2
        k, z0 = 0, -0.2
        while z0 < z + h:
            z1 = min(z + h, z0 + N['BAND'])
            b.box('paint_yellow' if k % 2 else 'paint_black', (x, y, z0), (p, p, z1 - z0))
            z0, k = z1, k + 1
    # The board, its back grey steel, its face the notice inside a white rim.
    b.box('paint_white', (0, 0, z), (w, t, h))
    b.box('steel', (0, t / 2 + 0.003, z + 0.02), (w - 0.04, 0.006, h - 0.04))
    r = N['RIM']
    b.face(-(t / 2 + 0.006), -w / 2 + r, w / 2 - r, z + r, z + h - r, -1, 'notice')
    KIT['pieces']['notice-board'] = {'kind': 'board', 'height': z + h, 'board': [w, h]}
    return b

def track_board(name, z):
    T = L['TRACK_BOARD']
    b = Build()
    s, t = T['BOARD'], T['BOARD_T']
    # A round steel post behind the board, the board's back steel, its face the atlas's tile.
    b.cyl('steel', 0, t / 2 + T['POST_D'] / 2, 0, z + s, T['POST_D'] / 2)
    b.box('steel', (0, 0, z), (s, t, s))
    b.face(-(t / 2 + 0.004), -s / 2, s / 2, z, z + s, -1, 'board')
    KIT['pieces'][name] = {'kind': 'board', 'height': z + s, 'board': [s, s]}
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

pieces = [('km-post', km_post), ('half-post', half_post), ('warning-board', warning_board), ('notice-board', notice_board),
          ('track-board', lambda: track_board('track-board', L['TRACK_BOARD']['BOARD_Z'])),
          ('stop-board', lambda: track_board('stop-board', L['TRACK_BOARD']['STOP_Z']))]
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
    x += 2.0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old.update({k: v for k, v in KIT.items() if k != 'pieces'})
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
