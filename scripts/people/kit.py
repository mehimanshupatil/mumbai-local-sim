# Our own people waiting on the platforms, built in Blender from layout.json: plain standing
# figures, a few hundred triangles each, shaped from general proportions, not copied from any
# model or photo.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [figure ...]
#
# Each figure faces -x, feet at the origin, up +z (three.js: facing -x, y up). Every part is
# a stack of rings lofted into a tube. Materials: skin, hair, shoe, top, bottom, bag; skin, top,
# bottom and bag are white, for the sim to colour per person (kit.json says from which palette).
# Writes <sim>/<figure>.glb and kit.json, and <out>/people.jpg and kit.blend.
import bpy, bmesh, json, math, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
ONLY = argv[2:]
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
FIGURES = {k: v for k, v in L['FIGURES'].items() if not k.startswith('_')}
SIDES = L['SIDES']
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)
scene = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

MATS = ['skin', 'hair', 'shoe', 'top', 'bottom', 'bag']
TINTED = {'skin', 'top', 'bottom', 'bag'}
def material(name):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    # The tinted ones white here; the render below borrows a palette colour for each.
    b.inputs['Base Color'].default_value = srgb('ffffff' if name in TINTED else L['COLOURS'][name])
    b.inputs['Roughness'].default_value = 0.85
    return m

# The figure is drawn at this height and scaled to its own.
STD_H = 1.72

class Body:
    def __init__(self, sides=None):
        self.bm = bmesh.new()
        self.sides = sides or SIDES

    def face(self, vs, mat):
        f = self.bm.faces.new(vs)
        f.material_index = MATS.index(mat)
        f.smooth = True

    def rings(self, rings, mats, cap0=True, cap1=True):
        """Rings [z, x, y, rx, ry] stacked up (or down) into a tube; mats[j] for the span from ring j."""
        if isinstance(mats, str):
            mats = [mats] * (len(rings) - 1)
        vs = []
        for z, x, y, rx, ry in rings:
            n = self.sides
            # A square ring turned 45°, so its flat faces front, back and sides.
            off = math.pi / n if n == 4 else 0
            k = math.sqrt(2) if n == 4 else 1
            vs.append([self.bm.verts.new((x + k * rx * math.cos(2 * math.pi * i / n + off), y + k * ry * math.sin(2 * math.pi * i / n + off), z)) for i in range(n)])
        self._join(vs, mats, cap0, cap1)

    def path(self, pts, radii, mat, flat=1.0):
        """A tube along points [x, y, z], each ring square to the path, radius radii[j] (flattened across by `flat`)."""
        vs = []
        for j, p in enumerate(pts):
            p = Vector(p)
            a = Vector(pts[min(j + 1, len(pts) - 1)]) - Vector(pts[max(j - 1, 0)])
            a.normalize()
            side = a.cross(Vector((1, 0, 0)))
            if side.length < 1e-3:
                side = a.cross(Vector((0, 1, 0)))
            side.normalize()
            up = side.cross(a).normalized()
            r = radii[j]
            vs.append([self.bm.verts.new(p + side * math.cos(2 * math.pi * i / SIDES) * r + up * math.sin(2 * math.pi * i / SIDES) * r * flat) for i in range(SIDES)])
        self._join(vs, [mat] * (len(pts) - 1), True, True)

    def _join(self, vs, mats, cap0, cap1):
        n = len(vs[0])
        for j in range(len(vs) - 1):
            for i in range(n):
                self.face([vs[j][i], vs[j][(i + 1) % n], vs[j + 1][(i + 1) % n], vs[j + 1][i]], mats[j])
        if cap0:
            c = self.bm.verts.new(sum((v.co for v in vs[0]), Vector()) / n)
            for i in range(n):
                self.face([vs[0][(i + 1) % n], vs[0][i], c], mats[0])
        if cap1:
            c = self.bm.verts.new(sum((v.co for v in vs[-1]), Vector()) / n)
            for i in range(n):
                self.face([vs[-1][i], vs[-1][(i + 1) % n], c], mats[-1])

