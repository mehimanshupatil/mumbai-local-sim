# Our own roof tops (#116), built in Blender from layout.json: a black ribbed plastic water
# tank, a stair-head room and a tower's lift machine room with the overhead tank on it, read
# off reference photos of Mumbai's roofs; nothing copied from a model or photo.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each is one mesh coloured by vertex (`Col`, which Blender's glTF exporter writes as COLOR_1).
# Its UV's u says what a face is: 0 paint, 1 a wall the sim tints with its building's colour.
# Standing on the roof at z 0, its middle at the origin, the door facing +x.
#
# Writes <out>/rooftops.jpg and kit.blend, and the GLBs and kit.json in <sim>.
import bpy, bmesh, json, math, os, sys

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
PAINT, TINT = 0.0, 1.0

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

def material():
    m = bpy.data.materials.get('roof')
    if m:
        return m
    m = bpy.data.materials.new('roof')
    m.use_nodes = True
    t = m.node_tree
    bsdf = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    attr = t.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Col'
    t.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.8
    return m

class Mesh:
    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')
        self.col = self.bm.loops.layers.color.new('Col')

    def face(self, pts, colour, uv=PAINT, normal=None):
        if normal is not None:
            a, b, c = pts[0], pts[1], pts[2]
            e1 = [b[i] - a[i] for i in range(3)]
            e2 = [c[i] - a[i] for i in range(3)]
            n = (e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0])
            if sum(n[i] * normal[i] for i in range(3)) < 0:
                pts = pts[::-1]
        f = self.bm.faces.new([self.bm.verts.new(p) for p in pts])
        for loop in f.loops:
            loop[self.uv].uv = (uv, 0.0)
            loop[self.col] = srgb(colour)

    def box(self, x0, x1, y0, y1, z0, z1, colour, uv=PAINT, skip=()):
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

    def ring(self, z0, z1, r0, r1, seg, colour):
        """The side of an upright frustum on the z axis."""
        for k in range(seg):
            a0, a1 = 2 * math.pi * k / seg, 2 * math.pi * (k + 1) / seg
            am = (a0 + a1) / 2
            self.face([(r0 * math.cos(a0), r0 * math.sin(a0), z0), (r0 * math.cos(a1), r0 * math.sin(a1), z0),
                       (r1 * math.cos(a1), r1 * math.sin(a1), z1), (r1 * math.cos(a0), r1 * math.sin(a0), z1)],
                      colour, PAINT, (math.cos(am), math.sin(am), 0.3 if r1 < r0 else 0))

    def obj(self, name):
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        for p in me.polygons:
            p.use_smooth = False
        o = bpy.data.objects.new(name, me)
        o.data.materials.append(material())
        scene.collection.objects.link(o)
        return o

def build_tank(name):
    """A black plastic tank on a low stand: ribbed body, domed lid, a cap on top."""
    T = L['TANK']; m = Mesh()
    r, seg, z0 = T['D'] / 2, T['SEG'], T['STAND']
    m.box(-r * 0.8, r * 0.8, -r * 0.8, r * 0.8, 0, z0, C['stand'], skip=('-z', '+z'))
    cuts = [0.0]
    for h in T['RIBS']:
        cuts += [h - 0.04, h + 0.04]
    cuts.append(T['H'])
    for i in range(len(cuts) - 1):
        rib = i % 2 == 1
        rr = r + (T['RIB'] if rib else 0)
        m.ring(z0 + cuts[i], z0 + cuts[i + 1], rr, rr, seg, C['rib'] if rib else C['tank'])
    top = z0 + T['H']
    m.ring(top, top + T['LID'] * 0.7, r, r * 0.45, seg, C['lid'])
    m.ring(top + T['LID'] * 0.7, top + T['LID'], r * 0.45, r * 0.3, seg, C['lid'])
    m.face([(r * 0.3 * math.cos(2 * math.pi * k / seg), r * 0.3 * math.sin(2 * math.pi * k / seg), top + T['LID']) for k in range(seg)], C['lid'], PAINT, (0, 0, 1))
    return m.obj(name)

