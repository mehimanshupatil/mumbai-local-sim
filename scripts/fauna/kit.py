# Our own birds and street animals (#197), built in Blender: a house crow, a rock dove and a black kite, low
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
# Then the street animals (see below). Writes <out>/<bird>.glb, <animal>[-lying].glb, birds.jpg,
# animals.jpg and kit.blend, and the GLBs and kit.json in <sim>.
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


# ---------------------------------------------------------------- street animals
# A dog, a cow and a cat, each standing (legs swung by the sim to walk) and lying down.
# Coat faces are white, for the sim to tint per animal; nose, hooves, horns keep their own colour.
# UV u says what a vertex belongs to: 0 body, 1 and 2 the two diagonal pairs of legs (which swing
# opposite ways at a trot), 3 the tail; UV v (Blender's, so 1 - v in glTF) is the height a leg
# swings from, or the x a tail sways from.
ANIMALS = {k: v for k, v in L.get('ANIMALS', {}).items() if not k.startswith('_')}

def loft(bm, face, rings, colour_of, cap_start=True, cap_end=True, role=(0.0, 0.0)):
    """Rings of vertices joined into a tube; colour_of(j, i) per quad, j along, i around."""
    vs = [[bm.verts.new(p) for p in ring] for ring in rings]
    n = len(rings[0])
    for j in range(len(vs) - 1):
        for i in range(n):
            face([vs[j][i], vs[j][(i + 1) % n], vs[j + 1][(i + 1) % n], vs[j + 1][i]], colour_of(j, i), role)
    if cap_start:
        c = bm.verts.new(sum((v.co for v in vs[0]), Vector()) / n)
        for i in range(n):
            face([vs[0][(i + 1) % n], vs[0][i], c], colour_of(0, i), role)
    if cap_end:
        c = bm.verts.new(sum((v.co for v in vs[-1]), Vector()) / n)
        for i in range(n):
            face([vs[-1][i], vs[-1][(i + 1) % n], c], colour_of(len(vs) - 2, i), role)
    return vs

def ring_at(centre, along, r_side, r_up, sides):
    """A ring round `centre`, square to `along`, `r_side` wide (y) and `r_up` deep."""
    along = along.normalized()
    side = Vector((0, 1, 0))
    up = along.cross(side).normalized() * -1
    if up.z < 0:
        up = -up
    side = up.cross(along).normalized()
    return [centre + side * math.cos(2 * math.pi * i / sides) * r_side + up * math.sin(2 * math.pi * i / sides) * r_up for i in range(sides)]