def figure(name, F):
    b = Body()
    top, bottom = F['TOP'], F['BOTTOM']
    woman = name.startswith('woman')
    sw = 0.9 if woman else 1.0  # shoulders and chest narrower
    # Feet.
    for y in (-0.085, 0.085):
        b.rings([[0.0, -0.045, y, 0.125, 0.045], [0.075, -0.02, y, 0.1, 0.048]], 'shoe')
    # Legs, or a saree's fall to the feet.
    if bottom == 'saree':
        b.rings([[0.02, -0.01, 0, 0.15, 0.21], [0.5, 0, 0, 0.135, 0.19], [0.92, 0, 0, 0.115, 0.165], [1.0, 0, 0, 0.1, 0.15]], 'bottom')
    else:
        loose = 1.25 if bottom == 'salwar' else 1.0
        # Under a tunic the legs stop inside its hem; under a shirt, inside the hips.
        tunic = top in ('kurta', 'kameez')
        for y in (-0.088, 0.088):
            leg = [[0.07, 0, y, 0.055 * loose, 0.05 * loose], [0.46, 0, y, 0.062 * loose, 0.058 * loose]]
            leg += [[0.6, 0, y, 0.066 * loose, 0.062 * loose]] if tunic else [[0.8, 0, y, 0.08, 0.072], [0.92, 0, y * 0.6, 0.085, 0.08]]
            b.rings(leg, 'bottom')
    # A tunic to the knee (kurta, kameez), flared a little.
    if top in ('kurta', 'kameez'):
        b.rings([[0.5, 0, 0, 0.15, 0.21 * sw], [0.75, 0, 0, 0.13, 0.19 * sw], [0.95, 0, 0, 0.115, 0.17 * sw]], 'top')
    # The torso: hips, waist, chest, shoulders. A saree's blouse ends above a bare midriff.
    torso = [[0.88, 0, 0, 0.11, 0.17 * sw], [1.0, 0, 0, 0.1, 0.152 * sw], [1.2, 0, 0, 0.115 if not woman else 0.12, 0.178 * sw], [1.36, 0, 0, 0.11, 0.2 * sw], [1.43, 0, 0, 0.075, 0.15 * sw]]
    mats = ['top'] * 4
    if top == 'saree':
        mats = ['bottom', 'skin', 'top', 'top']
    b.rings(torso, mats)
    # Arms hanging, a little forward; the sleeve's length by the top.
    sleeve = {'shirt': 1, 'tee': 0, 'saree': 0, 'kurta': 2, 'kameez': 2}[top]
    for side in (-1, 1):
        y = side * 0.205 * sw
        arm = [[1.41, 0, y, 0.05, 0.05], [1.27, -0.005, y * 1.04, 0.046, 0.046], [1.12, -0.012, y * 1.06, 0.042, 0.042], [0.87, -0.035, y * 1.03, 0.034, 0.032], [0.77, -0.04, y, 0.04, 0.026]]
        m = ['top', 'skin', 'skin', 'skin']
        if sleeve >= 1:
            m[1] = 'top'
        if sleeve >= 2:
            m[2] = 'top'
        b.rings(arm, m)
    # Neck and head, the face toward -x.
    b.rings([[1.4, 0, 0, 0.048, 0.052], [1.5, -0.005, 0, 0.048, 0.052]], 'skin')
    b.rings([[1.48, -0.015, 0, 0.065, 0.055], [1.54, -0.025, 0, 0.098, 0.078], [1.62, -0.015, 0, 0.104, 0.084], [1.68, 0, 0, 0.082, 0.07], [1.715, 0.01, 0, 0.03, 0.03]], 'skin')
    # Hair over the crown and back; a woman's long, gathered at the nape.
    b.rings([[1.585, 0.025, 0, 0.1, 0.09], [1.655, 0.01, 0, 0.098, 0.088], [1.705, 0.008, 0, 0.06, 0.055], [1.725, 0.01, 0, 0.015, 0.015]], 'hair')
    if woman:
        b.rings([[1.46, 0.1, 0, 0.045, 0.05], [1.56, 0.105, 0, 0.055, 0.06], [1.6, 0.09, 0, 0.03, 0.035]], 'hair')
    # A saree's end over the left shoulder, from the right hip, falling down the back.
    if top == 'saree':
        b.path([[-0.11, -0.12, 0.98], [-0.13, -0.02, 1.18], [-0.1, 0.1, 1.36], [0.0, 0.16, 1.45], [0.11, 0.14, 1.3], [0.13, 0.1, 0.9]], [0.05, 0.06, 0.06, 0.055, 0.07, 0.08], 'bottom', 0.35)
    # A dupatta round the neck, its ends down the front.
    if top == 'kameez':
        b.path([[-0.06, -0.13, 1.05], [-0.1, -0.12, 1.32], [-0.02, -0.08, 1.45], [0.06, 0, 1.46], [-0.02, 0.08, 1.45], [-0.1, 0.12, 1.32], [-0.06, 0.13, 1.05]], [0.04, 0.045, 0.045, 0.045, 0.045, 0.045, 0.04], 'bag', 0.4)
    if F.get('BAG'):
        b.rings([[1.0, 0.19, 0, 0.075, 0.15], [1.08, 0.2, 0, 0.085, 0.155], [1.38, 0.18, 0, 0.075, 0.145], [1.42, 0.16, 0, 0.05, 0.12]], 'bag')
    if F.get('SLING'):
        b.rings([[0.8, 0.0, 0.25, 0.09, 0.035], [1.02, 0.0, 0.25, 0.1, 0.04]], 'bag')
        b.path([[0.0, 0.25, 1.02], [-0.1, 0.1, 1.3], [-0.06, -0.12, 1.43], [0.06, -0.12, 1.42], [0.1, 0.1, 1.25], [0.0, 0.25, 1.02]], [0.015] * 6, 'bag', 0.3)
    me = bpy.data.meshes.new(name)
    k = F['H'] / STD_H
    bmesh.ops.scale(b.bm, vec=(k, k, k), verts=b.bm.verts)
    b.bm.to_mesh(me)
    b.bm.free()
    for m in MATS:
        me.materials.append(material(m))
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    # Drop the material slots no face uses, so the GLB carries only what is drawn.
    used = {p.material_index for p in me.polygons}
    return o, [MATS[i] for i in sorted(used)]

