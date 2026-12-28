# Our own trees (#197), built in Blender: the kinds along Mumbai's streets and in its parks
# (rain tree, gulmohar, peepal, banyan, false ashoka, coconut palm, a shrub), shaped from
# their common look, not copied from any model or photo.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [species ...]
#
# First the leaf atlas: a tile per kind of spray, a twig with its leaves drawn as small
# flat meshes and rendered straight down, alpha 0 between them. Then each tree: a trunk and
# branches of tapered cylinders, and its canopy as leaf cards (quads into a tile of the
# atlas) scattered through lumps round the crown, each card's normals bent out from the
# crown's middle, so the canopy shades as one soft mass. A far version keeps the trunk and
# makes the canopy a few low blobs. Material names are what the sim keys on: `bark`,
# `leaves` (UVs into the atlas, which the sim loads once) and `canopy_<species>` (the far blobs).
#
# Writes <out>/leaves.png, <species>.glb, kit.blend and trees.jpg, and <sim>/leaves.png,
# <species>.glb, <species>-far.glb and kit.json.
import bpy, bmesh, json, math, os, random, shutil, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
ONLY = argv[2:]
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
SP = {k: v for k, v in L['SPECIES'].items() if not k.startswith('_')}
COL = L['COLOURS']
LV = L['LEAVES']
TILES = LV['tiles']
COLS = LV['cols']
ROWS = math.ceil(len(TILES) / COLS)
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)

def clear():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'Standard'
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('METAL', 'OPTIX', 'CUDA', 'HIP'):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = True
                scene.cycles.device = 'GPU'
                break
        except TypeError:
            continue
except KeyError:
    pass

# ---------------------------------------------------------------- the leaf atlas
def emission(name, hex_):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    em = t.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = srgb(hex_)
    out = next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL')
    t.links.new(em.outputs['Emission'], out.inputs['Surface'])
    return m

MATS = {}
def flat(hex_):
    if hex_ not in MATS:
        MATS[hex_] = emission('leaf_' + hex_, hex_)
    return MATS[hex_]

def leaf_mesh(bm, shape, at, angle, length, width, z):
    """A leaf as a flat fan: its outline by kind, from its stalk at `at`, pointing at `angle`."""
    n = 10
    pts = []
    for i in range(n + 1):
        t = i / n
        if shape == 'heart':
            # Wide near the stalk, a long drip tip.
            w = width * (math.sin(math.pi * min(1, t * 1.25)) * (1 - t) ** 0.3) if t < 0.95 else 0
        elif shape == 'narrow':
            w = width * math.sin(math.pi * t) ** 0.8
        else:
            w = width * math.sin(math.pi * t)
        pts.append((t * length, w / 2))
    outline = [p for p in pts] + [(x, -y) for x, y in reversed(pts[1:-1])]
    c, s = math.cos(angle), math.sin(angle)
    verts = [bm.verts.new((at[0] + x * c - y * s, at[1] + x * s + y * c, z)) for x, y in outline]
    bm.faces.new(verts)

