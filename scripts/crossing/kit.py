# Our own level crossing kit (#127), built in Blender from the measurements in
# layout.json: what stands at a manned, gated crossing north of Virar. No
# drawing or model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Every piece is built in its own frame: Blender x, y, z up. glTF turns it
# Y-up: three.js (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material):
#   lc-road    a unit slab of asphalt, its top at z = 0 (the rail heads' top),
#              with a skirt below; the sim stretches it over the crossing
#   lc-ramp    the road down to the ground beyond the slab: a unit wedge
#   lc-panel   one track's panels: x across the track, centred on it; y along
#              the rails, one metre, which the sim stretches to the road's width;
#              concrete outside and between the rails, a check rail inside each
#   lc-post    a barrier's pedestal, its boom's pivot at (0, 0, PIVOT_Z), the
#              boom reaching +x, the counterweight housing behind
#   lc-boom    the boom, from its pivot at the origin along +x, LENGTH long:
#              the sim stretches it to the road and turns it up about y
#   lc-lights  two red lamps on a backboard on a post, facing +x (material
#              `lc_lamp`, which the sim flashes)
#   lc-sign    the warning triangle on its post, facing +x
#   lc-lodge   the gateman's lodge, its door and window facing +x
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

R, P, B, LI, S, LO, PL = L['ROAD'], L['PANEL'], L['BARRIER'], L['LIGHTS'], L['SIGN'], L['LODGE'], L['PLACE']
mat('lc_asphalt', R['COLOUR'], 0.95)
mat('lc_concrete', P['COLOUR'], 0.9)
mat('lc_steel', '6b6e70', 0.45, 0.7)
mat('lc_dark', '17191b', 0.8)
mat('lc_red', 'c8261e', 0.5)
mat('lc_white', 'eeebe3', 0.5)
mat('lc_yellow', 'f0c419', 0.55)
mat('lc_black', '1a1a1a', 0.6)
mat('lc_lamp', 'ff2a14', 0.4, 0.0, 2.0)  # the sim flashes it per instance
mat('lc_wall', LO['WALL'], 0.85)
mat('lc_dado', LO['DADO'], 0.8)
mat('lc_roof', '8f969a', 0.55, 0.3)
TWO_SIDED = ('lc_white', 'lc_red', 'lc_black', 'lc_roof')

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

    def tube_x(self, m, x0, x1, y, z, r, seg=10):
        """A round tube along x."""
        bm = self.get(m)
        ring = lambda x: [bm.verts.new((x, y + r * math.cos(2 * math.pi * k / seg), z + r * math.sin(2 * math.pi * k / seg))) for k in range(seg)]
        a, b = ring(x0), ring(x1)
        bm.faces.new(a); bm.faces.new(b[::-1])
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((a[i], a[j], b[j], b[i]))

    def disc_x(self, m, x, y, z, r, seg=16):
        """A flat disc facing +x."""
        bm = self.get(m)
        bm.faces.new([bm.verts.new((x, y + r * math.cos(2 * math.pi * k / seg), z + r * math.sin(2 * math.pi * k / seg))) for k in range(seg)])

    def tri_x(self, m, x, pts):
        """A flat polygon facing +x, from (y, z) points anticlockwise seen from +x."""
        bm = self.get(m)
        bm.faces.new([bm.verts.new((x, y, z)) for y, z in pts])

    def write(self, name):
        objs = []
        for m, bm in self.bm.items():
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            if m not in TWO_SIDED:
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

def road():
    b = Build()
    b.box('lc_asphalt', (-0.5, -0.5, -R['SKIRT']), (0.5, 0.5, -0.008))
    return b

