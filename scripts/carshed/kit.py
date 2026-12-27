# Our own EMU car shed kit (#128), built in Blender from the measurements in
# layout.json: the shed's roof bays and walls, its floor, inspection pits, rails
# for the roads we lay through it, a washing plant and the shed's office. No
# drawing or model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Every piece is built in its own frame: Blender x across the roads, y along
# them, z up from the rail foot. glTF turns it Y-up: three.js (x, y, z) =
# Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material):
#   shed-roof    one bay of roof, BAY along (y from 0), SPAN across (x centred):
#                the sim repeats and stretches it
#   shed-truss   the truss across a span at a bay's end, SPAN across
#   shed-column  a column, its foot at the origin
#   shed-wall    a long side's wall for one bay, in the plane x = 0, facing +x
#   shed-floor   a unit slab, its top at z = 0, stretched over the shed
#   shed-pit     a road's pit and walkways, one metre along (y centred)
#   shed-rails   a road's rails on their plinth, one metre along (y centred)
#   wash-plant   the washing plant over a road, centred on it
#   yard-office  the shed's office, its front facing +x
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

B, W, F, P, R, WA, O, PL = L['BAY'], L['WALL'], L['FLOOR'], L['PIT'], L['RAILS'], L['WASH'], L['OFFICE'], L['PLACE']
mat('cs_steel', '5f7a8a', 0.5, 0.5)
mat('cs_truss', '6b7378', 0.5, 0.6)
mat('cs_roof', W['SHEET'], 0.55, 0.3)
mat('cs_light', 'cfe3ea', 0.2)
mat('cs_brick', W['BRICK'], 0.9)
mat('cs_sheet', W['SHEET'], 0.55, 0.3)
mat('cs_concrete', F['COLOUR'], 0.9)
mat('cs_pit', '2a2a28', 0.95)
mat('cs_rail', '6e6a66', 0.4, 0.8)
mat('cs_yellow', 'f0c419', 0.6)
mat('cs_brush', '2d63b0', 0.8)
mat('cs_wall', O['WALL'], 0.85)
mat('cs_band', O['BAND'], 0.8)
mat('cs_dark', '17191b', 0.6)
TWO_SIDED = ('cs_roof', 'cs_light', 'cs_sheet')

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

def column():
    b = Build()
    c = B['COLUMN'] / 2
    b.box('cs_steel', (-c, -c, -0.3), (c, c, B['EAVES']))
    b.box('cs_concrete', (-c - 0.2, -c - 0.2, -0.3), (c + 0.2, c + 0.2, 0.15))
    return b

