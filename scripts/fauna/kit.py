# Our own birds (#197), built in Blender: a house crow, a rock dove and a black kite, low
# enough in triangles to be drawn by the hundred, shaped from their common look and the
# measurements in layout.json, not copied from any model or photo.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [bird ...]
#
# Each bird is a lofted body, a head, a beak, a tail fan and two wings laid out flat, all one
# mesh coloured by vertex (`Col`; Blender's glTF exporter writes it as COLOR_1, after a white COLOR_0 of its own). Its UV's u says how far out along a wing a vertex is (0 on
# the body, 1 at the tip): the sim's shader flaps and folds the wings by it. Facing +x, up +z,
# wings along y, its feet at the origin, so a perched bird's origin sits on the wire.
#
# Writes <out>/<bird>.glb, birds.jpg and kit.blend, and <sim>/<bird>.glb and kit.json.
import bpy, bmesh, json, math, os, shutil, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
ONLY = argv[2:]
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
BIRDS = {k: v for k, v in L['BIRDS'].items() if not k.startswith('_')}
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)
scene = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

def material():
    m = bpy.data.materials.get('bird')
    if m:
        return m
    m = bpy.data.materials.new('bird')
    m.use_nodes = True
    t = m.node_tree
    bsdf = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    attr = t.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Col'
    t.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.8
    return m

def build(name, b):
    C = b['colours']
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    col = bm.loops.layers.color.new('Col')
    Lh, r, z0 = b['length'], b['body'], b['perch']
    shoulder = r * 0.8
    half = b['span'] / 2

    def face(vs, colour, wing=False):
        f = bm.faces.new(vs)
        for loop in f.loops:
            co = loop.vert.co
            loop[uvl].uv = (max(0.0, (abs(co.y) - shoulder) / (half - shoulder)) if wing else 0.0, 0.0)
            loop[col] = srgb(colour)
        return f

    # The body: rings along x, tail root to neck, a little deeper than wide.
    sides = 6
    stations = [(-0.30, 0.45), (-0.15, 0.9), (0.0, 1.0), (0.14, 0.85), (0.24, 0.6)]
    rings = []
    for sx, k in stations:
        ring = []
        for i in range(sides):
            a = 2 * math.pi * i / sides
            ring.append(bm.verts.new((sx * Lh, math.cos(a) * r * k * 0.85, z0 + math.sin(a) * r * k)))
        rings.append(ring)
    for j in range(len(rings) - 1):
        for i in range(sides):
            a, bb = rings[j][i], rings[j][(i + 1) % sides]
            c, d = rings[j + 1][(i + 1) % sides], rings[j + 1][i]
            # The upper front of the body is the nape's colour, its back and belly the body's.
            top = math.sin(2 * math.pi * (i + 0.5) / sides) > 0
            face([a, bb, c, d], C['nape'] if j >= 2 and not top else C['body'])
    back = bm.verts.new((-0.33 * Lh, 0, z0))
    for i in range(sides):
        face([rings[0][(i + 1) % sides], rings[0][i], back], C['body'])
    # The head: a small closed loft above the neck.
    hx, hz, hr = 0.3 * Lh, z0 + r * 0.55, b['head']
    hrings = []
    for sx, k in ((-0.9, 0.5), (-0.4, 1.0), (0.4, 0.95), (0.9, 0.45)):
        hrings.append([bm.verts.new((hx + sx * hr, math.cos(2 * math.pi * i / sides) * hr * k * 0.9, hz + math.sin(2 * math.pi * i / sides) * hr * k)) for i in range(sides)])
    for j in range(len(hrings) - 1):
        for i in range(sides):
            face([hrings[j][i], hrings[j][(i + 1) % sides], hrings[j + 1][(i + 1) % sides], hrings[j + 1][i]], C['nape'] if name != 'crow' else C['body'])
    hb = bm.verts.new((hx - hr, 0, hz))
    for i in range(sides):
        face([hrings[0][(i + 1) % sides], hrings[0][i], hb], C['body'])
    # The beak: a cone from the face.
    tip = bm.verts.new((hx + hr * 0.9 + b['beak'], 0, hz - hr * 0.15))
    for i in range(sides):
        face([hrings[-1][i], hrings[-1][(i + 1) % sides], tip], C['beak'])
    # The tail: a fan behind, spreading to `tailw`, forked by `fork`.
    tx = -0.3 * Lh
    t0, t1 = bm.verts.new((tx, -r * 0.35, z0)), bm.verts.new((tx, r * 0.35, z0))
    tl = bm.verts.new((tx - b['tail'], -b['tailw'] / 2, z0 - 0.005))
    tr = bm.verts.new((tx - b['tail'], b['tailw'] / 2, z0 - 0.005))
    tm = bm.verts.new((tx - b['tail'] + b['fork'], 0, z0 - 0.005))
    face([t0, tl, tm], C['tail'])
    face([t0, tm, t1], C['tail'])
    face([t1, tm, tr], C['tail'])
    # The wings: an inner panel to a third of the half span, an outer one swept back to a narrower tip,
    # flat, laid along y; the pigeon's inner panel crossed by its dark bars.
    for side in (-1, 1):
        lead = 0.08 * Lh
        y0, y1, y2 = shoulder * side, half * 0.4 * side, half * side
        a = bm.verts.new((lead, y0, z0 + r * 0.3))
        bv = bm.verts.new((lead - b['chord'], y0, z0 + r * 0.3))
        c = bm.verts.new((lead + 0.01, y1, z0 + r * 0.35))
        d = bm.verts.new((lead - b['chord'] * 0.95, y1, z0 + r * 0.35))
        e = bm.verts.new((lead - b['chord'] * 0.35, y2, z0 + r * 0.3))
        f = bm.verts.new((lead - b['chord'] * 0.35 - b['tip'], y2 * 0.97, z0 + r * 0.3))
        if 'bar' in C:
            # Two bars across the inner panel's back half.
            m1 = bm.verts.new((lead - b['chord'] * 0.55, y0, z0 + r * 0.3))
            m2 = bm.verts.new((lead - b['chord'] * 0.55, y1, z0 + r * 0.35))
            m3 = bm.verts.new((lead - b['chord'] * 0.8, y0, z0 + r * 0.3))
            m4 = bm.verts.new((lead - b['chord'] * 0.8, y1, z0 + r * 0.35))
            quads = [([a, c, m2, m1], C['wing']), ([m1, m2, m4, m3], C['bar']), ([m3, m4, d, bv], C['wing'])]
        else:
            quads = [([a, c, d, bv], C['wing'])]
        for vs, colour in quads:
            face(vs if side > 0 else vs[::-1], colour, wing=True)
        face([c, e, f, d] if side > 0 else [d, f, e, c], C['tip'], wing=True)
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.color_attributes.active_color = me.color_attributes['Col']
    me.materials.append(material())
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return o