def far_figure(name, F):
    """The figure seen from afar: legs (or a saree's fall), torso, head and hair as a few square tubes, about 50 triangles."""
    b = Body(4)
    top, bottom = F['TOP'], F['BOTTOM']
    woman = name.startswith('woman')
    sw = 0.9 if woman else 1.0
    if bottom == 'saree':
        b.rings([[0.0, 0, 0, 0.13, 0.19], [1.0, 0, 0, 0.1, 0.15]], 'bottom', cap0=False)
    else:
        tunic = top in ('kurta', 'kameez')
        b.rings([[0.0, 0, 0, 0.07, 0.15], [0.95 if not tunic else 0.55, 0, 0, 0.08, 0.15]], 'bottom', cap0=False)
        if tunic:
            b.rings([[0.5, 0, 0, 0.13, 0.19 * sw], [0.95, 0, 0, 0.11, 0.17 * sw]], 'top', cap1=False)
    # Torso with the arms in its width.
    b.rings([[0.9, 0, 0, 0.1, 0.2 * sw], [1.42, 0, 0, 0.1, 0.24 * sw]], 'top', cap0=False)
    b.rings([[1.42, 0, 0, 0.045, 0.05], [1.5, 0, 0, 0.045, 0.05]], 'skin', cap0=False, cap1=False)
    b.rings([[1.5, -0.02, 0, 0.09, 0.075], [1.68, -0.01, 0, 0.09, 0.075]], 'skin', cap0=False)
    b.rings([[1.6, 0.02, 0, 0.095, 0.085], [1.72, 0.01, 0, 0.08, 0.07]], 'hair')
    if F.get('BAG'):
        b.rings([[1.0, 0.19, 0, 0.07, 0.15], [1.4, 0.18, 0, 0.07, 0.14]], 'bag', cap0=False)
    me = bpy.data.meshes.new(name + '-far')
    k = F['H'] / STD_H
    bmesh.ops.scale(b.bm, vec=(k, k, k), verts=b.bm.verts)
    b.bm.to_mesh(me)
    b.bm.free()
    for p in me.polygons:
        p.use_smooth = False
    for m in MATS:
        me.materials.append(material(m))
    o = bpy.data.objects.new(name + '-far', me)
    scene.collection.objects.link(o)
    return o

