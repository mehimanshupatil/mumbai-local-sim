# Our own street lights (#117), built in Blender from the measurements in layout.json:
# a galvanised octagonal pole with one arm or two, and a high mast with a ring of
# floodlights for big junctions. No drawing is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each piece stands on its foot at the origin: Blender x toward the road (the arm
# reaches +x), y along it, z up. three.js (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material; `lamp` is the lit face, which the
# sim draws unlit and brightens with the night):
#   pole-single   a pole by the kerb, its arm over the road
#   pole-double   a pole in a median, an arm over each carriageway (+x and -x)
#   high-mast     a tall mast with a ring of floodlights
import bpy, bmesh, json, math, os, sys
from mathutils import Vector, Matrix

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

mat('concrete', 'b5b0a6', 0.95)
mat('steel', '9a9d9f', 0.5, 0.6)       # galvanised, dulled
mat('housing', '5d6266', 0.5, 0.3)     # the lamp's die-cast housing
mat('lamp', 'd8d4c4', 0.25)            # the diffuser, lit by the sim at night

class Build:
    """Geometry of one piece, one bmesh per material."""
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, c, size, xf=None):
        """A box centred at (x, y) with its bottom at z, size (sx, sy, sz); xf turns it about c."""
        bm = self.get(m)
        sx, sy, sz = size
        xf = xf or Matrix.Identity(3)
        o = Vector(c)
        p = lambda x, y, z: bm.verts.new(o + xf @ Vector((x, y, z)))
        b = [p(-sx / 2, -sy / 2, 0), p(sx / 2, -sy / 2, 0), p(sx / 2, sy / 2, 0), p(-sx / 2, sy / 2, 0)]
        t = [p(-sx / 2, -sy / 2, sz), p(sx / 2, -sy / 2, sz), p(sx / 2, sy / 2, sz), p(-sx / 2, sy / 2, sz)]
        bm.faces.new(b[::-1]); bm.faces.new(t)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((b[i], b[j], t[j], t[i]))

    def cone(self, m, z0, z1, r0, r1, seg):
        """An upright tapered post on the z axis, capped at the top."""
        bm = self.get(m)
        ring = lambda z, r: [bm.verts.new((r * math.cos(2 * math.pi * (k + 0.5) / seg), r * math.sin(2 * math.pi * (k + 0.5) / seg), z)) for k in range(seg)]
        a, b = ring(z0, r0), ring(z1, r1)
        bm.faces.new(b)
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((a[k], a[j], b[j], b[k]))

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

KIT = {'place': L['PLACE'], 'pieces': {}}

def pole(b, arms):
    P, A, H = L['POLE'], L['ARM'], L['HEAD']
    bx, bz = P['BASE']
    b.box('concrete', (0, 0, -0.2), (bx, bx, bz + 0.2))
    b.box('steel', (0, 0, bz), (0.26, 0.26, 0.02))                       # the base plate
    b.cone('steel', bz, P['H'], P['R0'], P['R1'], P['SEG'])
    dw, dh, dz = P['DOOR']                                               # the cable door, toward the road
    b.box('housing', (P['R0'] - 0.005, 0, dz), (0.012, dw, dh))
    lamps = []
    for s in arms:
        # The arm leaves the pole FROM below its top and curves out and up to REACH, RISE above.
        z0 = P['H'] - A['FROM']
        pts = []
        for i in range(A['STEPS'] + 1):
            t = i / A['STEPS']
            pts.append(Vector((s * A['REACH'] * t, 0, z0 + A['FROM'] + A['RISE'] * math.sin(t * math.pi / 2) - A['FROM'] * (1 - t) ** 2)))
        for p, q in zip(pts, pts[1:]):
            b.bar('steel', p, q, A['R'])
        end = pts[-1]
        tilt = Matrix.Rotation(math.radians(H['TILT']) * s, 3, 'Y')
        c = end + Vector((s * H['L'] / 2 - s * 0.05, 0, -H['T'] / 2))
        b.box('housing', c, (H['L'], H['W'], H['T']), tilt)
        b.box('lamp', c + Vector((0, 0, -0.012)), (H['L'] * 0.78, H['W'] * 0.78, 0.014), tilt)
        lamps.append([round(c.x, 3), round(c.z - 0.02, 3)])
    return lamps

def pole_single():
    b = Build()
    KIT['pieces']['pole-single'] = {'lamps': pole(b, (1,))}
    return b

def pole_double():
    b = Build()
    KIT['pieces']['pole-double'] = {'lamps': pole(b, (1, -1))}
    return b

def high_mast():
    M = L['MAST']
    b = Build()
    bx, bz = M['BASE']
    b.box('concrete', (0, 0, -0.3), (bx, bx, bz + 0.3))
    b.cone('steel', bz, M['H'], M['R0'], M['R1'], M['SEG'])
    # The ring the floodlights hang from, and its lowering winch box low on the mast.
    n = 16
    ring = [Vector((M['RING_R'] * math.cos(2 * math.pi * k / n), M['RING_R'] * math.sin(2 * math.pi * k / n), M['H'] - 0.3)) for k in range(n)]
    for k in range(n):
        b.bar('steel', ring[k], ring[(k + 1) % n], 0.04)
    for k in range(0, n, 4):
        b.bar('steel', ring[k], Vector((0, 0, M['H'] - 0.8)), 0.03)
    b.box('housing', (M['R0'] + 0.08, 0, 1.2), (0.16, 0.4, 0.6))
    lamps = []
    lw, lh, lt = M['LAMP']
    for k in range(M['LAMPS']):
        a = 2 * math.pi * (k + 0.5) / M['LAMPS']
        out = Vector((math.cos(a), math.sin(a), 0))
        c = out * (M['RING_R'] + lt / 2) + Vector((0, 0, M['H'] - 0.3 - lh / 2))
        # A floodlight facing out and tilted down, its face the lamp.
        xf = Matrix.Rotation(a, 3, 'Z') @ Matrix.Rotation(math.radians(90 - M['TILT']), 3, 'Y')
        b.box('housing', c, (lh, lw, lt), xf)
        b.box('lamp', c + xf @ Vector((0, 0, lt)), (lh * 0.85, lw * 0.85, 0.012), xf)
        lamps.append([round(c.x, 3), round(c.y, 3), round(c.z, 3)])
    KIT['pieces']['high-mast'] = {'lamps': lamps, 'top': M['H']}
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
    scene.render.resolution_x, scene.render.resolution_y = 700, 900
    world = scene.world or bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.52, 0.46, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85
    scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

pieces = [('pole-single', pole_single), ('pole-double', pole_double), ('high-mast', high_mast)]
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
    x += 5.0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old.update({k: v for k, v in KIT.items() if k != 'pieces'})
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