def export(o, path):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_normals=True,
                              export_image_format='NONE', export_vertex_color='MATERIAL', export_apply=True)

info = {}
row = 0.0
for name, b in BIRDS.items():
    o = build(name, b)
    if not ONLY or name in ONLY:
        export(o, os.path.join(SIM, name + '.glb'))
        shutil.copyfile(os.path.join(SIM, name + '.glb'), os.path.join(OUT, name + '.glb'))
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    info[name] = {'length': b['length'], 'span': b['span'], 'shoulder': round(b['body'] * 0.8, 4), 'tris': tris}
    print('BIRD', name, tris)
    o.location.x = row
    row += b['span'] + 0.3
json.dump({
    '_': 'Our own birds (pnpm bake:fauna): <name>.glb, x forward, y up in glTF, wings along z, feet at the origin; uv.x is how far out along a wing (0 body, 1 tip); shoulder is where the wings start, metres from the middle.',
    'birds': info,
}, open(os.path.join(SIM, 'kit.json'), 'w'), indent=2)

# A render of them, from above and in front, under the sky.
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
sun.rotation_euler = (math.radians(35), 0, math.radians(20))
scene.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
cam.data.lens = 30
# The birds' middles: each sits at its row, the last ending at row.
mid = (row - 0.3 - list(BIRDS.values())[-1]['span'] / 2) / 2
cam.location = (mid, -2.6, 1.9)
cam.rotation_euler = (math.radians(55), 0, 0)
scene.camera = cam
scene.render.resolution_x, scene.render.resolution_y = 1600, 700
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.filepath = os.path.join(OUT, 'birds.jpg')
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