def truss():
    b = Build()
    s, e, r = B['SPAN'] / 2, B['EAVES'], B['RISE']
    # The truss across: a bottom chord, two rafters, and verticals.
    t = B['TRUSS']
    b.box('cs_truss', (-s, -0.08, e - t), (s, 0.08, e - t + 0.12))
    bm = b.get('cs_truss')
    for sgn in (-1, 1):
        x0, x1 = sgn * s, 0
        for k in range(7):
            x = x0 + (x1 - x0) * k / 6
            z = e + r * k / 6
            b.box('cs_truss', (x - 0.05, -0.05, e - t), (x + 0.05, 0.05, z))
        # The rafter, a slab along the slope.
        v = [bm.verts.new(p) for p in ((x0, -0.1, e), (0, -0.1, e + r), (0, 0.1, e + r), (x0, 0.1, e), (x0, -0.1, e + 0.25), (0, -0.1, e + r + 0.25), (0, 0.1, e + r + 0.25), (x0, 0.1, e + 0.25))]
        for f in ((0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
            bm.faces.new([v[i] for i in f])
    return b

def roof():
    b = Build()
    s, l, e, r = B['SPAN'] / 2, B['BAY'], B['EAVES'], B['RISE']
    # Purlins along the bay, then the sheets on them; a glazed strip either side of the ridge.
    lt = B['LIGHT'] / s
    for sgn in (-1, 1):
        for k in range(1, 5):
            f = k / 5
            b.box('cs_truss', (sgn * s * (1 - f) - 0.05, 0, e + r * f + 0.25), (sgn * s * (1 - f) + 0.05, l, e + r * f + 0.37))
        pts = lambda f0, f1: [(sgn * s * (1 - f0), 0, e + r * f0 + 0.38), (sgn * s * (1 - f1), 0, e + r * f1 + 0.38), (sgn * s * (1 - f1), l, e + r * f1 + 0.38), (sgn * s * (1 - f0), l, e + r * f0 + 0.38)]
        for m, (f0, f1) in (('cs_roof', (-0.04, 1 - lt)), ('cs_light', (1 - lt, 1.0))):
            q = pts(f0, f1)
            for corners in (q, q[::-1]):
                bm2 = b.get(m)
                bm2.faces.new([bm2.verts.new(p) for p in corners])
    return b

def wall():
    b = Build()
    l, e = B['BAY'], B['EAVES']
    b.box('cs_brick', (-0.12, 0, -0.3), (0.12, l, W['DADO']))
    bm = b.get('cs_sheet')
    for x in (0.03, -0.03):
        q = [(x, 0, W['SILL']), (x, l, W['SILL']), (x, l, e + 0.3), (x, 0, e + 0.3)]
        bm.faces.new([bm.verts.new(p) for p in (q if x > 0 else q[::-1])])
    # The rails of the sheet's frame.
    b.box('cs_steel', (-0.06, 0, W['SILL'] - 0.15), (0.06, l, W['SILL']))
    return b

def floor():
    b = Build()
    b.box('cs_concrete', (-0.5, -0.5, -0.6), (0.5, 0.5, 0))
    return b

def pit():
    b = Build()
    g, w = L['GAUGE'] / 2, P['W'] / 2
    # The pit's dark mouth between the rails, a yellow edge each side, walkways beyond the rails.
    # Its mouth stands a little proud of the floor, so it reads over a floor that steps a few centimetres from bay to bay.
    b.box('cs_pit', (-w, -0.5, -P['DEPTH']), (w, 0.5, 0.03))
    for s in (-1, 1):
        b.box('cs_yellow', (min(s * w, s * (w + 0.08)), -0.5, -0.1), (max(s * w, s * (w + 0.08)), 0.5, 0.036))
    return b

def rails():
    b = Build()
    g = L['GAUGE'] / 2 + 0.036
    for s in (-1, 1):
        x = s * g
        b.box('cs_concrete', (x - 0.25, -0.5, -0.3), (x + 0.25, 0.5, 0.0))
        b.box('cs_rail', (x - R['FOOT'] / 2, -0.5, 0), (x + R['FOOT'] / 2, 0.5, 0.02))
        b.box('cs_rail', (x - 0.009, -0.5, 0.02), (x + 0.009, 0.5, R['HEIGHT'] - 0.035))
        b.box('cs_rail', (x - R['HEAD'] / 2, -0.5, R['HEIGHT'] - 0.035), (x + R['HEAD'] / 2, 0.5, R['HEIGHT']))
    return b

def wash():
    b = Build()
    l, w, h = WA['L'] / 2, WA['W'] / 2, WA['H']
    for y in (-l, l):
        for x in (-w, w):
            b.box('cs_steel', (x - 0.15, y - 0.15, -0.3), (x + 0.15, y + 0.15, h))
        b.box('cs_steel', (-w - 0.15, y - 0.15, h - 0.3), (w + 0.15, y + 0.15, h))
    for x in (-w, w):
        b.box('cs_steel', (x - 0.1, -l, h - 0.25), (x + 0.1, l, h - 0.05))
    # Upright brushes either side, the spray bars across.
    for y in (-l * 0.45, l * 0.15):
        for s in (-1, 1):
            x = s * (w - 0.7)
            bm = b.get('cs_brush')
            seg = 10
            rr = WA['BRUSH_D'] / 2
            ring = lambda z: [bm.verts.new((x + rr * math.cos(2 * math.pi * k / seg), y + rr * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)]
            a0, a1 = ring(0.4), ring(h - 1.2)
            bm.faces.new(a0[::-1]); bm.faces.new(a1)
            for i in range(seg):
                j = (i + 1) % seg
                bm.faces.new((a0[i], a0[j], a1[j], a1[i]))
            b.box('cs_steel', (x - 0.06, y - 0.06, h - 1.2), (x + 0.06, y + 0.06, h - 0.25))
    b.box('cs_yellow', (-w, l * 0.7 - 0.05, h - 1.6), (w, l * 0.7 + 0.05, h - 1.5))
    for x in (-w + 0.1, w - 0.1):
        b.box('cs_yellow', (x - 0.05, l * 0.7 - 0.05, 0.6), (x + 0.05, l * 0.7 + 0.05, h - 1.5))
    return b

def office():
    b = Build()
    l, d, h = O['L'] / 2, O['D'] / 2, O['H']
    b.box('cs_concrete', (-d - 0.3, -l - 0.3, -0.6), (d + 0.3, l + 0.3, 0.3))
    b.box('cs_wall', (-d, -l, 0.3), (d, l, h))
    b.box('cs_band', (-d - 0.02, -l - 0.02, h / 2 - 0.2), (d + 0.02, l + 0.02, h / 2 + 0.2))
    b.box('cs_band', (-d - 0.15, -l - 0.15, h), (d + 0.15, l + 0.15, h + 0.3))
    for z0 in (1.2, h / 2 + 0.8):
        for k in range(6):
            y = -l + (k + 0.5) * 2 * l / 6
            for x in (d, -d):
                s = 1 if x > 0 else -1
                b.box('cs_dark', (x - s * 0.01 if s > 0 else x - 0.01, y - 0.7, z0), (x + 0.01, y + 0.7, z0 + 1.3))
    b.box('cs_dark', (d - 0.01, -0.8, 0.3), (d + 0.02, 0.8, 2.6))
    return b

PIECES = [('shed-roof', roof), ('shed-truss', truss), ('shed-column', column), ('shed-wall', wall), ('shed-floor', floor), ('shed-pit', pit), ('shed-rails', rails), ('wash-plant', wash), ('yard-office', office)]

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

# A shed put together, to open and look around: three spans by six bays, walls
# along its sides, two roads with pits through it, the wash plant and office.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
everything = []
def put(make, loc, rot=0.0, scale=(1, 1, 1)):
    objs = make().write('x')
    for o in objs:
        o.scale = scale
        o.rotation_euler = (0, 0, rot)
        o.location = loc
    everything.extend(objs)
spans, bays = 3, 6
width, length = spans * B['SPAN'], bays * B['BAY']
put(floor, (0, length / 2, 0), 0, (width, length, 1))
for i in range(spans):
    for j in range(bays):
        put(roof, (-width / 2 + (i + 0.5) * B['SPAN'], j * B['BAY'], 0))
    for j in range(bays + 1):
        put(truss, (-width / 2 + (i + 0.5) * B['SPAN'], j * B['BAY'], 0))
for i in range(spans + 1):
    for j in range(bays + 1):
        put(column, (-width / 2 + i * B['SPAN'], j * B['BAY'], 0))
for j in range(bays):
    put(wall, (-width / 2, j * B['BAY'], 0), math.pi, (1, -1, 1))
    put(wall, (width / 2, j * B['BAY'], 0))
for x in (-B['SPAN'] / 4 - B['SPAN'], -B['SPAN'] / 4, B['SPAN'] / 4, B['SPAN'] / 4 + B['SPAN']):
    put(pit, (x, length / 2, 0), 0, (1, length, 1))
    put(rails, (x, length / 2, 0), 0, (1, length + 30, 1))
put(wash, (-B['SPAN'] / 4, length + PL['WASH_OUT'], 0))
put(office, (width / 2 + PL['OFFICE_OFF'] + O['D'] / 2, length / 2, 0), math.pi)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
render('shed', everything, (1.1, -0.9, 0.6))

kit = {
    '_': 'Written by pnpm bake:carshed from scripts/carshed/layout.json: what the sim lays a car shed out by.',
    'bay': {'bay': B['BAY'], 'span': B['SPAN'], 'eaves': B['EAVES'], 'column': B['COLUMN']},
    'floorDrop': F['DROP'],
    'railHeight': R['HEIGHT'],
    'wash': {'l': WA['L'], 'w': WA['W']},
    'office': {'l': O['L'], 'd': O['D']},
    'place': {k: v for k, v in PL.items() if not k.startswith('_')},
}
for d in (SIM, OUT):
    json.dump(kit, open(os.path.join(d, 'kit.json'), 'w'), indent=1)