def ramp():
    """The road down from the crossing: a unit wedge, its top from z = 0 at y = 0 down to z = -1 at
    y = 1, x across. The sim stretches it to the road's width, its drop to the ground and a length."""
    b = Build()
    bm = b.get('lc_asphalt')
    v = [bm.verts.new(p) for p in ((-0.5, 0, -0.008), (0.5, 0, -0.008), (0.5, 1, -1), (-0.5, 1, -1), (-0.5, 0, -1.3), (0.5, 0, -1.3), (0.5, 1, -1.3), (-0.5, 1, -1.3))]
    for f in ((0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
        bm.faces.new([v[i] for i in f])
    return b

def panel():
    b = Build()
    g = L['GAUGE'] / 2
    head = 0.036  # half the rail head's width
    fw, cw, out = P['FLANGEWAY'], P['CHECK_W'], P['OUT']
    top = -0.006
    depth = -0.25
    # Outside each rail, then between the check rails.
    for s in (-1, 1):
        b.box('lc_concrete', (min(s * (g + head + 0.005), s * (g + head + out)), -0.5, depth), (max(s * (g + head + 0.005), s * (g + head + out)), 0.5, top))
        # The check rail inside the running rail, a flangeway between.
        x0, x1 = s * (g - fw), s * (g - fw - cw)
        b.box('lc_steel', (min(x0, x1), -0.5, depth), (max(x0, x1), 0.5, top - 0.004))
        b.box('lc_dark', (min(s * g, s * (g - fw)), -0.5, depth), (max(s * g, s * (g - fw)), 0.5, -0.06))
    inner = g - fw - cw
    b.box('lc_concrete', (-inner, -0.5, depth), (inner, 0.5, top))
    return b

def post():
    b = Build()
    w, h, z = B['POST_W'] / 2, B['POST_H'], B['PIVOT_Z']
    b.box('lc_concrete', (-w - 0.15, -w - 0.15, -0.4), (w + 0.15, w + 0.15, 0.08))
    b.box('lc_steel', (-w, -w, 0.08), (w, w, h))
    b.box('lc_yellow', (-w - 0.005, -w - 0.005, 0.08), (w + 0.005, w + 0.005, 0.38))
    # The counterweight behind the pivot, and the pivot's hub.
    b.box('lc_steel', (-B['WEIGHT_L'], -0.12, z - 0.18), (-w, 0.12, z + 0.18))
    b.tube_x('lc_dark', -w - 0.02, w + 0.02, 0, z, 0.09)
    return b

def boom():
    b = Build()
    r = B['BOOM_D'] / 2
    n = int(round(B['LENGTH'] / B['BAND']))
    for k in range(n):
        b.tube_x('lc_red' if k % 2 == 0 else 'lc_white', k * B['BAND'], (k + 1) * B['BAND'], 0, 0, r)
    # A skirt of hanging rods along the outer half, as many gates have.
    for k in range(n // 2, n * 2):
        x = (k + 0.5) * B['BAND'] / 2
        if x > B['LENGTH'] - 0.1:
            break
        b.box('lc_white', (x - 0.012, -0.012, -B['SKIRT_H']), (x + 0.012, 0.012, -r))
    b.box('lc_white', (B['LENGTH'] * 0.5, -0.01, -B['SKIRT_H'] - 0.03), (B['LENGTH'] - 0.1, 0.01, -B['SKIRT_H']))
    # The reflector disc at the middle, both ways, and a red lamp on top.
    b.box('lc_red', (B['LENGTH'] * 0.5 - 0.2, -0.015, -0.2), (B['LENGTH'] * 0.5 + 0.2, 0.015, 0.2))
    b.box('lc_lamp', (B['LENGTH'] * 0.5 - 0.06, -0.06, r), (B['LENGTH'] * 0.5 + 0.06, 0.06, r + 0.1))
    return b

def lights():
    b = Build()
    h, d, a = LI['POST_H'], LI['LAMP_D'], LI['APART']
    b.box('lc_black', (-0.05, -0.05, 0), (0.05, 0.05, h + 0.25))
    for z in (0.4, 0.8):
        b.box('lc_white', (-0.051, -0.051, z), (0.051, 0.051, z + 0.2))
    b.box('lc_black', (0.05, -a / 2 - d * 0.8, h - d * 0.8), (0.08, a / 2 + d * 0.8, h + d * 0.8))
    for y in (-a / 2, a / 2):
        b.disc_x('lc_lamp', 0.09, y, h, d / 2)
        # Its hood over it.
        b.box('lc_black', (0.08, y - d / 2 - 0.02, h + d / 2), (0.26, y + d / 2 + 0.02, h + d / 2 + 0.02))
    return b

def sign():
    b = Build()
    s, bo, z0 = S['SIDE'], S['BORDER'], S['BOTTOM']
    b.box('lc_steel', (-0.04, -0.04, 0), (0.0, 0.04, z0 + s * 0.8))
    hgt = s * math.sqrt(3) / 2
    outer = [(-s / 2, z0), (s / 2, z0), (0, z0 + hgt)]
    k = 1 - 2 * bo * math.sqrt(3) / s
    cz = z0 + hgt / 3
    inner = [(y * k, cz + (z - cz) * k) for y, z in outer]
    b.tri_x('lc_red', 0.004, outer)
    b.tri_x('lc_white', 0.008, inner)
    b.tri_x('lc_red', -0.004, outer[::-1])
    # The gate, drawn: two posts and three bars across.
    gy, gz = s * 0.18, cz - 0.03
    for y in (-gy, gy):
        b.box('lc_black', (0.009, y - 0.018, gz - 0.12), (0.011, y + 0.018, gz + 0.14))
    for dz in (-0.06, 0.02, 0.1):
        b.box('lc_black', (0.009, -gy, gz + dz - 0.012), (0.011, gy, gz + dz + 0.012))
    return b

def lodge():
    b = Build()
    l, d, h = LO['L'] / 2, LO['D'] / 2, LO['H']
    b.box('lc_concrete', (-d - 0.2, -l - 0.2, -0.5), (d + 0.2, l + 0.2, 0.25))
    b.box('lc_dado', (-d, -l, 0.25), (d, l, 1.0))
    b.box('lc_wall', (-d, -l, 1.0), (d, l, h))
    b.box('lc_dark', (d - 0.005, -l + 0.4, 0.25), (d + 0.01, -l + 1.2, 2.2))         # the door
    b.box('lc_dark', (d - 0.005, 0.2, 1.1), (d + 0.01, l - 0.4, 1.8))                # the window
    for j in range(1, 5):
        y = 0.2 + j * (l - 0.6) / 5
        b.box('lc_steel', (d + 0.01, y - 0.008, 1.1), (d + 0.02, y + 0.008, 1.8))
    # The roof slopes down toward the back, overhanging.
    bm = b.get('lc_roof')
    corners = ((d + 0.45, -l - 0.3, h + 0.35), (d + 0.45, l + 0.3, h + 0.35), (-d - 0.3, l + 0.3, h), (-d - 0.3, -l - 0.3, h))
    bm.faces.new([bm.verts.new(p) for p in corners])
    bm.faces.new([bm.verts.new(p) for p in corners[::-1]])
    b.box('lc_wall', (-d, -l, h), (d, l, h + 0.02))
    # A gable infill under the slope at each end.
    for y in (-l, l):
        bm2 = b.get('lc_wall')
        t = [bm2.verts.new(p) for p in ((d, y, h), (-d, y, h), (d, y, h + 0.3))]
        bm2.faces.new(t)
    return b

PIECES = [('lc-road', road), ('lc-ramp', ramp), ('lc-panel', panel), ('lc-post', post), ('lc-boom', boom), ('lc-lights', lights), ('lc-sign', sign), ('lc-lodge', lodge)]

# ---------------------------------------------------------------- write

def camera_on(objs, view):
    lo = Vector([min((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    hi = Vector([max((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    lo.z = max(lo.z, -0.3)
    mid, size = (lo + hi) / 2, max(hi - lo)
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
    scene.render.image_settings.file_format = 'JPEG'
    ground = bpy.data.objects.get('ground')
    if not ground:
        me = bpy.data.meshes.new('ground')
        gb = bmesh.new()
        bmesh.ops.create_grid(gb, x_segments=1, y_segments=1, size=1)
        gb.to_mesh(me)
        ground = bpy.data.objects.new('ground', me)
        me.materials.append(mat('ground', '8f8a84', 0.9))
    if ground.name not in scene.collection.objects:
        scene.collection.objects.link(ground)
    ground.location = (mid.x, mid.y, -0.31)
    ground.scale = (size * 3, size * 3, 1)

def render(name, objs, view=(1.2, -1.0, 0.6)):
    camera_on(objs, view)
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
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_materials='EXPORT')
    print('PIECE', name, 'TRIS', sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons))
    render(name, objs)

only = argv[2:] if len(argv) > 2 else None
for name, make in PIECES:
    if not only or name in only:
        export(name, make())

# A crossing put together, to open and look around: a road across two tracks,
# a barrier down on one side and up on the other, lights, signs and the lodge.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
everything = []
def put(make, loc, rot=0.0, scale=(1, 1, 1), tilt=0.0):
    objs = make().write('x')
    for o in objs:
        o.scale = scale
        o.rotation_euler = (0, -tilt, rot)
        o.location = loc
    everything.extend(objs)
W = PL['ROAD_W']
tracks = (-2.4, 2.4)
put(road, (0, 0, 0), 0, (W, 2 * 2.4 + 2 * (L['GAUGE'] / 2 + P['OUT']) + 2 * PL['BARRIER_OUT'], 1))
for y in tracks:
    put(panel, (0, y, 0), math.pi / 2, (1, W, 1))
edge = 2.4 + L['GAUGE'] / 2 + PL['BARRIER_OUT']
for s, up in ((-1, 0.0), (1, math.radians(80))):
    px = s * (W / 2 + 0.4)
    put(post, (px, s * edge, 0), 0 if s < 0 else math.pi)
    put(boom, (px, s * edge, B['PIVOT_Z']), 0 if s < 0 else math.pi, (W / B['LENGTH'] + 0.05, 1, 1), up)
    put(lights, (px, s * (edge + 1.0), 0), -s * math.pi / 2)
    put(sign, (px, s * (edge + 8), 0), -s * math.pi / 2)
put(lodge, (W / 2 + 3 + LO['D'] / 2, -edge - 3, 0), math.pi)
for o in everything:
    bpy.context.view_layer.update()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
render('crossing', everything, (1.0, -0.8, 0.55))

kit = {
    '_': 'Written by pnpm bake:crossing from scripts/crossing/layout.json: what the sim lays a level crossing out by.',
    'gauge': L['GAUGE'],
    'rampGrade': R['RAMP_GRADE'],
    'panelHalf': L['GAUGE'] / 2 + 0.036 + P['OUT'],
    'boom': {'length': B['LENGTH'], 'pivot': B['PIVOT_Z']},
    'post': {'w': B['POST_W']},
    'lodge': {'l': LO['L'], 'd': LO['D']},
    'place': {k: v for k, v in PL.items() if not k.startswith('_')},
}
for d in (SIM, OUT):
    json.dump(kit, open(os.path.join(d, 'kit.json'), 'w'), indent=1)