def export(o, path):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_normals=True,
                              export_image_format='NONE', export_materials='EXPORT', export_apply=True)

# Which palette each tinted material takes, per figure.
def palettes(F):
    p = {'skin': 'skin', 'top': 'top', 'bottom': 'bottom', 'bag': 'bag'}
    if F['BOTTOM'] == 'saree':
        p['bottom'] = 'saree'
    if F['TOP'] == 'kameez':
        p['top'] = 'saree'
        p['bag'] = 'top'
    return p

info = {}
x = 0.0
for name, F in FIGURES.items():
    o, used = figure(name, F)
    if not ONLY or name in ONLY:
        export(o, os.path.join(SIM, name + '.glb'))
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    fo = far_figure(name, F)
    if not ONLY or name in ONLY:
        export(fo, os.path.join(SIM, name + '-far.glb'))
    far_tris = sum(len(p.vertices) - 2 for p in fo.data.polygons)
    info[name] = {'height': F['H'], 'tris': tris, 'farTris': far_tris, 'materials': used, 'palettes': {k: v for k, v in palettes(F).items() if k in used}}
    print('FIGURE', name, tris, far_tris)
    o.location.x = x
    o.rotation_euler.z = math.pi / 2 + 0.4  # turned toward the camera for the render
    fo.location = (x + 0.35, 2.5, 0)
    fo.rotation_euler.z = math.pi / 2 + 0.4
    x += 0.8
json.dump({
    '_': 'Our own people (pnpm bake:people): <figure>.glb, and <figure>-far.glb for afar (a few square tubes), facing -x, feet at the origin, y up in glTF. The materials skin, top, bottom and bag are white: colour each per person from palettes (sRGB), by `palettes`.',
    'figures': info,
    'palettes': {k: v for k, v in L['PALETTES'].items() if not k.startswith('_')},
}, open(os.path.join(SIM, 'kit.json'), 'w'), indent=2)

# A render of them all, each tinted from its palettes' first colours.
for m, hexs in (('skin', 'a06a45'), ('top', '8fb0d6'), ('bottom', 'c2185b'), ('bag', '3c4a63')):
    b = next(n for n in bpy.data.materials[m].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = srgb(hexs)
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
bpy.ops.mesh.primitive_plane_add(size=20, location=(x / 2, 0, 0))
ground = bpy.data.materials.new('ground')
ground.use_nodes = True
next(n for n in ground.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = srgb('9a958c')
bpy.context.object.data.materials.append(ground)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
cam.data.lens = 40
cam.location = ((x - 0.8) / 2, -4.6, 1.5)
cam.rotation_euler = (math.radians(85), 0, 0)
scene.camera = cam
scene.render.resolution_x, scene.render.resolution_y = 1400, 700
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.filepath = os.path.join(OUT, 'people.jpg')
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
