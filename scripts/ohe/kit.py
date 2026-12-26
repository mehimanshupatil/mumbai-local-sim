# Our own overhead equipment (#115), built in Blender from layout.json.
# No drawing or model is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each piece in its own frame: Blender x across the line (the track on -x),
# y along it, z up from the ballast bed. three.js (x, y, z) = Blender (x, z, -y).
#
# Pieces: mast (lattice) and mast-i (I-beam), each with its number plate; cantilever (REACH long toward -x, stretched by the sim to its
# track); portal-bay (one BAY of the lattice girder along +x, repeated by the
# sim across its tracks); drop (one track's hanger under a girder); anchor.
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

mat('steel', 'aeb2b4', 0.55, 0.3)      # galvanised, light grey as in the reference footage
mat('concrete', 'a9a397', 0.95)
mat('insulator', '6b3a24', 0.35)      # brown-glazed porcelain
mat('plate', 'f2f0e8', 0.6)           # the number plate
mat('ink', '161616', 0.7)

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

def mast_top(b, half, M):
    """The cap, and the number plate facing the track (-x)."""
    P = M['PLATE']
    h = M['H']
    b.box('steel', (-half - 0.01, -0.13, h), (half + 0.01, 0.13, h + 0.015))
    # The plate: white, with its two lines of figures in black.
    z0 = M['FOOT_H'] + P['AT']
    xp = -half - 0.012
    b.box('plate', (xp - 0.006, -P['W'] / 2, z0), (xp, P['W'] / 2, z0 + P['H']))
    for k, w in ((0, 0.7), (1, 0.5)):
        zc = z0 + P['H'] * (0.68 - 0.36 * k)
        b.box('ink', (xp - 0.008, -P['W'] * w / 2, zc - 0.035), (xp - 0.006, P['W'] * w / 2, zc + 0.035))

def mast(kind='lattice'):
    """A lattice mast (two channels across the line, laced on the faces that
    look along it, battened) or a rolled I-beam, on its foundation."""
    M = L['MAST']; b = Build()
    b.box('concrete', (-M['FOOT'] / 2, -M['FOOT'] / 2, -0.4), (M['FOOT'] / 2, M['FOOT'] / 2, M['FOOT_H']))
    z0, h = M['FOOT_H'], M['H']
    if kind == 'lattice':
        T = M['LATTICE']
        w, d = T['W'], T['D']
        cd, cf = T['CHANNEL']
        t = 0.01
        for s in (-1, 1):
            xw = s * (w / 2 - t / 2)
            # The channel's web across x = ±w/2, its flanges turned in.
            b.box('steel', (xw - t / 2, -d / 2, z0), (xw + t / 2, d / 2, h))
            xa, xb = sorted((xw, xw - s * cf))
            for sy in (-1, 1):
                yf = sy * (d / 2 - t / 2)
                b.box('steel', (xa, yf - t / 2, z0), (xb, yf + t / 2, h))
        # Lacing, zigzag, on both faces that look along the line; battens every few metres.
        lx = w / 2 - cf
        for sy in (-1, 1):
            y = sy * (d / 2 + T['LACE_T'] / 2)
            z = z0 + 0.1
            k = 0
            while z + T['PITCH'] <= h - 0.1:
                xa, xb = (-lx, lx) if k % 2 == 0 else (lx, -lx)
                b.tube('steel', (xa, y, z), (xb, y, z + T['PITCH']), T['LACE'] / 2, seg=4)
                z += T['PITCH']; k += 1
            zb = z0 + 0.05
            while zb <= h:
                b.box('steel', (-lx, y - T['LACE_T'] / 2, zb), (lx, y + T['LACE_T'] / 2, zb + 0.08))
                zb += T['BATTEN']
        half = w / 2
    else:
        I = M['IBEAM']
        f, dd, t = I['FLANGE'], I['DEPTH'], I['T']
        # Flanges facing along the line, the web across.
        for s in (-1, 1):
            b.box('steel', (-f / 2, s * dd / 2 - t / 2, z0), (f / 2, s * dd / 2 + t / 2, h))
        b.box('steel', (-t / 2, -dd / 2, z0), (t / 2, dd / 2, h))
        half = f / 2
    mast_top(b, half, M)
    KIT['pieces']['mast' if kind == 'lattice' else 'mast-i'] = {'height': h}
    return b

def insulator(b, a, c, r, sheds):
    """A porcelain insulator from a to c: a core and its sheds."""
    b.tube('insulator', a, c, r * 0.55, seg=8)
    a, c = Vector(a), Vector(c)
    for k in range(sheds):
        t = (k + 0.5) / sheds
        p = a.lerp(c, t)
        d = (c - a).normalized() * 0.012
        b.tube('insulator', p - d, p + d, r, seg=10)