def spray(kind, x0, y0):
    """One tile's spray, in the unit square at (x0, y0): twigs and their leaves, by kind."""
    rnd = random.Random(hash(kind) & 0xffff)
    greens = COL[kind if kind in COL else 'fine']
    groups = {h: bmesh.new() for h in greens}
    twig = bmesh.new()
    def stick(a, b, w):
        d = Vector((b[0] - a[0], b[1] - a[1], 0))
        nrm = Vector((-d.y, d.x, 0)).normalized() * w / 2
        vs = [twig.verts.new((a[0] + nrm.x, a[1] + nrm.y, 0.01)), twig.verts.new((b[0] + nrm.x, b[1] + nrm.y, 0.01)),
              twig.verts.new((b[0] - nrm.x, b[1] - nrm.y, 0.01)), twig.verts.new((a[0] - nrm.x, a[1] - nrm.y, 0.01))]
        twig.faces.new(vs)
    z = [0.02]
    def leaf(shape, at, ang, ln, wd):
        z[0] += 0.0005
        leaf_mesh(groups[rnd.choice(greens)], shape, at, ang, ln, wd, z[0])
    if kind in ('fine', 'gulmohar'):
        # Bipinnate: stems fanning out, each with pairs of tiny leaflets.
        for k in range(12):
            ang = k * 0.524 + rnd.uniform(-0.2, 0.2)
            start = (0.5 + rnd.uniform(-0.08, 0.08), 0.5 + rnd.uniform(-0.08, 0.08))
            ln = rnd.uniform(0.3, 0.45)
            end = (start[0] + math.cos(ang) * ln, start[1] + math.sin(ang) * ln)
            stick(start, end, 0.006)
            for j in range(14):
                t = 0.1 + j / 14 * 0.88
                p = (start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t)
                for side in (-1, 1):
                    a = ang + side * 1.2
                    leaf('oval', p, a, 0.06 if kind == 'fine' else 0.05, 0.024)
        if kind == 'gulmohar':
            flowers = {h: bmesh.new() for h in COL['gulmohar_flowers']}
            for _ in range(5):
                cx, cy = rnd.uniform(0.2, 0.8), rnd.uniform(0.2, 0.8)
                for _ in range(9):
                    h = rnd.choice(COL['gulmohar_flowers'])
                    p = (cx + rnd.uniform(-0.06, 0.06), cy + rnd.uniform(-0.06, 0.06))
                    for petal in range(5):
                        leaf_mesh(flowers[h], 'oval', p, petal * 1.256 + rnd.uniform(0, 1), 0.03, 0.026, 0.05)
            groups.update({'f' + h: b for h, b in flowers.items()})
            for h in COL['gulmohar_flowers']:
                MATS['f' + h] = flat(h)
    elif kind in ('heart', 'broad', 'shrub', 'mangrove'):
        n = {'heart': 46, 'broad': 40, 'shrub': 60, 'mangrove': 70}[kind]
        size = {'heart': (0.22, 0.15), 'broad': (0.24, 0.14), 'shrub': (0.15, 0.09), 'mangrove': (0.13, 0.06)}[kind]
        stems = [(rnd.uniform(0.25, 0.75), rnd.uniform(0.25, 0.75)) for _ in range(3)]
        for a, b in zip(stems, stems[1:] + stems[:1]):
            stick(a, b, 0.012)
        for _ in range(n):
            base = rnd.choice(stems)
            ang = rnd.uniform(0, 2 * math.pi)
            r = rnd.uniform(0.02, 0.26)
            at = (base[0] + math.cos(ang) * r, base[1] + math.sin(ang) * r)
            sc = rnd.uniform(0.75, 1.15)
            leaf('heart' if kind == 'heart' else 'oval', at, ang, size[0] * sc, size[1] * sc)
    elif kind == 'narrow':
        # Long wavy drooping leaves hanging from a central stem, top to bottom of the tile.
        stick((0.5, 0.98), (0.5, 0.05), 0.012)
        for j in range(22):
            y = 0.95 - j * 0.04
            for side in (-1, 1):
                ang = -math.pi / 2 + side * rnd.uniform(0.35, 0.6)
                leaf('narrow', (0.5, y), ang, rnd.uniform(0.24, 0.34), 0.05)
    elif kind == 'frond':
        # A whole palm frond lying along the tile from bottom (its base) to top.
        stick((0.5, 0.02), (0.5, 0.98), 0.018)
        for j in range(38):
            t = 0.06 + j / 38 * 0.9
            ln = 0.36 * math.sin(math.pi * (0.15 + t * 0.8))
            for side in (-1, 1):
                ang = math.pi / 2 + side * (1.1 - t * 0.5)
                leaf('narrow', (0.5, t), ang + rnd.uniform(-0.05, 0.05), ln, 0.022)
    # Into objects, offset into the tile.
    objs = []
    def to_obj(bm_, mat):
        me = bpy.data.meshes.new('spray')
        bm_.to_mesh(me)
        bm_.free()
        o = bpy.data.objects.new('spray', me)
        scene.collection.objects.link(o)
        o.location = (x0, y0, 0)
        o.data.materials.append(mat)
        objs.append(o)
    for h, b in groups.items():
        to_obj(b, MATS[h] if h.startswith('f') else flat(h))
    to_obj(twig, flat(COL['twig']))
    return objs

