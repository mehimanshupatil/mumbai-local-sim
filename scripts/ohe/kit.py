# Our own overhead equipment (#115), built in Blender from layout.json.
# No drawing or model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each piece in its own frame: Blender x across the line (the track on -x),
# y along it, z up from the ballast bed. three.js (x, y, z) = Blender (x, z, -y).
#
# Pieces: mast; cantilever (REACH long toward -x, stretched by the sim to its
# track); portal-boom (1 m along +x, stretched across its tracks); drop (one
# track's hanger under a boom).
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

mat('steel', '7d8287', 0.6, 0.4)       # galvanised
mat('concrete', 'a9a397', 0.95)
mat('insulator', '6b3a24', 0.35)      # brown-glazed porcelain

BED = L['BED']
W = L['WIRE']
Z_CONTACT = BED + W['CONTACT']
Z_CATENARY = BED + W['CATENARY']

class Build:
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, lo, hi, bottom=True):
        bm = self.get(m)
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        b = [bm.verts.new(p) for p in ((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0))]
        t = [bm.verts.new(p) for p in ((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))]
        if bottom:
            bm.faces.new(b[::-1])
        bm.faces.new(t)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((b[i], b[j], t[j], t[i]))

    def tube(self, m, a, b, r, seg=6):
        """A round bar from a to b, capped."""
        bm = self.get(m)
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        u = d.orthogonal().normalized()
        v = d.cross(u)
        ring = lambda c: [bm.verts.new(c + (u * math.cos(2 * math.pi * k / seg) + v * math.sin(2 * math.pi * k / seg)) * r) for k in range(seg)]
        ra, rb = ring(a), ring(b)
        bm.faces.new(ra[::-1]); bm.faces.new(rb)
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((ra[k], ra[j], rb[j], rb[k]))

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

KIT = {'place': {k: v for k, v in L['PLACE'].items() if not k.startswith('_')},
       'anchor': {k: v for k, v in L['ANCHOR'].items() if not k.startswith('_')},
       'wire': {k: v for k, v in W.items() if not k.startswith('_')},
       'bed': BED, 'pieces': {}}

def mast():
    M = L['MAST']; b = Build()
    b.box('concrete', (-M['FOOT'] / 2, -M['FOOT'] / 2, -0.4), (M['FOOT'] / 2, M['FOOT'] / 2, M['FOOT_H']))
    f, d, t, h = M['FLANGE'], M['DEPTH'], M['T'], M['H']
    # The H's flanges face along the line, its web across.
    for s in (-1, 1):
        b.box('steel', (-f / 2, s * d / 2 - t / 2, M['FOOT_H']), (f / 2, s * d / 2 + t / 2, h))
    b.box('steel', (-t / 2, -d / 2, M['FOOT_H']), (t / 2, d / 2, h))
    b.box('steel', (-f / 2 - 0.01, -d / 2 - 0.01, h), (f / 2 + 0.01, d / 2 + 0.01, h + 0.02))
    KIT['pieces']['mast'] = {'height': h}
    return b

def cantilever():
    C = L['CANTILEVER']; b = Build()
    r, R = C['TUBE'], C['REACH']
    ir, il = C['INSULATOR']
    x0 = -L['MAST']['FLANGE'] / 2
    z_stay = Z_CATENARY + 0.25
    z_bracket = Z_CONTACT + 0.35
    # Insulators at the mast, then the tubes out to the track (x = -REACH).
    b.tube('insulator', (x0, 0, z_stay + 0.15), (x0 - il, 0, z_stay + 0.1), ir)
    b.tube('insulator', (x0, 0, z_bracket), (x0 - il, 0, z_bracket), ir)
    b.tube('steel', (x0 - il, 0, z_stay + 0.1), (-R, 0, Z_CATENARY), r)
    b.tube('steel', (x0 - il, 0, z_bracket), (-R - 0.3, 0, z_bracket + 0.05), r)
    # The catenary's support, down to the bracket; the registration arm to the contact wire.
    b.tube('steel', (-R, 0, Z_CATENARY), (-R, 0, z_bracket + 0.05), r * 0.8)
    b.tube('steel', (-R + 0.6, 0, z_bracket + 0.03), (-R, 0, Z_CONTACT + 0.02), r * 0.7)
    KIT['pieces']['cantilever'] = {'reach': R}
    return b