def cantilever_heights():
    C = L['CANTILEVER']
    top = Z_CATENARY + C['CAT_ABOVE']
    low = Z_CONTACT + C['LOWER_ABOVE']
    reg = Z_CONTACT + C['REG_ABOVE']
    return top, low, reg

def cantilever_start():
    C = L['CANTILEVER']
    return C['FACE'] + C['HINGE'] + C['INSULATOR'][1]

def cantilever():
    """The arm's mast end: a clamp band round the mast and a hinge at each
    height, an insulator out from each toward the track (-x)."""
    C = L['CANTILEVER']; b = Build()
    ir, il = C['INSULATOR']
    top, low, _ = cantilever_heights()
    f, hg, band = C['FACE'], C['HINGE'], C['BAND']
    for z in (top, low):
        # The band, round both kinds of mast, and its lugs.
        b.box('steel', (-f, -0.15, z - band / 2), (f - 0.02, 0.15, z + band / 2))
        b.box('steel', (-f - hg, -0.04, z - 0.035), (-f, 0.04, z + 0.035))
        b.tube('steel', (-f - hg / 2, 0, z - 0.06), (-f - hg / 2, 0, z + 0.06), 0.018, seg=8)
        insulator(b, (-f - hg, 0, z), (-f - hg - il, 0, z), ir, C['SHEDS'])
    KIT['pieces']['cantilever'] = {'reach': C['REACH'], 'start': cantilever_start()}
    return b

def cantilever_arm():
    """The tubes, from the insulators' ends (x = 0 here) to the track
    (x = -(REACH - start)): the sim stretches them along x to fit."""
    C = L['CANTILEVER']; b = Build()
    r = C['TUBE']
    top, low, reg = cantilever_heights()
    end = -(C['REACH'] - cantilever_start())
    b.tube('steel', (0, 0, top), (end - 0.25, 0, top), r, seg=8)
    b.tube('steel', (0, 0, low), (end, 0, top - r), r, seg=8)
    # The registration tube, from a clamp on the stay where it passes its height.
    t = (reg - low) / (top - low)
    xs = end * t
    b.box('steel', (xs - 0.04, -0.035, reg - 0.035), (xs + 0.04, 0.035, reg + 0.035))
    b.tube('steel', (xs, 0, reg), (end, 0, reg), r * 0.85, seg=8)
    KIT['pieces']['cantilever-arm'] = {'length': -end}
    return b

def cantilever_end():
    """At the track's centre (x = 0 here): the catenary clamp under the top
    tube, the top tube on beyond, and a drop tube from it down to the
    registration tube, which the steady piece carries on beyond the track."""
    C = L['CANTILEVER']; b = Build()
    r = C['TUBE']
    top, _, reg = cantilever_heights()
    o = -C['OVERHANG']
    b.box('steel', (-0.05, -0.04, Z_CATENARY), (0.05, 0.04, top - r))
    b.tube('steel', (-0.25, 0, top), (o + 0.3, 0, top), r, seg=8)
    b.tube('steel', (o + 0.3, 0, top), (o + 0.3, 0, reg), r * 0.7, seg=8)
    KIT['pieces']['cantilever-end'] = {}
    return b

def steady():
    """Where the contact wire is at a support (x = 0 here, the wire's own
    stagger): the registration tube from 0.4 on the mast side out OVERHANG
    beyond, a clamp at its end, and the steady arm back to the wire, clipped
    to it. Shared by the cantilever and the portal's drop."""
    C = L['CANTILEVER']; b = Build()
    r = C['TUBE']
    reg = Z_CONTACT + C['REG_ABOVE']
    o = -C['OVERHANG']
    b.tube('steel', (0.4, 0, reg), (o - 0.05, 0, reg), r * 0.85, seg=8)
    b.box('steel', (o - 0.045, -0.04, reg - 0.045), (o + 0.045, 0.04, reg + 0.045))
    b.tube('steel', (o, 0, reg - 0.03), (-0.02, 0, Z_CONTACT + 0.045), r * 0.6, seg=6)
    b.box('steel', (-0.05, -0.025, Z_CONTACT), (0.03, 0.025, Z_CONTACT + 0.06))
    KIT['pieces']['steady'] = {}
    return b

def anchor():
    """An anchor mast: the wires come in from -x, through insulators, to a
    pulley near its head; a stack of weights hangs from the pulley's rope."""
    A = L['ANCHOR']; C = L['CANTILEVER']; b = mast()
    ir, il = C['INSULATOR']
    x0 = -L['MAST']['LATTICE']['W'] / 2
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