def build_stair(name):
    """The stair head: plastered walls (tinted), a slab roof overhanging them, a door, a small window."""
    S = L['STAIR']; m = Mesh()
    x, y, h = S['X'] / 2, S['Y'] / 2, S['H']
    m.box(-x, x, -y, y, 0, h, C['wall'], TINT, skip=('-z', '+z'))
    o = S['OVER']
    m.box(-x - o, x + o, -y - o, y + o, h, h + S['SLAB'], C['slab'])
    dw, dh = S['DOOR']
    m.face([(x + 0.01, -dw / 2, 0), (x + 0.01, dw / 2, 0), (x + 0.01, dw / 2, dh), (x + 0.01, -dw / 2, dh)], C['door'], PAINT, (1, 0, 0))
    m.face([(-x - 0.01, -0.35, 1.5), (-x - 0.01, 0.35, 1.5), (-x - 0.01, 0.35, 2.0), (-x - 0.01, -0.35, 2.0)], C['window'], PAINT, (-1, 0, 0))
    return m.obj(name)

def build_tower(name):
    """A tower's roof: the lift machine room (tinted, with its door), and on short legs above it the overhead concrete tank."""
    T = L['TOWER']; m = Mesh()
    x, y, h = T['X'] / 2, T['Y'] / 2, T['H']
    m.box(-x, x, -y, y, 0, h, C['wall'], TINT, skip=('-z',))
    m.face([(x + 0.01, -0.5, 0), (x + 0.01, 0.5, 0), (x + 0.01, 0.5, 2.1), (x + 0.01, -0.5, 2.1)], C['door'], PAINT, (1, 0, 0))
    tx, ty, th = T['TANK']
    z0 = h + T['LEGS']
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.box(sx * (x - 0.15) - 0.15, sx * (x - 0.15) + 0.15, sy * (y - 0.15) - 0.15, sy * (y - 0.15) + 0.15, h, z0, C['tankcrete'], skip=('-z', '+z'))
    m.box(-tx / 2, tx / 2, -ty / 2, ty / 2, z0, z0 + th, C['tankcrete'])
    return m.obj(name)

def export(o, path):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_normals=True,
                              export_image_format='NONE', export_vertex_color='MATERIAL', export_apply=True)

BUILDS = {'tank': build_tank, 'stair-head': build_stair, 'tower-head': build_tower}
info, row = {}, 0.0
for name, make in BUILDS.items():
    o = make(name)
    if not ONLY or name in ONLY:
        export(o, os.path.join(SIM, name + '.glb'))
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    d = o.dimensions
    info[name] = {'x': round(d.x, 3), 'y': round(d.y, 3), 'height': round(d.z, 3), 'tris': tris}
    print('ROOF', name, tris)
    o.location.y = row
    row += d.y + 2.0
json.dump({'_': 'Written by scripts/rooftops/kit.py (pnpm bake:rooftops).', 'pieces': info}, open(os.path.join(SIM, 'kit.json'), 'w'), indent=2)

# A render of them on a roof, under the sky.
scene.render.engine = 'CYCLES'
scene.cycles.samples = L['SAMPLES']
scene.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
bg.inputs['Color'].default_value = (0.75, 0.82, 0.95, 1)
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3
sun.rotation_euler = (math.radians(40), 0, math.radians(-30))
scene.collection.objects.link(sun)
bpy.ops.mesh.primitive_plane_add(size=60, location=(0, row / 2, 0))
ground = bpy.data.materials.new('ground')
ground.use_nodes = True
next(n for n in ground.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = srgb('9a958b')
bpy.context.object.data.materials.append(ground)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
cam.data.lens = 30
cam.location = (14, row / 2 - 4, 7)
cam.rotation_euler = (math.radians(68), 0, math.radians(110))
scene.camera = cam
scene.render.resolution_x, scene.render.resolution_y = 1600, 800
scene.render.image_settings.file_format = 'JPEG'
scene.render.filepath = os.path.join(OUT, 'rooftops.jpg')
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