def quadruped(name, a, lying):
    C = a['colours']
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    col = bm.loops.layers.color.new('Col')

    def face(vs, colour, role=(0.0, 0.0)):
        f = bm.faces.new(vs)
        for loop in f.loops:
            loop[uvl].uv = role
            loop[col] = srgb(colour)
        return f

    Lb, H, r, lr = a['length'], a['height'], a['girth'], a['leg']
    S = 7
    # The body's middle: over its legs standing, resting on the ground lying down.
    zc = r * 0.95 if lying else H - r * 0.8
    under = lambda j, i: C['belly'] if math.sin(2 * math.pi * (i + 0.5) / S) < -0.3 else C['coat']
    stations = [(-0.5, 0.7), (-0.32, 1.0), (0.05, 0.95), (0.32, 1.0), (0.5, 0.75)]
    rings = []
    for sx, k in stations:
        lift = a['hump'] if (a['hump'] and 0.2 < sx < 0.45) else 0
        rings.append([Vector((sx * Lb, math.cos(2 * math.pi * i / S) * r * k * 0.82,
                              zc + math.sin(2 * math.pi * i / S) * r * k + (lift * max(0, math.sin(2 * math.pi * i / S)) ))) for i in range(S)])
    loft(bm, face, rings, under)
    # Neck and head, up and forward from the shoulders; lying down, the head is held up all the same.
    shoulder = Vector((0.45 * Lb, 0, zc + r * 0.35))
    up = a.get('neckUp', 0.83)
    neck_dir = Vector((0.55, 0, up if not lying else min(up, 0.6)))
    head_at = shoulder + neck_dir * a['neck'] * (1.0 if not lying else 1.1)
    hr = a['headr']
    loft(bm, face, [ring_at(shoulder, neck_dir, r * 0.55, r * 0.6, S), ring_at(head_at, neck_dir, hr * 0.95, hr, S)],
         lambda j, i: C['coat'], cap_start=False, cap_end=False)
    # The head: a wedge to the muzzle, slightly down.
    fwd = Vector((1, 0, -a.get('headDown', 0.35))).normalized()
    muzzle = head_at + fwd * a['head']
    hv = loft(bm, face, [ring_at(head_at - fwd * hr * 0.6, fwd, hr * 0.8, hr * 0.8, S), ring_at(head_at, fwd, hr, hr, S),
                         ring_at(head_at + fwd * a['head'] * 0.6, fwd, hr * 0.62, hr * 0.6, S), ring_at(head_at + fwd * a['head'] * 0.9, fwd, hr * 0.45, hr * 0.42, S),
                         ring_at(muzzle, fwd, hr * 0.38, hr * 0.36, S)],
              lambda j, i: C['nose'] if j == 3 else C['coat'])
    # Ears: upright triangles for the dog and cat, out to the sides for the cow.
    for side in (-1, 1):
        base = head_at + Vector((-hr * 0.2, side * hr * 0.55, hr * 0.6))
        if a['horns']:
            e0 = base + Vector((0, side * a['ears'], -a['ears'] * 0.15))
            e1 = base + Vector((-a['ears'] * 0.3, side * a['ears'] * 0.8, -a['ears'] * 0.35))
        else:
            e0 = base + Vector((-a['ears'] * 0.15, side * a['ears'] * 0.2, a['ears']))
            e1 = base + Vector((-a['ears'] * 0.45, -side * a['ears'] * 0.15, 0))
        v = [bm.verts.new(base), bm.verts.new(e0), bm.verts.new(e1)]
        face(v if side > 0 else v[::-1], C['ears'])
        if a['horns']:
            # A short horn, up and out, curving in.
            hb = head_at + Vector((-hr * 0.1, side * hr * 0.45, hr * 0.8))
            h1 = hb + Vector((0, side * a['horns'] * 0.5, a['horns'] * 0.6))
            h2 = h1 + Vector((a['horns'] * 0.15, -side * a['horns'] * 0.1, a['horns'] * 0.4))
            loft(bm, face, [ring_at(hb, h1 - hb, 0.022, 0.022, 5), ring_at(h1, h2 - hb, 0.014, 0.014, 5), ring_at(h2, h2 - h1, 0.003, 0.003, 5)],
                 lambda j, i: C['horns'], cap_start=False)
    # Legs: tapered, the hooves or paws coloured. Standing, a diagonal pair each way (u 1 and 2), swinging from
    # where they leave the body (v); lying, the front ones stretched forward on the ground and the hind tucked.
    legs = [(0.36, -1, 1), (0.36, 1, 2), (-0.36, -1, 2), (-0.36, 1, 1)]
    top = zc - r * 0.55
    for fx, side, pair in legs:
        x = fx * Lb
        y = side * r * 0.5
        if not lying:
            role = (float(pair), top)
            hoof = lr * 1.6
            pts = [Vector((x, y, top)), Vector((x + (0.02 if fx > 0 else -0.03) * Lb, y, top * 0.45)), Vector((x, y, hoof)), Vector((x, y, 0.0))]
            radii = [lr * 1.5, lr, lr * 0.85, lr * 0.95]
        else:
            role = (0.0, 0.0)
            if fx > 0:
                pts = [Vector((x, y, lr * 1.2)), Vector((x + H * 0.25, y * 0.9, lr)), Vector((x + H * 0.4, y * 0.8, lr)), Vector((x + H * 0.45, y * 0.8, lr))]
            else:
                pts = [Vector((x, y * 1.5, r * 0.6)), Vector((x + H * 0.12, y * 2.1, lr * 1.2)), Vector((x + H * 0.25, y * 1.85, lr)), Vector((x + H * 0.3, y * 1.8, lr))]
            radii = [lr * 1.5, lr * 1.1, lr, lr]
        n = len(pts) - 1
        rings = [ring_at(p, (pts[min(k + 1, n)] - pts[max(k - 1, 0)]), radii[k], radii[k], 5) for k, p in enumerate(pts)]
        loft(bm, face, rings, lambda j, i: C['paws'] if j == 2 else C['coat'], cap_start=False, role=role)
    # The tail: from the rump, curled up over the back (the dog), hanging (the cow, with a dark switch), or held low (the cat).
    root = Vector((-0.5 * Lb, 0, zc + r * 0.5))
    T = a['tail']
    if a['curl'] > 0.5:
        pts = [root, root + Vector((-T * 0.25, 0, T * 0.45)), root + Vector((-T * 0.05, 0.02, T * 0.75)), root + Vector((T * 0.2, 0.04, T * 0.7))]
    elif a['horns'] and not lying:
        pts = [root, root + Vector((-T * 0.08, 0, -T * 0.4)), root + Vector((-T * 0.1, 0, -T * 0.8)), root + Vector((-T * 0.1, 0, -T * 1.0))]
    else:
        drop = 0.6 if not lying else 0.05
        pts = [root, root + Vector((-T * 0.4, 0, -T * 0.2 * drop)), root + Vector((-T * 0.75, 0.03, -T * 0.25 * drop)), root + Vector((-T, 0.08, -T * 0.05))]
    tr = max(lr * 0.7, 0.012)
    rings = [ring_at(p, pts[min(k + 1, 3)] - pts[max(k - 1, 0)], tr * (1 - k * 0.22), tr * (1 - k * 0.22), 5) for k, p in enumerate(pts)]
    loft(bm, face, rings, lambda j, i: C.get('switch', C['coat']) if (a['horns'] and j == 2) else C['coat'], cap_start=False, role=(3.0, root.x))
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
animals = {}
arow = 0.0
for name, a in ANIMALS.items():
    info_a = {'length': a['length'], 'height': a['height']}
    for pose in ('', '-lying'):
        o = quadruped(name + pose, a, bool(pose))
        if not ONLY or name in ONLY:
            export(o, os.path.join(SIM, name + pose + '.glb'))
            shutil.copyfile(os.path.join(SIM, name + pose + '.glb'), os.path.join(OUT, name + pose + '.glb'))
        info_a['tris' + ('Lying' if pose else '')] = sum(len(p.vertices) - 2 for p in o.data.polygons)
        o.location = (arow, 7.5 if pose else 6.0, 0)
    print('ANIMAL', name, info_a['tris'], info_a['trisLying'])
    animals[name] = info_a
    arow += a['length'] * 2 + 0.6
json.dump({
    '_': 'Our own birds (pnpm bake:fauna): <name>.glb, x forward, y up in glTF, wings along z, feet at the origin; uv.x is how far out along a wing (0 body, 1 tip); shoulder is where the wings start, metres from the middle.',
    'birds': info,
    'animals': animals,
    '_animals': 'Street animals: <name>.glb standing, <name>-lying.glb lying down; feet at the origin, facing +x. uv.x: 0 body, 1 and 2 a diagonal pair of legs each, 3 the tail; uv.y in glTF is 1 minus the height a leg swings from, or 1 minus the x a tail sways from. Coat faces are white, for tinting.',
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
# The animals, standing and lying, from the side and above.
cam.data.lens = 28
cam.location = (arow / 2 - 0.6, -0.2, 2.6)
cam.rotation_euler = (math.radians(68), 0, 0)
bpy.ops.mesh.primitive_plane_add(size=40, location=(arow / 2, 8, 0))
ground = bpy.data.materials.new('ground')
ground.use_nodes = True
next(n for n in ground.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = srgb('8a8478')
bpy.context.object.data.materials.append(ground)
scene.render.filepath = os.path.join(OUT, 'animals.jpg')
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