def anchor():
    """An anchor mast: the wires come in from -x, through insulators, to a
    pulley near its head; a stack of weights hangs from the pulley's rope."""
    A = L['ANCHOR']; C = L['CANTILEVER']; b = mast()
    ir, il = C['INSULATOR']
    x0 = -L['MAST']['FLANGE'] / 2
    for z in (A['CONTACT_AT'] + BED, A['CATENARY_AT'] + BED):
        b.tube('steel', (x0, 0, z), (x0 - 0.25, 0, z), C['TUBE'])
        b.tube('insulator', (x0 - 0.25, 0, z), (x0 - 0.25 - il, 0, z), ir)
    # The pulley on its bracket, the rope down to the weights.
    zp = A['CATENARY_AT'] + BED + 0.5
    xp = x0 - 0.12 - A['PULLEY_D'] / 2
    b.box('steel', (x0 - 0.12, -0.03, zp - 0.04), (x0, 0.03, zp + 0.04))
    b.tube('steel', (xp, -0.025, zp), (xp, 0.025, zp), A['PULLEY_D'] / 2, seg=12)
    xw = xp - A['PULLEY_D'] / 2
    top = A['WEIGHT_TOP']
    bottom = top - A['WEIGHTS'] * (A['WEIGHT_H'] + 0.01)
    b.tube('steel', (xw, 0, zp), (xw, 0, top), 0.008)
    b.tube('steel', (xw, 0, top), (xw, 0, bottom - 0.15), 0.012)
    for k in range(A['WEIGHTS']):
        z1 = top - k * (A['WEIGHT_H'] + 0.01)
        b.tube('concrete', (xw, 0, z1), (xw, 0, z1 - A['WEIGHT_H']), A['WEIGHT_D'] / 2, seg=10)
    KIT['pieces']['anchor'] = {'contact_at': A['CONTACT_AT'], 'catenary_at': A['CATENARY_AT'], 'insulator': 0.25 + il - x0}
    return b

def portal_boom():
    P = L['PORTAL']; b = Build()
    z = L['MAST']['H'] - P['BOOM_H'] - 0.1
    b.box('steel', (0, -P['BOOM_W'] / 2, z), (1, P['BOOM_W'] / 2, z + P['BOOM_H']))
    KIT['pieces']['portal-boom'] = {'z': z}
    return b

def drop():
    P = L['PORTAL']; C = L['CANTILEVER']; b = Build()
    zb = L['MAST']['H'] - P['BOOM_H'] - 0.1
    ir, il = C['INSULATOR']
    b.tube('steel', (0, 0, zb), (0, 0, Z_CATENARY + 0.5 + il), P['DROP_TUBE'])
    b.tube('insulator', (0, 0, Z_CATENARY + 0.5 + il), (0, 0, Z_CATENARY + 0.5), ir)
    b.tube('steel', (0, 0, Z_CATENARY + 0.5), (0, 0, Z_CONTACT + 0.35), C['TUBE'])
    b.tube('steel', (0.6, 0, Z_CONTACT + 0.35), (0, 0, Z_CONTACT + 0.02), C['TUBE'] * 0.7)
    KIT['pieces']['drop'] = {}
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

pieces = [('mast', mast), ('cantilever', cantilever), ('portal-boom', portal_boom), ('drop', drop), ('anchor', anchor)]
only = argv[2:] if len(argv) > 2 else None
for name, make in pieces:
    if only and name not in only:
        continue
    export(name, make())
    print('PIECE', name)

# One assembled stretch to look at and render: a mast with its cantilever,
# and a three-track portal.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
def place(objs, loc, sx=1.0):
    for o in objs:
        o.location = loc
        o.scale.x = sx
for y in (0.0, 54.0):
    place(mast().write('mast'), (3.0, y, 0))
    place(cantilever().write('cantilever'), (3.0, y, 0))
    xs = [-14.0, -19.0, -24.0]
    place(mast().write('mast'), (-10.6, y, 0))
    m2 = mast().write('mast'); place(m2, (-27.4, y, 0))
    place(portal_boom().write('portal-boom'), (-27.4, y, 0), 16.8)
    for x in xs:
        place(drop().write('drop'), (x, y, 0))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
scene = bpy.context.scene
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam)
cam.data.lens = 28
cam.location = Vector((8, -16, 5))
cam.rotation_euler = (Vector((-10, 20, 6)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
scene.camera = cam
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); scene.collection.objects.link(sun)
sun.rotation_euler = (0.8, 0.2, -0.5); sun.data.energy = 3.5
engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
scene.render.resolution_x, scene.render.resolution_y = 1200, 800
world = scene.world or bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.7, 0.8, 1)
scene.render.image_settings.file_format = 'JPEG'
scene.render.filepath = os.path.join(OUT, 'stretch.jpg')
bpy.ops.render.render(write_still=True)

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old.update({k: v for k, v in KIT.items() if k != 'pieces'})
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
