# Our own railway bridge kit (#122), built in Blender from layout.json: an open-deck
# plate-girder bridge a track to each, after the maintainer's photos of the Mahim creek
# bridge. No drawing is copied.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Each piece in its own frame: Blender x across the track (its centre at 0), y along it
# from 0, z up from the rail foot (the sleepers' top). three.js (x, y, z) = Blender (x, z, -y).
# The sim stretches a span along y to the span it fills, and a pier or abutment down z
# to the water or ground.
#
# Pieces: span (one track's girders, sleepers, guard rails and walkway), pier-cap (bed blocks
# and capping, fixed), pier and abutment (one metre tall, stretched down by the sim); and a
# creek's (after the Bhayander bridge over Vasai creek): creek-span (a ballasted concrete
# deck across its tracks, white railings), creek-cap, creek-column (stretched), creek-drum;
# a short bridge's precast slabs (slab-span, slab-cap, slab-pier); and an old bridge's
# masonry pier (stone-pier, the old Vaitarna bridge); and the Harbour flyover's through
# truss over the Western line (truss-bay, a bay of it on the creek deck's floor).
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
def mat(name, hex_, rough=0.8, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(hex_)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    MATS[name] = m

mat('girder', '5f7f93', 0.6, 0.4)       # the blue-grey paint on the girders (Mahim photos)
mat('girder_dark', '45606f', 0.65, 0.4) # cross frames and stiffeners, in shadow
mat('sleeper', '3b3a37', 0.7, 0.5)      # steel channel sleepers
mat('guard', '6d6a64', 0.4, 0.8)        # guard rails, worn steel
mat('walkway', '8a5a3c', 0.8, 0.3)      # the rust-brown plate between the rails
mat('concrete', 'a29d92', 0.95)
mat('concrete_dark', '7a766d', 0.95)    # the wet foot of a pier
mat('abutment_paint', '6f8d9b', 0.9)    # abutments painted the girders' blue (Mahim photo 2)
mat('deck_paint', '9fb0ba', 0.85)       # the creek bridge's pale grey-blue deck (Bhayander photo)
mat('deck_under', '7f8f98', 0.9)
mat('walkway_slab', '8d8b87', 0.95)    # the creek deck's walkway slabs: concrete, a cooler grey a shade darker than the ballast (cab ride)
mat('railing_white', 'e6e8e6', 0.5, 0.2)
mat('drum', '8d8a82', 0.95)             # the drum pier, darker where the tide reaches
mat('slab', 'b2ada2', 0.95)             # precast slabs, fresh concrete
mat('stone', '55524b', 0.95)            # the old Vaitarna bridge's masonry piers
mat('stone_wet', '3a3833', 0.95)
mat('truss', '8b969b', 0.55, 0.5)       # the flyover's through truss, grey (cab ride)

class Build:
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, lo, hi, top_dx=0.0, bottom=True):
        """An axis box from lo to hi; top_dx shifts its top face's -x edge down (a slope)."""
        bm = self.get(m)
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        b = [bm.verts.new(p) for p in ((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0))]
        t = [bm.verts.new(p) for p in ((x0, y0, z1 - top_dx), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1 - top_dx))]
        if bottom:
            bm.faces.new(b[::-1])
        bm.faces.new(t)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((b[i], b[j], t[j], t[i]))

    def bar(self, m, a, c, w):
        """A square bar w thick from a to c, in the x-z plane (its width along y)."""
        bm = self.get(m)
        dx, dz = c[0] - a[0], c[2] - a[2]
        n = math.hypot(dx, dz) or 1
        px, pz = -dz / n * w / 2, dx / n * w / 2
        ring = lambda p: [bm.verts.new((p[0] + sx * px, p[1] + sy * w / 2, p[2] + sx * pz)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        r0, r1 = ring(a), ring(c)
        bm.faces.new(r0[::-1])
        bm.faces.new(r1)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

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

KIT = {'pieces': {}}

def span():
    S = L['SPAN']; b = Build()
    l, g, d = S['L'], S['GAP'], S['DEPTH']
    fw, ft = S['FLANGE']
    sl = S['SLEEPER_SIZE']
    top = -sl[2]                                   # the girders' top, under the sleepers
    for sx in (1, -1):
        x = sx * g / 2
        b.box('girder', (x - fw / 2, 0, top - ft), (x + fw / 2, l, top))                  # top flange
        b.box('girder', (x - fw / 2, 0, top - d), (x + fw / 2, l, top - d + ft))          # bottom flange
        b.box('girder', (x - S['WEB'] / 2, 0, top - d + ft), (x + S['WEB'] / 2, l, top - ft))  # web
        # Stiffeners down the web, both faces.
        n = int(l / S['STIFF'])
        for i in range(n + 1):
            y = i * l / n
            for face in (1, -1):
                x0 = x + face * S['WEB'] / 2
                b.box('girder_dark', (min(x0, x0 + face * S['STIFF_W']), y - 0.008, top - d + ft),
                      (max(x0, x0 + face * S['STIFF_W']), y + 0.008, top - ft), bottom=False)
    # Cross frames between the girders: a top and bottom strut and an X.
    n = max(1, round(l / S['FRAME']))
    w = S['FRAME_BAR']; xa, xb = -g / 2 + S['WEB'], g / 2 - S['WEB']
    for i in range(n + 1):
        y = i * l / n
        b.bar('girder_dark', (xa, y, top - ft - w), (xb, y, top - ft - w), w)
        b.bar('girder_dark', (xa, y, top - d + ft + w), (xb, y, top - d + ft + w), w)
        b.bar('girder_dark', (xa, y, top - ft - w), (xb, y, top - d + ft + w), w * 0.8)
        b.bar('girder_dark', (xa, y, top - d + ft + w), (xb, y, top - ft - w), w * 0.8)
    # Steel sleepers straight on the girders.
    k = int(l / S['SLEEPER'])
    for i in range(k):
        y = (i + 0.5) * l / k
        b.box('sleeper', (-sl[0] / 2, y - sl[1] / 2, -sl[2]), (sl[0] / 2, y + sl[1] / 2, 0))
    # Guard rails inside the running rails, and the walkway plate down the middle.
    gw, gh = S['GUARD_SIZE']
    for sx in (1, -1):
        x = sx * (S['GAUGE'] / 2 - S['GUARD'])
        b.box('guard', (x - gw / 2, 0, 0), (x + gw / 2, l, gh))
    b.box('walkway', (-S['WALK'] / 2, 0, 0.002), (S['WALK'] / 2, l, 0.002 + S['WALK_T']))
    KIT['pieces']['span'] = {'length': l, 'depth': d + sl[2], 'gap': g}
    return b

def pier_cap():
    """The bed blocks under each girder and the capping slab: fixed, at the girders' seat."""
    P = L['PIER']; b = Build(); S = L['SPAN']
    seat = -S['SLEEPER_SIZE'][2] - S['DEPTH']      # the girders' underside
    cw, cd, ch = P['CAP']
    for sx in (1, -1):
        x = sx * S['GAP'] / 2
        b.box('concrete', (x - cw / 2, -cd / 2, seat - ch), (x + cw / 2, cd / 2, seat))
    o = P['CAP_OVER']
    b.box('concrete', (-P['W'] / 2 - o, -P['D'] / 2 - o, seat - ch - 0.25), (P['W'] / 2 + o, P['D'] / 2 + o, seat - ch))
    KIT['pieces']['pier-cap'] = {'bottom': seat - ch - 0.25, 'seat': seat}
    return b

def pier():
    """The pier's body, one metre from z 0 down: the sim stands it under the cap and
    stretches it down to the water or ground, its lower part darkened by the water."""
    P = L['PIER']; b = Build()
    w, d = P['W'], P['D']
    b.box('concrete', (-w / 2, -d / 2, -0.45), (w / 2, d / 2, 0), bottom=False)
    b.box('concrete_dark', (-w / 2, -d / 2, -1), (w / 2, d / 2, -0.45), bottom=True)
    KIT['pieces']['pier'] = {'height': 1}
    return b

def abutment():
    """An abutment across one track's end, one metre from z 0 down (stretched like a pier):
    the wall faces the span (+y), wing walls run back (-y) into the embankment."""
    A = L['ABUTMENT']; b = Build()
    w, t = A['W'], A['T']
    b.box('abutment_paint', (-w / 2, -t, -1), (w / 2, 0, 0))
    wl, wt = A['WING']
    b.box('abutment_paint', (w / 2 - wt, -t - wl, -1), (w / 2, -t, 0))
    b.box('abutment_paint', (-w / 2, -t - wl, -1), (-w / 2 + wt, -t, 0))
    KIT['pieces']['abutment'] = {'width': w, 'height': 1}
    return b

def creek_span(walkway=True, key='creek-span'):
    """One creek span across its tracks: the deck with a narrower soffit, a concrete walkway
    along each edge, above the ballast's slope, and on it a kerb and white pipe railings
    (posts every POST, two rails)."""
    C = L['CREEK']; b = Build()
    l, w, d, top = C['L'], C['W'], C['DEPTH'], C['DECK_TOP']
    si = C['SOFFIT_IN']
    b.box('deck_paint', (-w / 2, 0, top - 0.5), (w / 2, l, top))
    b.box('deck_under', (-w / 2 + si, 0, top - d), (w / 2 - si, l, top - 0.5), bottom=True)
    kw, kh = C['KERB']
    n = int(l / C['POST'])
    ww, wt = (C['WALKWAY'], C['WALKWAY_TOP']) if walkway else (0, top)
    for sx in (1, -1):
        if walkway:
            edge = sx * w / 2
            inner = sx * (w / 2 - kw - ww)
            b.box('walkway_slab', (min(edge, inner), 0, top), (max(edge, inner), l, wt))
        x0 = sx * (w / 2 - kw / 2)
        b.box('deck_paint', (x0 - kw / 2, 0, wt), (x0 + kw / 2, l, wt + kh))
        z0 = wt + kh
        for i in range(n + 1):
            y = i * l / n
            b.box('railing_white', (x0 - C['POST_D'] / 2, y - C['POST_D'] / 2, z0), (x0 + C['POST_D'] / 2, y + C['POST_D'] / 2, z0 + C['RAIL_H']))
        for zr in (0.5, 1.0):
            b.box('railing_white', (x0 - C['BAR_D'] / 2, 0, z0 + zr * C['RAIL_H'] - C['BAR_D']), (x0 + C['BAR_D'] / 2, l, z0 + zr * C['RAIL_H']))
    KIT['pieces'][key] = {'length': l, 'width': w, 'bottom': top - d}
    return b

def flyover_span():
    """The Harbour flyover's deck: the creek span with no walkways, its tracks close to its kerbs."""
    return creek_span(False, 'flyover-span')

def creek_cap():
    """The cap under a creek span's joint: fixed, its top at the deck's soffit; stretched across with the deck."""
    C = L['CREEK']; b = Build()
    cw, cd, ch = C['CAP']
    zt = C['DECK_TOP'] - C['DEPTH']
    b.box('deck_under', (-cw / 2, -cd / 2, zt - ch), (cw / 2, cd / 2, zt))
    KIT['pieces']['creek-cap'] = {'width': C['W'], 'bottom': zt - ch}
    return b

def creek_column():
    """The column on a drum, one metre from z 0 down: stretched from the cap to the drum."""
    C = L['CREEK']; b = Build()
    cw, cd = C['COLUMN']
    b.box('deck_under', (-cw / 2, -cd / 2, -1), (cw / 2, cd / 2, 0), bottom=False)
    KIT['pieces']['creek-column'] = {'height': 1}
    return b

def creek_drum():
    """The round drum standing in the water: z 0 at the water, ABOVE over it, BELOW under."""
    C = L['CREEK']; b = Build()
    r, above, below = C['DRUM'][0], C['DRUM'][1], C['DRUM'][2]
    bm = b.get('drum'); seg = 24
    bot = [bm.verts.new((r * math.cos(2 * math.pi * i / seg), r * math.sin(2 * math.pi * i / seg), -below)) for i in range(seg)]
    tp = [bm.verts.new((r * math.cos(2 * math.pi * i / seg), r * math.sin(2 * math.pi * i / seg), above)) for i in range(seg)]
    bm.faces.new(tp)
    for i in range(seg):
        j = (i + 1) % seg
        bm.faces.new((bot[i], bot[j], tp[j], tp[i]))
    KIT['pieces']['creek-drum'] = {'above': above}
    return b

def ybar(b, m, a, c, w):
    """A square bar w thick from a to c in the y-z plane (its width along x)."""
    bm = b.get(m)
    dy, dz = c[1] - a[1], c[2] - a[2]
    n = math.hypot(dy, dz) or 1
    py, pz = -dz / n * w / 2, dy / n * w / 2
    ring = lambda p: [bm.verts.new((p[0] + sx * w / 2, p[1] + sy * py, p[2] + sy * pz)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    r0, r1 = ring(a), ring(c)
    bm.faces.new(r0)
    bm.faces.new(r1[::-1])
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((r0[j], r0[i], r1[i], r1[j]))

def truss_bay():
    """One bay of the flyover's through truss: the creek deck's floor, and a Warren truss
    either side (chords, a V of diagonals, a vertical at each end), braced across its top."""
    C, T = L['CREEK'], L['TRUSS']; b = Build()
    l, w, top, h = T['BAY'], C['W'], C['DECK_TOP'], T['H']
    b.box('deck_paint', (-w / 2, 0, top - 0.5), (w / 2, l, top))
    b.box('deck_under', (-w / 2 + C['SOFFIT_IN'], 0, top - 0.9), (w / 2 - C['SOFFIT_IN'], l, top - 0.5), bottom=True)
    c, web = T['CHORD'], T['WEB']
    zb, zt = top, top + h
    for sx in (1, -1):
        x = sx * (w / 2 - T['IN'])
        b.box('truss', (x - c / 2, 0, zb), (x + c / 2, l, zb + c))
        b.box('truss', (x - c / 2, 0, zt - c), (x + c / 2, l, zt))
        for y in (web / 2, l - web / 2):
            b.box('truss', (x - web / 2, y - web / 2, zb + c), (x + web / 2, y + web / 2, zt - c))
        ybar(b, 'truss', (x, 0, zb + c), (x, l / 2, zt - c), web)
        ybar(b, 'truss', (x, l / 2, zt - c), (x, l, zb + c), web)
    # Across the top: a strut at each end and a diagonal between.
    xi = w / 2 - T['IN']
    for y in (web / 2, l - web / 2):
        b.box('truss', (-xi, y - web / 2, zt - web), (xi, y + web / 2, zt))
    bm = b.get('truss')
    for (x0, y0), (x1, y1) in (((-xi, 0.0), (xi, l)), ((xi, 0.0), (-xi, l))):
        d = math.hypot(x1 - x0, y1 - y0); nx, ny = -(y1 - y0) / d * 0.08, (x1 - x0) / d * 0.08
        q = [(x0 - nx, y0 - ny), (x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny)]
        lo = [bm.verts.new((x, y, zt - 0.12)) for x, y in q]
        hi = [bm.verts.new((x, y, zt - 0.02)) for x, y in q]
        bm.faces.new(lo[::-1]); bm.faces.new(hi)
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
    KIT['pieces']['truss-bay'] = {'length': l, 'width': w}
    return b

def slab_span():
    """One span of precast slabs across its tracks: the deck, ballast walls along both edges."""
    S = L['SLAB']; b = Build()
    l, w, d, top = S['L'], S['W'], S['DEPTH'], S['DECK_TOP']
    b.box('slab', (-w / 2, 0.02, top - d), (w / 2, l - 0.02, top))
    wt, wz = S['WALL']
    for sx in (1, -1):
        x0 = sx * (w / 2 - wt / 2)
        b.box('slab', (x0 - wt / 2, 0.02, top), (x0 + wt / 2, l - 0.02, wz))
    KIT['pieces']['slab-span'] = {'length': l, 'width': w}
    return b

def slab_cap():
    """The cap under a slab deck's joint: fixed, its top at the slabs' underside; stretched across with the deck."""
    S = L['SLAB']; b = Build()
    inset, cd, ch = S['CAP']
    zt = S['DECK_TOP'] - S['DEPTH']
    b.box('concrete', (-S['W'] / 2 + inset, -cd / 2, zt - ch), (S['W'] / 2 - inset, cd / 2, zt))
    KIT['pieces']['slab-cap'] = {'bottom': zt - ch}
    return b

def slab_pier():
    """A slab deck's wall pier, one metre from z 0 down: stretched across with the deck, down to the ground."""
    S = L['SLAB']; b = Build()
    inset, bd = S['BODY']
    w = S['W'] / 2 - inset
    b.box('concrete', (-w, -bd / 2, -0.45), (w, bd / 2, 0), bottom=False)
    b.box('concrete_dark', (-w, -bd / 2, -1), (w, bd / 2, -0.45))
    KIT['pieces']['slab-pier'] = {'height': 1}
    return b

def stone_pier():
    """An old masonry pier under one track, one metre from z 0 down, its ends half-round."""
    T = L['STONE']; b = Build()
    w, d = T['W'], T['D']
    r = d / 2; seg = 8
    ring = [(w / 2 - r + r * math.sin(math.pi * i / seg), -r * math.cos(math.pi * i / seg)) for i in range(seg + 1)]
    ring += [(-w / 2 + r - r * math.sin(math.pi * i / seg), r * math.cos(math.pi * i / seg)) for i in range(seg + 1)]
    n = len(ring)
    for m, z0, z1 in (('stone', -T['WET'], 0), ('stone_wet', -1, -T['WET'])):
        bm = b.get(m)
        lo = [bm.verts.new((x, y, z0)) for x, y in ring]
        hi = [bm.verts.new((x, y, z1)) for x, y in ring]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        if m == 'stone_wet':
            bm.faces.new(lo[::-1])
    KIT['pieces']['stone-pier'] = {'height': 1}
    return b

def export(name, build):
    for o in list(bpy.context.scene.collection.objects):
        bpy.data.objects.remove(o)
    objs = build.write(name)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    for path in (os.path.join(SIM, f'{name}.glb'),):
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                                  export_apply=True, export_yup=True, export_materials='EXPORT')
    preview(name, objs)

def preview(name, objs):
    lo = Vector([min(v[i] for o in objs for v in o.bound_box) for i in range(3)])
    hi = Vector([max(v[i] for o in objs for v in o.bound_box) for i in range(3)])
    lo.z = max(lo.z, 0)
    mid = (lo + hi) / 2
    size = max(hi - lo)
    scene = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    cam.data.lens = 40
    cam.location = mid + Vector((-size * 1.3, -size * 1.1, size * 0.7))
    cam.rotation_euler = (mid - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sun = bpy.data.objects.get('sun') or bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    if sun.name not in scene.collection.objects:
        scene.collection.objects.link(sun)
    sun.rotation_euler = (0.8, 0.2, -2.2)
    sun.data.energy = 3.5
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 900, 700
    world = scene.world or bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.52, 0.46, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85
    scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

pieces = [('span', span), ('pier-cap', pier_cap), ('pier', pier), ('abutment', abutment),
          ('creek-span', creek_span), ('flyover-span', flyover_span), ('creek-cap', creek_cap), ('creek-column', creek_column), ('creek-drum', creek_drum),
          ('slab-span', slab_span), ('slab-cap', slab_cap), ('slab-pier', slab_pier), ('stone-pier', stone_pier),
          ('truss-bay', truss_bay)]
only = argv[2:] if len(argv) > 2 else None
for name, make in pieces:
    if only and name not in only:
        continue
    export(name, make())
    print('PIECE', name)

# kit.blend: a short bridge put together, two tracks, three spans, piers 4 m tall.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
SL = L['SPAN']['L']
CAP_BOTTOM = KIT['pieces']['pier-cap']['bottom']
for tx in (0.0, 4.6):
    for i in range(3):
        for o in span().write(f'span{i}'):
            o.location = (tx, i * SL, 0)
    for i in range(1, 3):
        for o in pier_cap().write(f'cap{i}'):
            o.location = (tx, i * SL, 0)
        for o in pier().write(f'pier{i}'):
            o.location = (tx, i * SL, CAP_BOTTOM); o.scale.z = 4
    for y, rot in ((0, 0), (3 * SL, math.pi)):
        for o in abutment().write('abutment'):
            o.location = (tx, y, -0.02); o.rotation_euler = (0, 0, rot); o.scale.z = 5.5
CL = L['CREEK']['L']
for i in range(2):
    for o in creek_span().write(f'cspan{i}'):
        o.location = (20, i * CL, 0)
for o in creek_cap().write('ccap'):
    o.location = (20, CL, 0)
CB = KIT['pieces']['creek-cap']['bottom']
for o in creek_column().write('ccol'):
    o.location = (20, CL, CB); o.scale.z = -CB - 6 + 2.6
for o in creek_drum().write('cdrum'):
    o.location = (20, CL, -6)
# A slab bridge beside them, two tracks on one deck, three spans on wall piers 3 m tall.
SBL = L['SLAB']['L']
for i in range(3):
    for o in slab_span().write(f'sspan{i}'):
        o.location = (-14, i * SBL, 0)
SCB = KIT['pieces']['slab-cap']['bottom']
for i in range(1, 3):
    for o in slab_cap().write(f'scap{i}'):
        o.location = (-14, i * SBL, 0)
    for o in slab_pier().write(f'spier{i}'):
        o.location = (-14, i * SBL, SCB); o.scale.z = 3
for o in stone_pier().write('stone'):
    o.location = (8, 2 * SL, CAP_BOTTOM); o.scale.z = 4
objs = list(bpy.context.scene.collection.objects)
preview('bridge', objs)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))

kit_path = os.path.join(SIM, 'kit.json')
old = json.load(open(kit_path)) if (only and os.path.exists(kit_path)) else {'pieces': {}}
old['pieces'].update(KIT['pieces'])
json.dump(old, open(kit_path, 'w'), indent=1)
json.dump(old, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