def portal_bay():
    """One BAY of the lattice girder along +x: four angle chords, a post and
    a diagonal on each side face, a diagonal on the top and bottom."""
    P = L['PORTAL']; b = Build()
    top, hgt, w, bay, c, r = P['TOP'], P['BOOM_H'], P['BOOM_W'], P['BAY'], P['CHORD'], P['LACE'] / 2
    zb = top - hgt
    for y in (-w / 2, w / 2 - c):
        for z in (zb, top - c):
            b.box('steel', (0, y, z), (bay, y + c, z + c))
    for y in (-w / 2 + c / 2, w / 2 - c / 2):
        b.tube('steel', (0, y, zb + c), (0, y, top - c), r, seg=4)
        b.tube('steel', (0, y, zb + c), (bay, y, top - c), r, seg=4)
    for z in (zb + c / 2, top - c / 2):
        b.tube('steel', (0, -w / 2 + c, z), (bay, w / 2 - c, z), r, seg=4)
    KIT['pieces']['portal-bay'] = {'bay': bay, 'top': top}
    return b

def drop_end():
    """A portal's hanger over its track, from the insulator's top down: the
    insulator, a tube with the catenary's clamp on it, down to the
    registration tube (the steady piece). The sim hangs it at its own
    track's height and runs the drop tube from its top up to the girder."""
    C = L['CANTILEVER']; b = Build()
    ir, il = C['INSULATOR']
    r = C['TUBE']
    reg = Z_CONTACT + C['REG_ABOVE']
    z1 = Z_CATENARY + 0.35
    insulator(b, (0, 0, z1 + il), (0, 0, z1), ir, C['SHEDS'])
    b.tube('steel', (0, 0, z1), (0, 0, reg - 0.04), r, seg=8)
    b.box('steel', (-0.05, -0.04, Z_CATENARY - 0.02), (0.05, 0.04, Z_CATENARY + 0.06))
    KIT['pieces']['drop-end'] = {'top': z1 + il}
    return b

def drop():
    """The drop tube, 1 m up from 0: the sim stretches it from the drop end's
    top to the girder."""
    P = L['PORTAL']; b = Build()
    b.box('steel', (-0.06, -0.06, 0.94), (0.06, 0.06, 1.0))
    b.tube('steel', (0, 0, 0), (0, 0, 1), P['DROP_TUBE'], seg=8)
    KIT['pieces']['drop'] = {'girder': P['TOP'] - P['BOOM_H']}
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

pieces = [('mast', mast), ('mast-i', lambda: mast('i')), ('cantilever', cantilever), ('cantilever-arm', cantilever_arm), ('cantilever-end', cantilever_end), ('steady', steady), ('drop-end', drop_end), ('portal-bay', portal_bay), ('drop', drop), ('anchor', anchor)]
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
for y, kind in ((0.0, 'lattice'), (54.0, 'i')):
    place(mast(kind).write('mast'), (3.0, y, 0))
    place(cantilever().write('cantilever'), (3.0, y, 0))
    st = cantilever_start()
    place(cantilever_arm().write('cantilever-arm'), (3.0 - st, y, 0))
    place(cantilever_end().write('cantilever-end'), (3.0 - L['CANTILEVER']['REACH'], y, 0))
    place(steady().write('steady'), (3.0 - L['CANTILEVER']['REACH'] - L['WIRE']['STAGGER'], y, 0))
    xs = [-14.0, -19.0, -24.0]
    place(mast().write('mast'), (-10.6, y, 0))
    m2 = mast().write('mast'); place(m2, (-27.4, y, 0))
    bay = L['PORTAL']['BAY']
    n = round(16.8 / bay)
    for k in range(n):
        place(portal_bay().write('portal-bay'), (-27.4 + k * 16.8 / n, y, 0), 16.8 / n / bay)
    for x in xs:
        top = drop_end().write('drop-end'); place(top, (x, y, 0))
        place(steady().write('steady'), (x + L['WIRE']['STAGGER'], y, 0))
        zt = Z_CATENARY + 0.35 + L['CANTILEVER']['INSULATOR'][1]
        for o in drop().write('drop'):
            o.location = (x, y, zt); o.scale.z = L['PORTAL']['TOP'] - L['PORTAL']['BOOM_H'] - zt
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
cam.location = Vector((1.2, -4.5, 7.4))
cam.rotation_euler = (Vector((1.0, 0, 7.0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 35
scene.render.filepath = os.path.join(OUT, 'arm.jpg')
bpy.ops.render.render(write_still=True)
# A portal's middle drop, close up.
cam.location = Vector((-19.0 + 2.2, -3.2, 7.6))
cam.rotation_euler = (Vector((-19.0, 0, 7.1)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
scene.render.filepath = os.path.join(OUT, 'drop.jpg')
bpy.ops.render.render(write_still=True)

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old.update({k: v for k, v in KIT.items() if k != 'pieces'})
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