def leaf_atlas():
    clear()
    for i, kind in enumerate(TILES):
        spray(kind, (i % COLS) * 1.0, (ROWS - 1 - i // COLS) * 1.0)
    scene.render.film_transparent = True
    scene.cycles.samples = 8
    scene.render.resolution_x = COLS * LV['px']
    scene.render.resolution_y = ROWS * LV['px']
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = max(COLS, ROWS)
    cam.location = (COLS / 2, ROWS / 2, 5)
    scene.camera = cam
    scene.render.filepath = os.path.join(OUT, 'leaves.png')
    bpy.ops.render.render(write_still=True)
    shutil.copyfile(scene.render.filepath, os.path.join(SIM, 'leaves.png'))
    scene.render.film_transparent = False

# ---------------------------------------------------------------- trees
def principled(name, hex_, rough=0.9):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = srgb(hex_)
    b.inputs['Roughness'].default_value = rough
    return m

def leaves_material():
    m = bpy.data.materials.get('leaves')
    if m:
        return m
    m = bpy.data.materials.new('leaves')
    m.use_nodes = True
    t = m.node_tree
    b = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    img = t.nodes.new('ShaderNodeTexImage')
    img.image = bpy.data.images.load(os.path.join(OUT, 'leaves.png'))
    t.links.new(img.outputs['Color'], b.inputs['Base Color'])
    t.links.new(img.outputs['Alpha'], b.inputs['Alpha'])
    b.inputs['Roughness'].default_value = 0.85
    if hasattr(m, 'blend_method'):
        m.blend_method = 'CLIP'
    return m

def tile_uv(kind):
    i = TILES.index(kind)
    u0 = (i % COLS) / COLS
    v0 = (ROWS - 1 - i // COLS) / ROWS
    return u0, v0, 1 / COLS, 1 / ROWS

def mean_colour(kind):
    hs = COL[kind]
    cs = [srgb(h) for h in hs]
    lin = [sum(c[i] for c in cs) / len(cs) for i in range(3)]
    # Back to sRGB hex, a little darker: a canopy's inside is in its own shade.
    return '%02x%02x%02x' % tuple(round(255 * ((v * 0.8) * 12.92 if v * 0.8 <= 0.0031308 else 1.055 * (v * 0.8) ** (1 / 2.4) - 0.055)) for v in lin)

def tapered(bm, a, b, r0, r1, sides=6):
    """A tapered cylinder from a to b, its ends open (they hide in the trunk or the canopy)."""
    a, b = Vector(a), Vector(b)
    d = (b - a)
    if d.length < 1e-6:
        return
    z = d.normalized()
    x = z.orthogonal().normalized()
    y = z.cross(x)
    ring = lambda c, r: [bm.verts.new(c + (x * math.cos(2 * math.pi * k / sides) + y * math.sin(2 * math.pi * k / sides)) * r) for k in range(sides)]
    ra, rb = ring(a, r0), ring(b, r1)
    for k in range(sides):
        bm.faces.new((ra[k], ra[(k + 1) % sides], rb[(k + 1) % sides], rb[k]))

def card(bm, uvl, centre, normal, size, kind, rnd, up=None, crown=None, stretch=1.0):
    """A leaf card: a quad facing about `normal`, its UVs on the kind's tile, its normals out from the crown."""
    n = Vector(normal).normalized()
    t = (up if up is not None else n.orthogonal()).normalized()
    t = (t - n * t.dot(n)).normalized() if abs(t.dot(n)) < 0.99 else n.orthogonal().normalized()
    rot = Matrix.Rotation(rnd.uniform(-math.pi, math.pi) if up is None else 0, 3, n)
    t = rot @ t
    s = n.cross(t)
    h = size / 2
    c = Vector(centre)
    corners = [c - s * h - t * h * stretch, c + s * h - t * h * stretch, c + s * h + t * h * stretch, c - s * h + t * h * stretch]
    vs = [bm.verts.new(p) for p in corners]
    f = bm.faces.new(vs)
    u0, v0, du, dv = tile_uv(kind)
    for loop, (u, v) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uvl].uv = (u0 + (0.01 + u * 0.98) * du, v0 + (0.01 + v * 0.98) * dv)
    return f, (Vector(crown) if crown is not None else c)

def finish(name, bm, cards, material_index_of):
    """Mesh from bmesh, each card's normals out from its crown point."""
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return o

def build(name, s):
    rnd = random.Random(name)
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    bark_faces_end = 0
    H = s['height']
    crowns = []   # (face, crown point) for every card
    if 'fronds' in s:
        # A coconut palm: a leaning, gently curving trunk, a crown of arching fronds.
        lean = s['lean']
        dirn = Vector((math.cos(rnd.uniform(0, 6.28)), math.sin(rnd.uniform(0, 6.28)), 0))
        pts = []
        for i in range(9):
            t = i / 8
            pts.append(Vector((0, 0, H * t)) + dirn * (H * lean * t * t))
        for a, b in zip(pts, pts[1:]):
            tapered(bm, a, b, s['trunk'] * 1.25, s['trunk'], 8)
        top = pts[-1]
        bark_faces_end = len(bm.faces)
        for k in range(s['fronds']):
            ang = 2 * math.pi * k / s['fronds'] + rnd.uniform(-0.15, 0.15)
            rise = rnd.uniform(-0.2, 0.7)
            out = Vector((math.cos(ang), math.sin(ang), 0))
            L_ = s['frond'] * rnd.uniform(0.8, 1.1)
            # Two segments arching up then drooping, each a card on the frond tile's half.
            mid = top + out * L_ * 0.5 + Vector((0, 0, L_ * 0.25 * rise + 0.3))
            end = top + out * L_ + Vector((0, 0, L_ * (0.25 * rise - 0.45)))
            for (a, b, v_lo, v_hi) in ((top, mid, 0.0, 0.5), (mid, end, 0.5, 1.0)):
                along = (b - a)
                side = along.cross(Vector((0, 0, 1))).normalized()
                n = side.cross(along).normalized()
                if n.z < 0:
                    n = -n
                w = L_ * 0.42
                cs = [a - side * w / 2, a + side * w / 2, b + side * w / 2, b - side * w / 2]
                vs = [bm.verts.new(p) for p in cs]
                f = bm.faces.new(vs)
                u0, v0, du, dv = tile_uv('frond')
                for loop, (u, v) in zip(f.loops, ((0, v_lo), (1, v_lo), (1, v_hi), (0, v_hi))):
                    loop[uvl].uv = (u0 + (0.01 + u * 0.98) * du, v0 + (0.01 + v * 0.98) * dv)
                crowns.append((f, top - Vector((0, 0, 1.0))))
        blobs = [(top + Vector((0, 0, 0.3)), Vector((s['frond'] * 0.8, s['frond'] * 0.8, 1.2)))]
    elif 'column' in s:
        # False ashoka: a thin trunk inside a tall narrow cone of drooping cards.
        tapered(bm, (0, 0, 0), (0, 0, H), s['trunk'], 0.04, 6)
        bark_faces_end = len(bm.faces)
        r0, r1 = s['column']
        for _ in range(s['cards']):
            t = rnd.uniform(0.04, 1.0) ** 0.8
            z = s['bole'] + (H - s['bole']) * t
            r = (r0 + (r1 - r0) * t) * rnd.uniform(0.55, 1.05)
            ang = rnd.uniform(0, 2 * math.pi)
            p = Vector((math.cos(ang) * r, math.sin(ang) * r, z))
            out = Vector((math.cos(ang), math.sin(ang), 0))
            f, crown = card(bm, uvl, p, out, s['card'] * rnd.uniform(0.8, 1.1), s['leaf'], rnd, up=Vector((0, 0, 1)), crown=(0, 0, z), stretch=1.3)
            crowns.append((f, crown))
        blobs = [(Vector((0, 0, s['bole'] + (H - s['bole']) * f)), Vector((r0 * (1.05 - f * 0.7), r0 * (1.05 - f * 0.7), (H - s['bole']) * 0.22))) for f in (0.15, 0.45, 0.75)]
    else:
        # A broadleaf: a trunk to the bole, branches out to lumps round the crown, cards through each lump.
        rx, ry = s['canopy']
        cz = H - ry
        top = Vector((0, 0, s['bole']))
        if not s.get('stems'):
            tapered(bm, (0, 0, 0), top, s['trunk'] * 1.15, s['trunk'], 8)
        lumps = []
        for k in range(s['lumps']):
            ang = 2 * math.pi * k / s['lumps'] + rnd.uniform(-0.3, 0.3)
            r = rx * rnd.uniform(0.35, 0.7) if k else 0.0
            c = Vector((math.cos(ang) * r, math.sin(ang) * r, cz + rnd.uniform(-0.3, 0.5) * ry * (0.4 if r else 0)))
            size = Vector((rx * rnd.uniform(0.45, 0.6), rx * rnd.uniform(0.45, 0.6), ry * rnd.uniform(0.55, 0.8)))
            lumps.append((c, size))
        for c, _ in lumps[:s.get('branches', 0) or 0] + lumps[1:1]:
            mid = Vector((c.x * 0.45, c.y * 0.45, (top.z + c.z) / 2))
            tapered(bm, top, mid, s['trunk'] * 0.6, s['trunk'] * 0.35, 6)
            tapered(bm, mid, Vector((c.x * 0.85, c.y * 0.85, c.z - 0.2)), s['trunk'] * 0.35, s['trunk'] * 0.12, 5)
        # Several stems leaning out from the foot, each up into a lump (a mangrove's habit).
        for c, _ in lumps[:s.get('stems', 0)]:
            foot = Vector((rnd.uniform(-0.3, 0.3), rnd.uniform(-0.3, 0.3), -0.1))
            mid = Vector((c.x * 0.5, c.y * 0.5, s['bole'] * 1.4))
            tapered(bm, foot, mid, s['trunk'], s['trunk'] * 0.7, 5)
            tapered(bm, mid, Vector((c.x * 0.8, c.y * 0.8, c.z - 0.2)), s['trunk'] * 0.7, s['trunk'] * 0.25, 4)
        # Pencil roots out of the mud, thinning out from the stems.
        for k in range(s.get('pegs', 0)):
            ang = rnd.uniform(0, 2 * math.pi)
            r = rx * 1.15 * math.sqrt(rnd.random())
            x, y = math.cos(ang) * r, math.sin(ang) * r
            tapered(bm, (x, y, -0.05), (x + rnd.uniform(-0.02, 0.02), y + rnd.uniform(-0.02, 0.02), rnd.uniform(0.12, 0.3)), 0.018, 0.006, 3)
        for k in range(s.get('roots', 0)):
            ang = rnd.uniform(0, 2 * math.pi)
            r = rx * rnd.uniform(0.3, 0.8)
            x, y = math.cos(ang) * r, math.sin(ang) * r
            tapered(bm, (x, y, cz - ry * 0.4), (x + rnd.uniform(-0.2, 0.2), y + rnd.uniform(-0.2, 0.2), -0.1), 0.06, 0.05 + rnd.random() * 0.08, 5)
        bark_faces_end = len(bm.faces)
        per = s['cards'] / sum(sz.x * sz.y * sz.z for _, sz in lumps)
        for c, size in lumps:
            n = max(4, round(per * size.x * size.y * size.z))
            for _ in range(n):
                # Toward the lump's surface: that is where the leaves are.
                d = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized()
                r = rnd.uniform(0.55, 1.0) ** 0.5
                p = c + Vector((d.x * size.x, d.y * size.y, d.z * size.z)) * r
                if p.z < s['bole'] + 0.3:
                    continue
                out = (p - Vector((0, 0, cz))).normalized()
                nrm = (out + Vector((rnd.gauss(0, 0.6), rnd.gauss(0, 0.6), rnd.gauss(0, 0.6)))).normalized()
                f, crown = card(bm, uvl, p, nrm, s['card'] * rnd.uniform(0.75, 1.15), s['leaf'], rnd, crown=(0, 0, cz - ry * 0.3))
                crowns.append((f, crown))
        blobs = lumps
    # Materials by face: bark first, then the cards.
    for i, f in enumerate(bm.faces):
        f.material_index = 0 if i < bark_faces_end else 1
    bm.normal_update()
    crown_of = {f.index: c for f, c in crowns}
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(principled('bark_' + name, s['bark']))
    me.materials.append(leaves_material())
    # Each card's corners' normals out from its crown point (bark keeps its own).
    normals = []
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            if poly.material_index == 1 and poly.index in crown_of:
                normals.append(tuple((v - crown_of[poly.index]).normalized()))
            else:
                normals.append(tuple(poly.normal))
    me.normals_split_custom_set(normals)
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return o, blobs

def build_far(name, s, blobs):
    """The far version: the trunk, and the canopy as a few low blobs."""
    bm = bmesh.new()
    H = s['height']
    if 'fronds' in s:
        tapered(bm, (0, 0, 0), blobs[0][0], s['trunk'] * 1.2, s['trunk'], 5)
    elif 'column' in s:
        # Up through the column, so no gap shows under its lowest blob.
        tapered(bm, (0, 0, 0), (0, 0, H * 0.8), s['trunk'] * 1.1, s['trunk'] * 0.5, 5)
    else:
        # The trunk to the bole, then a branch up into each of the biggest blobs, as the near tree's
        # branches reach its lumps: the canopy rests on them rather than floating over the trunk.
        top = Vector((0, 0, s['bole']))
        tapered(bm, (0, 0, 0), top, s['trunk'] * 1.1, s['trunk'] * 0.9, 5)
        big = sorted(blobs, key=lambda b: -b[1].x * b[1].y * b[1].z)[:4]
        for c, _ in big:
            tapered(bm, top, c, s['trunk'] * 0.5, s['trunk'] * 0.2, 4)
    n_bark = len(bm.faces)
    # The biggest few blobs carry the shape from afar (`far_blobs`, all if unset).
    keep = sorted(blobs, key=lambda b: -b[1].x * b[1].y * b[1].z)[:s.get('far_blobs', len(blobs))]
    for c, size in keep:
        ret = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
        for v in ret['verts']:
            v.co = Vector((v.co.x * size.x, v.co.y * size.y, v.co.z * size.z * (0.6 if 'fronds' in s else 1))) + c
    for i, f in enumerate(bm.faces):
        f.material_index = 0 if i < n_bark else 1
    bm.normal_update()
    me = bpy.data.meshes.new(name + '-far')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(principled('bark_' + name, s['bark']))
    # Its own green, as kit.json gives the sim (which keys on the name's `canopy`).
    me.materials.append(principled('canopy_' + name, mean_colour(s['leaf'])))
    me.shade_smooth()
    o = bpy.data.objects.new(name + '-far', me)
    scene.collection.objects.link(o)
    return o

def export(o, path):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_normals=True,
                              export_image_format='NONE', export_apply=True)

# ---------------------------------------------------------------- run
species = [k for k in SP if not ONLY or k in ONLY]
if not ONLY or 'leaves' in ONLY:
    leaf_atlas()
clear()
info = {}
row = 0.0
for name in SP:
    s = SP[name]
    o, blobs = build(name, s)
    far = build_far(name, s, blobs)
    if name in species:
        export(o, os.path.join(SIM, name + '.glb'))
        shutil.copyfile(os.path.join(SIM, name + '.glb'), os.path.join(OUT, name + '.glb'))
        export(far, os.path.join(SIM, name + '-far.glb'))
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    ftris = sum(len(p.vertices) - 2 for p in far.data.polygons)
    reach = max((Vector((v.co.x, v.co.y)).length for v in o.data.vertices), default=1)
    info[name] = {'height': s['height'], 'reach': round(reach, 2), 'canopy': mean_colour(s['leaf']), 'tris': tris, 'farTris': ftris}
    print('TREE', name, tris, ftris)
    # Laid out side by side for the kit and its render.
    o.location.x = row
    far.location = (row, 25, 0)
    row += max(8.0, reach * 2.2)
json.dump({
    '_': 'Our own trees (pnpm bake:flora): each species near (<name>.glb, leaf cards on leaves.png) and far (<name>-far.glb, canopy blobs coloured `canopy`). reach is how far its canopy spreads from the trunk.',
    'atlas': {'cols': COLS, 'rows': ROWS, 'tiles': TILES},
    'species': info,
}, open(os.path.join(SIM, 'kit.json'), 'w'), indent=2)

# A render of them all, under a sun and the sky.
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
bg.inputs['Color'].default_value = (0.7, 0.8, 1.0, 1)
bg.inputs['Strength'].default_value = 0.8
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.5
sun.rotation_euler = (math.radians(50), 0, math.radians(30))
scene.collection.objects.link(sun)
bpy.ops.mesh.primitive_plane_add(size=400, location=(row / 2, 10, 0))
bpy.context.object.data.materials.append(principled('ground', '7d7a62'))
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
cam.data.lens = 22
cam.location = (row / 2, -row * 0.75, 12)
cam.rotation_euler = (math.radians(82), 0, 0)
scene.camera = cam
scene.cycles.samples = L['SAMPLES']
scene.render.resolution_x, scene.render.resolution_y = 1920, 720
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.filepath = os.path.join(OUT, 'trees.jpg')
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
