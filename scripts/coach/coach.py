"""Our own Mumbai EMU coach, built from measurements and reference clips.
Blender frame: X across, Y along the coach, Z up, rail top at z 0."""
import bpy, bmesh, math, sys, os
from mathutils import Vector, Matrix

# Usage: blender -b --factory-startup -P coach.py -- <assets/coach/TYPE> <TYPE: A trailer | B motor | C cab | C-plain>
# C-plain is a cab coach inside the Rake: C's layout and its crew door, kept shut, but no cab.
# Reads textures/ there, writes ao.png, coach.blend and preview.png there (the sim's copy is sim_export.py's).
argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
OUT_PNG = os.path.join(OUT, 'preview.png')

import json, os
LAYOUT = json.load(open(os.path.join(os.path.dirname(__file__), 'layout.json')))
TYPE = argv[1] if len(argv) > 1 else 'A'
globals().update({k: v for k, v in LAYOUT.items() if k not in ('TEX', 'TYPES', 'TYPES_NOTE')})
KIND = TYPE.split('-')
globals().update(LAYOUT['TYPES'][KIND[0]])
# An AC coach (A-ac, B-ac, C-ac, C-plain-ac): its type with the AC differences over it.
AC = 'ac' in KIND
if AC:
    globals().update({k: v for k, v in LAYOUT['AC'].items() if k not in ('_', 'TYPES', 'DOOR', 'RMPU', 'GANGWAY', 'END')})
    globals().update(LAYOUT['AC']['TYPES'].get(KIND[0], {}))
    AC_DOOR, RMPU, AC_GANGWAY, AC_END = LAYOUT['AC']['DOOR'], LAYOUT['AC']['RMPU'], LAYOUT['AC']['GANGWAY'], LAYOUT['AC']['END']
else:
    STRIPE = None
EQUIP = globals().get('EQUIP'); PANTOGRAPH = globals().get('PANTOGRAPH')
CAB = globals().get('CAB'); SINGLE_DOOR = globals().get('SINGLE_DOOR')
if 'plain' in KIND: CAB = None
# A window is its centre, or its centre and width (the AC coach's differ).
WIN = [(w[0], w[1]) if isinstance(w, list) else (w, WIN_W) for w in WINDOWS]
WINDOWS = [y for y, _ in WIN]
TEX = LAYOUT['TEX']
WHEEL_R = 0.476
BOGIES = LAYOUT['BOGIES']
AXLE = 1.25                 # half wheelbase

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def mat(name, rgb, rough=0.6, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    return m

def srgb(h):
    c = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]

M = {
    'body': mat('body', srgb('e9e3cf'), 0.45),
    'band': mat('band', srgb('5b3a78'), 0.45),
    'roof': mat('roof', srgb('b9b4a6'), 0.7),
    'dark': mat('dark', srgb('1d1d20'), 0.8),
    'interior': mat('interior', srgb('3a3a3a'), 0.9),
    'glass': mat('glass', srgb('20262a'), 0.15),
    'grille': mat('grille', srgb('6b6b66'), 0.5, 0.6),
    'steel': mat('steel', srgb('7a7a78'), 0.4, 0.9),
    'under': mat('under', srgb('2b2a28'), 0.85),
    'rubber': mat('rubber', srgb('2c2d2f'), 0.9),
    'bellows': mat('bellows', srgb('44474a'), 0.85),   # the AC coach's dark grey bellows (the maintainer's AC clips)
}
# The end walls are painted grey (the maintainer's shot from between two coaches), a plain
# material of their own so the livery's atlas stays the sides'.
M['end'] = mat('end_paint', srgb('8f969c'), 0.6)

def obj_from_bm(bm, name, materials):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); scene.collection.objects.link(o)
    for m in materials: me.materials.append(M[m])
    return o

def box(name, c, s, material):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector((v.co.x * s[0] + c[0], v.co.y * s[1] + c[1], v.co.z * s[2] + c[2]))
    return obj_from_bm(bm, name, [material])

# --- Body: extrude the cross-section along Y ---------------------------------
# The side tucks under below the floor; it stays outside the saloon's wall (IW) from the
# floor up, or hollowing the saloon would cut a slot through the skin along the floor.
prof = [(0, FLOOR - 0.12), (HW - 0.13, FLOOR - 0.12), (HW - 0.05, FLOOR - 0.02), (HW - 0.02, FLOOR + 0.2),
        (HW, BAND[1]), (HW, WIN_LO), (HW, WIN_HI), (HW, LINE[0]), (HW, LINE[1]), (HW, CANT)]
SH = globals().get('SHOULDER', 0.34)   # shoulder radius (the AC coach's is wider)
for i in range(1, 7):   # rounded shoulder
    a = i / 6 * math.pi / 2 * 0.78
    prof.append((HW - SH + SH * math.cos(a), CANT + SH * math.sin(a)))
x0, z0 = prof[-1]
for i in range(1, 9):   # gentle roof arc to the crown
    t = i / 8
    prof.append((x0 * (1 - t), z0 + (ROOF - z0) * math.sin(t * math.pi / 2)))
right = [(x, z) for x, z in prof]
left = [(-x, z) for x, z in reversed(prof[:-1])]
ring = right + left[1:] if right[-1][0] < 1e-6 else right + left
SECTION = ring   # the outer section, kept for the cab nose (ring is reused below)
bm = bmesh.new()
front = [bm.verts.new((x, -L / 2, z)) for x, z in ring]
back = [bm.verts.new((x, L / 2, z)) for x, z in ring]
n = len(ring)
for i in range(n):
    j = (i + 1) % n
    f = bm.faces.new((front[i], front[j], back[j], back[i]))
bm.faces.new(list(reversed(front))); bm.faces.new(back)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
body = obj_from_bm(bm, 'body', ['body', 'band', 'roof', 'dark', 'end'])
# Material per face, by height and orientation.
for p in body.data.polygons:
    c = p.center
    if abs(p.normal.y) > 0.9: p.material_index = 4              # painted ends
    elif c.z > CANT + 0.01: p.material_index = 2                # roof
    elif BAND[0] - 0.1 <= c.z <= BAND[1] or LINE[0] <= c.z <= LINE[1] or (STRIPE and STRIPE[0] <= c.z <= STRIPE[1]): p.material_index = 1
    else: p.material_index = 0

def rounded_prism(c, w, h, r, depth, seg=4):
    """A prism along X whose section (Y by Z) is a rounded rectangle."""
    pts = []
    for cy, cz, a0 in [(w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)]:
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append((cy + r * math.cos(a), cz + r * math.sin(a)))
    bm = bmesh.new()
    a = [bm.verts.new((c[0] - depth / 2, c[1] + y, c[2] + z)) for y, z in pts]
    b = [bm.verts.new((c[0] + depth / 2, c[1] + y, c[2] + z)) for y, z in pts]
    for i in range(len(pts)):
        j = (i + 1) % len(pts)
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(a))); bm.faces.new(b)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj_from_bm(bm, 'cutter', ['dark'])

def cut(target, c, s, r=0.0):
    cutter = rounded_prism(c, s[1], s[2], r, s[0]) if r else box('cutter', c, s, 'dark')
    mod = target.modifiers.new('cut', 'BOOLEAN'); mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter)

# Hollow the shell: the saloon is the body's own section, scaled in by the wall.
T_WALL = 0.06; IW = HW - T_WALL; END_WALL = 0.12
# The saloon runs from the end wall, or from the bulkhead of a motor coach's equipment room or a cab.
SALOON0 = EQUIP[1] if EQUIP else CAB[1] if CAB else -L / 2 + END_WALL
K_IN = (ROOF - T_WALL - FLOOR) / (ROOF - FLOOR)
inner_right = [(0, FLOOR), (IW, FLOOR)] + [(x * IW / HW, FLOOR + (z - FLOOR) * K_IN) for x, z in prof[4:]]
def ceiling_z(x):
    pts = [p for p in inner_right if p[1] > CANT - 0.5]
    for (x1, z1), (x2, z2) in zip(pts, pts[1:]):
        if min(x1, x2) <= abs(x) <= max(x1, x2) and x1 != x2:
            return z1 + (z2 - z1) * (abs(x) - x1) / (x2 - x1)
    return inner_right[-1][1]
def extrude(right, y0, y1, name, mats):
    left = [(-x, z) for x, z in reversed(right[:-1])]
    rg = right + left[1:] if right[-1][0] < 1e-6 else right + left
    rg = rg[:-1] if rg[-1] == rg[0] else rg
    bm = bmesh.new()
    a = [bm.verts.new((x, y0, z)) for x, z in rg]; b = [bm.verts.new((x, y1, z)) for x, z in rg]
    for i in range(len(rg)):
        j = (i + 1) % len(rg); bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(a))); bm.faces.new(b)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj_from_bm(bm, name, mats)
hollow = extrude(inner_right, SALOON0, L / 2 - END_WALL, 'hollow', ['dark'])
mod = body.modifiers.new('hollow', 'BOOLEAN'); mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = hollow
bpy.context.view_layer.objects.active = body; bpy.ops.object.modifier_apply(modifier=mod.name); bpy.data.objects.remove(hollow)
# A cab coach's cab is hollow too: from the open end (the nose closes it) to an 8 cm bulkhead.
if CAB:
    hollow = extrude(inner_right, -L / 2 - 0.05, CAB[1] - 0.08, 'cabhollow', ['dark'])
    mod = body.modifiers.new('cab', 'BOOLEAN'); mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = hollow
    bpy.ops.object.modifier_apply(modifier=mod.name); bpy.data.objects.remove(hollow)
# Doorways and windows go right through the wall now. The AC coach's doorways are closed:
# cut through for its sliding doors (below), which close it.
for y in DOORS:
    for sx in (1, -1):
        if AC:
            # Right through the wall, so the closed leaves show from inside too (their outer face
            # stays RECESS in from the side).
            cut(body, (sx * HW, y, (FLOOR + DOOR_TOP) / 2), (0.4, DOOR_W, DOOR_TOP - FLOOR), 0.1)
            continue
        cut(body, (sx * HW, y, (FLOOR - 0.35 + DOOR_TOP) / 2), (0.4, DOOR_W, DOOR_TOP - FLOOR + 0.35), 0.16)
        box('threshold', (sx * (HW - 0.1), y, FLOOR - 0.03), (0.2, DOOR_W + 0.02, 0.06), 'steel')
for y, w in WIN:
    for sx in (1, -1):
        cut(body, (sx * HW, y, (WIN_LO + WIN_HI) / 2), (0.3, w, WIN_HI - WIN_LO), WIN_R)
# Faces the cuts made: those looking toward the coach's axis are the inside lining.
body.data.materials.append(M['interior'])
LINING = len(body.data.materials) - 1
for p in body.data.polygons:
    c_, n_ = p.center, p.normal
    if abs(n_.y) > 0.9:
        if abs(c_.y) < L / 2 - 0.05: p.material_index = LINING
    elif n_.x * c_.x + n_.z * (c_.z - 2.3) < 0: p.material_index = LINING


# Door frames and a grab pole in each doorway; window frames.
for y in ([] if AC else DOORS):
    for sx in (1, -1):
        for dy in (-1, 1):
            box('doorpost', (sx * (HW - 0.01), y + dy * (DOOR_W / 2 + 0.02), (FLOOR + DOOR_TOP - 0.16) / 2), (0.05, 0.05, DOOR_TOP - 0.16 - FLOOR), 'steel')
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.022, depth=DOOR_TOP - FLOOR, location=(sx * (HW - 0.5), y, (FLOOR + DOOR_TOP) / 2))
        bpy.context.active_object.data.materials.append(M['steel'])
        box('doortrack', (sx * (HW - 0.01), y, DOOR_TOP + 0.04), (0.04, DOOR_W + 0.5, 0.06), 'steel')
        box('sill', (sx * (HW - 0.05), y, FLOOR + 0.01), (0.12, DOOR_W + 0.06, 0.03), 'steel')
for y, w in WIN:
    for sx in (1, -1):
        ring = rounded_prism((sx * (HW + 0.004), y, (WIN_LO + WIN_HI) / 2), w + 0.09, WIN_HI - WIN_LO + 0.09, WIN_R + 0.045, 0.03)
        ring.name = 'winframe'
        cut(ring, (sx * (HW + 0.004), y, (WIN_LO + WIN_HI) / 2), (0.1, w, WIN_HI - WIN_LO), WIN_R)
        if AC:
            # Sealed: a pane of tinted glass in the wall, no bar.
            g = box('acpane', (sx * (HW - 0.03), y, (WIN_LO + WIN_HI) / 2), (0.012, w + 0.02, WIN_HI - WIN_LO + 0.02), 'glass')
        else:
            box('bar', (sx * (HW - 0.03), y, (WIN_LO + WIN_HI) / 2), (0.02, w, 0.02), 'steel')

# The AC coach's doors: two light grey leaves meeting at the doorway's middle, closed, set
# into the recess; a tall pill-shaped window in each, and a dark seam between them.
if AC:
    M['door_leaf'] = mat('door_leaf', srgb(AC_DOOR['LEAF']), 0.4)
    R_ = AC_DOOR['RECESS']; gw, gh, gz, gr = AC_DOOR['GLASS']
    leaf_w = DOOR_W / 2 - 0.02
    for y in DOORS:
        for sx in (1, -1):
            zc = (FLOOR + DOOR_TOP) / 2
            for dy in (-1, 1):
                yc = y + dy * (leaf_w / 2 + AC_DOOR['SEAM'] / 2)
                leaf = box('acdoor', (sx * (HW - R_ - 0.005), yc, zc), (0.05, leaf_w, DOOR_TOP - FLOOR - 0.02), 'door_leaf')
                cut(leaf, (sx * (HW - R_), yc, gz + gh / 2), (0.2, gw, gh), gr)
                box('acdoorglass', (sx * (HW - R_ - 0.005), yc, gz + gh / 2), (0.01, gw + 0.01, gh + 0.01), 'glass')
            box('acdoorseam', (sx * (HW - R_ + 0.002), y, zc), (0.004, AC_DOOR['SEAM'], DOOR_TOP - FLOOR - 0.04), 'dark')

# The single door. A motor coach's equipment room door is closed, set 35 mm into the side as
# on the real coach, in body colour (the cut's faces come in dark and are put back to body),
# its outline gap in the detail texture, with a handle and three hinges. A cab's is a real
# doorway into the cab; its leaf (cab.py) hangs open on its hinge.
EQ_RECESS = 0.035
if SINGLE_DOOR:
    ey, ew = SINGLE_DOOR
    zc = (FLOOR - 0.04 + DOOR_TOP - 0.02) / 2; eh = DOOR_TOP - 0.02 - (FLOOR - 0.04)
    for sx in (1, -1):
        cut(body, (sx * HW, ey, zc), (0.4 if CAB else 2 * EQ_RECESS, ew, eh), 0.09)
        if CAB: continue
        box('equipdoorhandle', (sx * (HW - EQ_RECESS + 0.012), ey + 0.27, 2.1), (0.025, 0.03, 0.3), 'steel')
        for hz in (FLOOR + 0.25, (FLOOR + DOOR_TOP) / 2, DOOR_TOP - 0.3):
            box('equipdoorhinge', (sx * (HW - EQ_RECESS + 0.008), ey - ew / 2 + 0.03, hz), (0.018, 0.05, 0.12), 'steel')
    bm = bmesh.new(); bm.from_mesh(body.data)
    for f in bm.faces:
        q = f.calc_center_median()
        if (f.material_index == 3 and abs(q.x) > HW - (T_WALL if CAB else EQ_RECESS) - 0.01 and abs(q.y - ey) < ew / 2 + 0.01
                and abs(q.z - zc) < eh / 2 + 0.01):
            f.material_index = 0
    bm.to_mesh(body.data); bm.free()

if AC:
    bm = bmesh.new(); bm.from_mesh(body.data)
    for f in bm.faces:
        q = f.calc_center_median()
        if f.material_index == 3 and abs(q.x) > HW - AC_DOOR['RECESS'] - 0.01 and any(abs(q.y - y) < DOOR_W / 2 + 0.01 for y in DOORS) and FLOOR - 0.05 < q.z < DOOR_TOP + 0.02:
            f.material_index = 0
    bm.to_mesh(body.data); bm.free()

# Roof: gutters along each side (the exhaust box, handles and the rest are in roof.py).
for sx in (1, -1):
    box('gutter', (sx * (HW - 0.02), 0, CANT + 0.08), (0.06, L - 0.3, 0.05), 'roof')

# Underframe: see underframe.py.

# Ends (the maintainer's shots from between two coaches). The non-AC coach has no gangway:
# high on its grey end wall a black junction box with a drip ledge under it, and below that a
# socket whose jumper cables hang in a U to the next coach's, each coach drawing its half down
# to the bottom of the U, midway. The AC coach is closed right across by a dark grey bellows,
# its deep folds standing proud as ribs, out to midway, where the next coach's half meets it.
# Both have the headstock across the bottom of the end; a cab coach only at its coupled end.
GAP = 0.32   # from the end wall to midway to the next coach
OPEN_ENDS = []   # the AC coach's ends open through to the next coach (+1, -1), for interior.py
def rod(name, a, b, r, material):
    a, b = Vector(a), Vector(b)
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=r, depth=(b - a).length, location=(a + b) / 2)
    o = bpy.context.active_object; o.name = name
    o.rotation_euler = (b - a).to_track_quat('Z', 'Y').to_euler(); o.data.materials.append(M[material]); return o
def plain_end(ye, sy):
    """The non-AC coach's end: high on the end wall a black junction box with a drip ledge,
    a socket under it, and its jumper cables hanging in a U to midway."""
    zb = CANT - 0.45                      # the junction box's middle
    box('junction_box', (0, ye + sy * 0.13, zb), (1.7, 0.26, 0.7), 'rubber')
    box('junction_ledge', (0, ye + sy * 0.15, zb - 0.37), (1.8, 0.3, 0.025), 'steel')
    for sx in (1, -1):
        box('jumper_socket', (sx * 0.45, ye + sy * 0.05, zb - 0.5), (0.5, 0.1, 0.16), 'rubber')
    for k in range(14):
        x = (1 if k < 7 else -1) * (0.27 + (k % 7) * 0.06)
        drop = 0.5 + 0.035 * (k % 7)
        z0 = zb - 0.58
        pts = [(x, ye + sy * 0.07, z0), (x, ye + sy * 0.09, z0 - drop * 0.55), (x, ye + sy * 0.2, z0 - drop * 0.92), (x, ye + sy * GAP, z0 - drop)]
        for a_, b_ in zip(pts, pts[1:]):
            bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.02, depth=(Vector(b_) - Vector(a_)).length, location=(Vector(a_) + Vector(b_)) / 2)
            o = bpy.context.active_object; o.name = 'jumper_cable'
            o.rotation_euler = (Vector(b_) - Vector(a_)).to_track_quat('Z', 'Y').to_euler(); o.data.materials.append(M['rubber'])

def open_end(ye, sy):
    """An AC coach's end open through to the next coach (maintainer; AC clip, frames 3-5):
    the doorway's dark rubber frame, the bellows hollow around the walkway, its folds
    showing inside and standing proud outside, and beside it the conduit and jumpers."""
    gw_, gh_ = AC_GANGWAY
    zc_ = FLOOR + gh_ / 2
    ow_, oh_ = AC_END
    for c, sz in (((0, ye + sy * 0.012, FLOOR + oh_ + 0.04), (ow_ + 0.16, 0.024, 0.08)),
                  ((ow_ / 2 + 0.04, ye + sy * 0.012, FLOOR + oh_ / 2), (0.08, 0.024, oh_)),
                  ((-ow_ / 2 - 0.04, ye + sy * 0.012, FLOOR + oh_ / 2), (0.08, 0.024, oh_))):
        box('gangway_frame', c, sz, 'rubber')
    iw_, ih_ = ow_ + 0.3, oh_ + 0.15          # the walkway inside the bellows
    yc_, out_ = ye + sy * GAP / 2, gw_ / 2 - 0.05
    for sx in (1, -1):
        box('gangway', (sx * (iw_ / 2 + out_) / 2, yc_, zc_), (out_ - iw_ / 2, GAP, gh_ - 0.1), 'bellows')
        for k in range(7):   # the folds, seen from inside
            box('gangway_fold', (sx * (iw_ / 2 - 0.02), ye + sy * GAP * (k + 0.5) / 7, FLOOR + ih_ / 2), (0.04, 0.024, ih_), 'bellows')
    top_ = FLOOR + gh_ - 0.05
    box('gangway', (0, yc_, (FLOOR + ih_ + top_) / 2), (iw_, GAP, top_ - FLOOR - ih_), 'bellows')
    for k in range(7):
        y = ye + sy * GAP * (k + 0.5) / 7
        for c, sz in (((0, y, zc_ + gh_ / 2 - 0.03), (gw_, 0.024, 0.06)), ((0, y, zc_ - gh_ / 2 + 0.03), (gw_, 0.024, 0.06)),
                      ((gw_ / 2 - 0.03, y, zc_), (0.06, 0.024, gh_)), ((-gw_ / 2 + 0.03, y, zc_), (0.06, 0.024, gh_))):
            box('gangway_fold', c, sz, 'bellows')
    # Beside the bellows on the end wall (AC clip, the 7014C end): a conduit down the
    # wall's edge, two boxes on it, and from each box a pair of cables looping down in
    # front of the bellows' edge to midway, where the next coach's meet them.
    for sx in (1, -1):
        xw = sx * (gw_ / 2 + 0.16)
        rod('end_conduit', (xw, ye + sy * 0.035, CANT - 0.1), (xw, ye + sy * 0.035, FLOOR + 0.15), 0.025, 'rubber')
        for zb_ in (FLOOR + 1.55, FLOOR + 0.75):
            box('jumper_socket', (xw, ye + sy * 0.06, zb_), (0.16, 0.1, 0.2), 'rubber')
            for k in range(2):
                x = xw - sx * (0.05 + 0.05 * k)
                drop = 0.55 + 0.08 * k
                pts = [(x, ye + sy * 0.1, zb_ - 0.1), (x - sx * 0.08, ye + sy * 0.16, zb_ - 0.1 - drop * 0.6),
                       (x - sx * 0.14, ye + sy * 0.25, zb_ - 0.1 - drop * 0.95), (x - sx * 0.16, ye + sy * GAP, zb_ - 0.1 - drop)]
                for a_, b_ in zip(pts, pts[1:]):
                    rod('jumper_cable', a_, b_, 0.018, 'rubber')

def parted(part, build, *args):
    """Run build, and file everything it adds under its own part (sim_export.py)."""
    before = set(scene.objects)
    build(*args)
    for o in scene.objects:
        if o not in before: o['part'] = part

# Ends. The non-AC coach's and the AC motor coach's equipment-room end are closed (the
# maintainer); every other AC end has a doorway cut through the wall, open through bellows
# to the next coach. The motor coach's closed end faces a trailer, so a trailer's ends are
# built both ways, open or shut (the doorway plugged and the end fitted as a non-AC one),
# and the sim draws one or the other per coach from its neighbour (rake-coaches.ts
# shutEnds); the motor coach's other end and the cab coaches' coupled ends are always open.
for sy in ((1,) if CAB else (1, -1)):
    ye = sy * L / 2
    if AC and not (EQUIP and sy < 0):
        OPEN_ENDS.append(sy)
        ow_, oh_ = AC_END
        cut(body, (0, ye - sy * END_WALL / 2, FLOOR + oh_ / 2), (ow_, END_WALL + 0.1, oh_))
        side = 'pos' if sy > 0 else 'neg'
        parted(f'end_open_{side}', open_end, ye, sy)
        def shut(ye, sy):
            box('end_plug', (0, ye - sy * END_WALL / 2, FLOOR + oh_ / 2), (ow_ + 0.02, END_WALL, oh_ + 0.02), 'end')
            plain_end(ye, sy)
        if KIND[0] == 'A': parted(f'end_shut_{side}', shut, ye, sy)
    else:
        plain_end(ye, sy)
for sy in ((1,) if CAB else (1, -1)):
    box('headstock', (0, sy * L / 2 + sy * 0.03, 0.9), (2 * HW - 0.3, 0.06, 0.24), 'under')

# Each object remembers which part of the coach it is (sim_export.py groups them by it):
# whatever is built before a script runs is the shell's, whatever it adds is its part's.
def tag(part):
    for o in scene.objects:
        if 'part' not in o: o['part'] = part
tag('shell')
for script, part in (('interior.py', 'interior'), ('roof.py', 'roof'), ('underframe.py', 'underframe'),
                     ('pantograph.py' if PANTOGRAPH is not None else None, 'pantograph'), ('cab.py' if CAB else None, 'cab')):
    if script:
        exec(open(os.path.join(os.path.dirname(__file__), script)).read())
        tag(part)
# Parts the sim shows, hides or changes per coach, by name.
CAB_LIVE_NAMES = {'cab_needle_speed': 'cab_speed', 'cab_needle_pressure': 'cab_pressure', 'cab_controller': 'cab_controller',
                  'cab_controller_handle': 'cab_controller', 'cab_brake': 'cab_brake', 'cab_brake_handle': 'cab_brake'}
for o in scene.objects:
    if o.name.startswith('cab_door'): o['part'] = 'cab_door'
    elif o.name in ('display_left', 'display_right'): o['part'] = o.name
    # The cab's live controls, which the sim draws and moves in the followed Rake's leading cab only.
    elif o.get('part') == 'cab' and o.name.split('.')[0] in CAB_LIVE_NAMES: o['part'] = CAB_LIVE_NAMES[o.name.split('.')[0]]

# --- Textures: UVs onto the atlas, baked shadowing, the livery material -----
H_TEX = 2 * TEX['SIDE_H'] + TEX['ROOF_H']   # right side, left side, roof
ZS = TEX['Z1'] - TEX['Z0']
def side_uv(co, right):
    # The side is chosen once per face (by its centre), never per corner, so no
    # face straddling the centreline is stretched across the whole atlas.
    # Each side has its own strip, laid out as seen from that side.
    u = (co.y + L / 2) / L if right else (L / 2 - co.y) / L
    top = 1 if right else 1 - TEX['SIDE_H'] / H_TEX
    return (u, top - (TEX['Z1'] - co.z) / ZS * TEX['SIDE_H'] / H_TEX)
def roof_uv(co):
    return ((co.y + L / 2) / L, (co.x + HW) / (2 * HW) * TEX['ROOF_H'] / H_TEX)
bm = bmesh.new(); bm.from_mesh(body.data)
uv = bm.loops.layers.uv.new('UVMap')
for f in bm.faces:
    c = f.calc_center_median()
    roof = c.z > CANT + 0.005 and f.normal.z > 0.2
    if f.material_index == LINING:
        for l in f.loops: l[uv].uv = (0.0005, 0.0005)
        continue
    for l in f.loops:
        l[uv].uv = roof_uv(l.vert.co) if roof else side_uv(l.vert.co, c.x >= 0)
bm.to_mesh(body.data); bm.free()

def image(name):
    img = bpy.data.images.load(os.path.join(OUT, 'textures', name + '.png'))
    return img
IMG = {n: image(n) for n in ('mask', 'detail', 'doors', 'areas', 'ads') + ('art-second', 'art-first', 'art-disabled', 'art-ladies-second', 'art-ladies-first24', 'art-second-violet', 'art-ladies-first', 'art-senior', 'art-luggage')}
IMG['areas'].colorspace_settings.name = 'Non-Color'
for n in ('doors', 'areas'): IMG[n].alpha_mode = 'NONE'
IMG['mask'].colorspace_settings.name = 'Non-Color'
IMG['doors'].colorspace_settings.name = 'Non-Color'
ao_img = bpy.data.images.new('ao', TEX['W'], H_TEX)

# Bake ambient occlusion onto the body's atlas with Cycles.
scene.render.engine = 'CYCLES'
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'; prefs.get_devices()
    for dev in prefs.devices: dev.use = True
    scene.cycles.device = 'GPU'
except Exception as e:
    print('GPU unavailable', e)
scene.cycles.samples = 48
scene.world = scene.world or bpy.data.worlds.new('w')
scene.world.light_settings.distance = 0.8
for m in body.data.materials:
    n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = ao_img; n.name = 'ao_target'
    m.node_tree.nodes.active = n
for o in scene.objects: o.select_set(False)
body.select_set(True); bpy.context.view_layer.objects.active = body
bpy.ops.object.bake(type='AO', margin=8, use_clear=True)
ao_img.filepath_raw = os.path.join(OUT, 'ao.png'); ao_img.file_format = 'PNG'; ao_img.save()
for m in body.data.materials:
    m.node_tree.nodes.remove(m.node_tree.nodes['ao_target'])
print('AO baked')

def livery_material(name, colours):
    """Livery colours are plain inputs: change them in the material's node tree."""
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; Lk = nt.links.new
    bsdf = N['Principled BSDF']; bsdf.inputs['Roughness'].default_value = 0.42
    tex = {k: N.new('ShaderNodeTexImage') for k in ('mask', 'detail', 'areas') + ('art-second', 'art-first', 'art-disabled', 'art-ladies-second', 'art-ladies-first24', 'art-second-violet', 'art-ladies-first', 'art-senior', 'art-luggage')}
    for k, n in tex.items(): n.image = IMG[k]
    ao = N.new('ShaderNodeTexImage'); ao.image = ao_img
    sep = N.new('ShaderNodeSeparateColor'); Lk(tex['mask'].outputs['Color'], sep.inputs['Color'])
    rgb = {}
    for k, hexc in colours.items():
        n = N.new('ShaderNodeRGB'); n.label = n.name = k; n.outputs[0].default_value = (*srgb(hexc), 1); rgb[k] = n
    def mix_f(a, b, fac):
        n = N.new('ShaderNodeMix'); n.data_type = 'FLOAT'
        Lk(fac, n.inputs['Factor']); Lk(a, n.inputs[2]); Lk(b, n.inputs[3]); return n.outputs[0]
    def mix(a, b, fac):
        n = N.new('ShaderNodeMix'); n.data_type = 'RGBA'
        Lk(fac, n.inputs['Factor']); Lk(a, n.inputs[6]); Lk(b, n.inputs[7]); return n.outputs[2]
    c = mix(rgb['Body'].outputs[0], rgb['Band'].outputs[0], sep.outputs['Red'])
    # Door panels: each door's own style. 0 second class (the band colour),
    # 1 first class (red and white diagonal stripes), 2 disabled (yellow).
    dtex = N.new('ShaderNodeTexImage'); dtex.image = IMG['doors']
    dsep = N.new('ShaderNodeSeparateColor'); Lk(dtex.outputs['Color'], dsep.inputs['Color'])
    uvn = N.new('ShaderNodeUVMap'); uvs = N.new('ShaderNodeSeparateXYZ'); Lk(uvn.outputs['UV'], uvs.inputs['Vector'])
    def math(op, a, b=0.0):
        n = N.new('ShaderNodeMath'); n.operation = op
        for k, x in enumerate((a, b)):
            if isinstance(x, (int, float)): n.inputs[k].default_value = x
            else: Lk(x, n.inputs[k])
        return n.outputs[0]
    # Diagonal stripes, in metres along the side.
    um = math('MULTIPLY', uvs.outputs['X'], L)
    vm = math('MULTIPLY', uvs.outputs['Y'], ZS * H_TEX / TEX['SIDE_H'])
    diag = math('ADD', math('SUBTRACT', um, vm), 10.0)  # stripes lean '/'
    def stripes(a, b, period):
        return mix(rgb[a].outputs[0], rgb[b].outputs[0], math('GREATER_THAN', math('MODULO', diag, period), period / 2))
    # Door styles: 0 second, 1 first, 2 disabled, 3 ladies (second), 4 ladies first.
    # Door styles: 0 second (plain), 1 first, 2 disabled, 3 ladies, 4 ladies first,
    # 5 second (violet shape). Plain second class has no panel colour at all.
    panels = [None, stripes('First class red', 'Stripe white', 0.12), rgb['Disabled yellow'].outputs[0],
              stripes('Ladies green', 'Stripe white', 0.12), stripes('First class red', 'Stripe white', 0.12),
              rgb['Band'].outputs[0], stripes('Ladies blue', 'Stripe white', 0.12), rgb['Body'].outputs[0], rgb['Body'].outputs[0]]
    STYLE_NAME = 'Door {} style: 0 2nd, 1 1st, 2 disabled, 3 ladies 2nd, 4 ladies 1st 24h, 5 2nd violet, 6 ladies 1st, 7 senior, 8 luggage'
    dtex.interpolation = 'Closest'
    for k in range(len(DOORS)):
        style = N.new('ShaderNodeValue'); style.name = f'Door {k + 1} style'; style.label = f'Door {k + 1} style (0-8)'
        style.outputs[0].default_value = DOOR_STYLES[k]
        is_id = math('LESS_THAN', math('ABSOLUTE', math('SUBTRACT', dsep.outputs['Green'], (k + 1) / 4)), 0.1)
        panel = panels[1]
        for v in range(2, len(panels)):
            panel = mix(panel, panels[v], math('COMPARE', style.outputs[0], float(v)))
        # Where: the side panels, or the whole violet shape for style 5; nowhere for style 0.
        # R: 1 the side panels, 0.5 their part over the band (yellow divyangjan panels only).
        upper = math('GREATER_THAN', dsep.outputs['Red'], 0.75)
        lower = math('MULTIPLY', math('GREATER_THAN', dsep.outputs['Red'], 0.3), math('COMPARE', style.outputs[0], 2.0))
        region = mix_f(math('MAXIMUM', upper, lower), dsep.outputs['Blue'], math('COMPARE', style.outputs[0], 5.0))
        region = math('MULTIPLY', region, math('GREATER_THAN', style.outputs[0], 0.5))
        region = math('MULTIPLY', region, math('SUBTRACT', 1.0, math('COMPARE', style.outputs[0], 7.0)))  # senior: plain panels
        region = math('MULTIPLY', region, math('SUBTRACT', 1.0, math('COMPARE', style.outputs[0], 8.0)))  # luggage: plain panels
        if not AC:   # the AC coach has no compartment panels by its doors
            c = mix(c, panel, math('MULTIPLY', region, is_id))
    c = mix(c, rgb['Light lettering'].outputs[0], sep.outputs['Green'])
    c = mix(c, rgb['Dark lettering'].outputs[0], sep.outputs['Blue'])
    # Each door's signs follow its style: the art of that style, in that door's area.
    asep = N.new('ShaderNodeSeparateColor'); Lk(tex['areas'].outputs['Color'], asep.inputs['Color'])
    arts = ('art-second', 'art-first', 'art-disabled', 'art-ladies-second', 'art-ladies-first24', 'art-second-violet', 'art-ladies-first', 'art-senior', 'art-luggage')
    tex['areas'].interpolation = 'Closest'
    for k in range(len(DOORS)):
        style = N[f'Door {k + 1} style'].outputs[0]
        rgbc, alpha = tex[arts[0]].outputs['Color'], tex[arts[0]].outputs['Alpha']
        for v in range(1, len(arts)):
            hit = math('COMPARE', style, float(v))
            rgbc = mix(rgbc, tex[arts[v]].outputs['Color'], hit)
            al = N.new('ShaderNodeMix'); al.data_type = 'FLOAT'
            Lk(hit, al.inputs['Factor']); Lk(alpha, al.inputs[2]); Lk(tex[arts[v]].outputs['Alpha'], al.inputs[3])
            alpha = al.outputs[0]
        here = math('MULTIPLY', asep.outputs['Red'], math('LESS_THAN', math('ABSOLUTE', math('SUBTRACT', asep.outputs['Green'], (k + 1) / 4)), 0.1))
        c = mix(c, rgbc, math('MULTIPLY', alpha, here))
    m1 = N.new('ShaderNodeMix'); m1.data_type = 'RGBA'; m1.blend_type = 'MULTIPLY'; m1.inputs['Factor'].default_value = 1
    Lk(c, m1.inputs[6]); Lk(tex['detail'].outputs['Color'], m1.inputs[7])
    m2 = N.new('ShaderNodeMix'); m2.data_type = 'RGBA'; m2.blend_type = 'MULTIPLY'; m2.inputs['Factor'].default_value = 1
    Lk(m1.outputs[2], m2.inputs[6]); Lk(ao.outputs['Color'], m2.inputs[7])
    Lk(m2.outputs[2], bsdf.inputs['Base Color'])
    return m

NON_AC = {'Body': 'ece6d2', 'Band': '5d3b7a', 'Light lettering': 'f4f1ea', 'Dark lettering': '2a2730',
          'First class red': 'c9262e', 'Stripe white': 'f2efe8', 'Disabled yellow': 'e9ad2a', 'Ladies green': '1d4a3b', 'Ladies blue': '1f2f72'}
# DOOR_STYLES (and LUGGAGE) come from the coach type in layout.json.
# The AC coach's (src/scene/coach-livery.ts AC; the sim paints it per coach).
AC_COLOURS = dict(NON_AC, **{'Body': 'b9bdc3', 'Band': '2b3d99', 'Dark lettering': '26327a'})
liv = livery_material('livery', AC_COLOURS if AC else NON_AC)

# Ads: optional, so not painted into the livery. Each poster (textures/ads.json, drawn into
# textures/ads.png) is a thin panel 4 mm off the side, all in one object 'ads' with its own
# material 'ads', UV'd into the same atlas as the body: hide the object to run a coach
# without ads, or give the material another image of the same layout to change them.
import json as _json
AD_PANELS = _json.load(open(os.path.join(OUT, 'textures', 'ads.json')))
if AD_PANELS:
    am = bpy.data.materials.new('ads'); am.use_nodes = True
    nt = am.node_tree; b = nt.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = 0.35
    at = nt.nodes.new('ShaderNodeTexImage'); at.image = IMG['ads']
    ad_ao = nt.nodes.new('ShaderNodeTexImage'); ad_ao.image = ao_img
    mm = nt.nodes.new('ShaderNodeMix'); mm.data_type = 'RGBA'; mm.blend_type = 'MULTIPLY'; mm.inputs['Factor'].default_value = 1
    nt.links.new(at.outputs['Color'], mm.inputs[6]); nt.links.new(ad_ao.outputs['Color'], mm.inputs[7])
    nt.links.new(mm.outputs[2], b.inputs['Base Color'])
    bm = bmesh.new(); auv = bm.loops.layers.uv.new('UVMap')
    wraps = [a_ for a_ in AD_PANELS if a_.get('wrap')]
    AD_PANELS = [a_ for a_ in AD_PANELS if not a_.get('wrap')]
    # The AC coach's wrap: a panel per stretch between doors (the doors stay plain), cut
    # through at the windows below. Its ladies' and divyangjan boards are stuck on over it:
    # the sim draws them on the wrap from the signs atlas (coach-livery.ts).
    for a_ in wraps:
        right = a_['side'] == 0
        gaps = [(d - DOOR_W / 2 - 0.02, d + DOOR_W / 2 + 0.02) for d in DOORS]
        if SINGLE_DOOR: gaps.append((SINGLE_DOOR[0] - SINGLE_DOOR[1] / 2 - 0.03, SINGLE_DOOR[0] + SINGLE_DOOR[1] / 2 + 0.03))
        if CAB: gaps.append((min(CAB), max(CAB)))
        edges = [-L / 2 + 0.08] + [e for g in sorted(gaps) for e in g] + [L / 2 - 0.08]
        for y0, y1 in zip(edges[::2], edges[1::2]):
            y0, y1 = max(y0, -L / 2 + 0.08), min(y1, L / 2 - 0.08)
            if y1 - y0 > 0.05:
                side_ys = (y0, y1) if right else (-y1, -y0)   # the panel list is per side, as seen from it
                AD_PANELS.append({'side': a_['side'], 'y0': side_ys[0], 'y1': side_ys[1], 'z0': a_['z0'], 'z1': a_['z1']})
    for a_ in AD_PANELS:
        right = a_['side'] == 0
        sx = 1 if right else -1                     # the left side is laid out as seen from the left
        x = sx * (HW + 0.004)
        ys = (a_['y0'], a_['y1']) if right else (-a_['y0'], -a_['y1'])
        corners = [Vector((x, ys[0], a_['z0'])), Vector((x, ys[1], a_['z0'])), Vector((x, ys[1], a_['z1'])), Vector((x, ys[0], a_['z1']))]
        if (ys[1] - ys[0]) * sx < 0: corners.reverse()  # face outward
        f = bm.faces.new([bm.verts.new(v) for v in corners])
        for l in f.loops: l[auv].uv = side_uv(l.vert.co, right)
    ads = bpy.data.objects.new('ads', bpy.data.meshes.new('ads')); bm.to_mesh(ads.data); bm.free()
    ads.data.materials.append(am); scene.collection.objects.link(ads)
    if wraps:
        # Through the wrap at every window (cut() adds its material; the cut faces are edges).
        for y, w in WIN:
            for sx in (1, -1):
                cut(ads, (sx * HW, y, (WIN_LO + WIN_HI) / 2), (0.3, w + 0.02, WIN_HI - WIN_LO + 0.02), WIN_R)
        for p in ads.data.polygons: p.material_index = 0
    ads['part'] = 'ads'
def textured(name, base_hex, rough, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; b = N['Principled BSDF']
    b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    d = N.new('ShaderNodeTexImage'); d.image = IMG['detail']
    a = N.new('ShaderNodeTexImage'); a.image = ao_img
    col = N.new('ShaderNodeRGB'); col.outputs[0].default_value = (*srgb(base_hex), 1)
    m1 = N.new('ShaderNodeMix'); m1.data_type = 'RGBA'; m1.blend_type = 'MULTIPLY'; m1.inputs['Factor'].default_value = 1
    nt.links.new(col.outputs[0], m1.inputs[6]); nt.links.new(d.outputs['Color'], m1.inputs[7])
    m2 = N.new('ShaderNodeMix'); m2.data_type = 'RGBA'; m2.blend_type = 'MULTIPLY'; m2.inputs['Factor'].default_value = 1
    nt.links.new(m1.outputs[2], m2.inputs[6]); nt.links.new(a.outputs['Color'], m2.inputs[7])
    nt.links.new(m2.outputs[2], b.inputs['Base Color'])
    return m
roof_m = textured('roof_textured', 'ffffff', 0.75)
grille_m = textured('grille_textured', 'ffffff', 0.5, 0.5)
mats = body.data.materials
for i, m in enumerate(list(mats)):
    if m.name.startswith(('body', 'band')): mats[i] = liv
    elif m.name.startswith('roof'): mats[i] = roof_m
    elif m.name.startswith('grille'): mats[i] = grille_m

# --- Export and render -------------------------------------------------------
tris = sum(len(o.data.loop_triangles) for o in scene.objects if o.type == 'MESH' and (o.data.calc_loop_triangles() or True))
print('TRIS', tris)

scene.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
scene.render.resolution_x, scene.render.resolution_y = 1600, 900
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.7, 0.78, 0.9, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); scene.collection.objects.link(sun)
sun.data.energy = 3.5; sun.rotation_euler = (math.radians(45), math.radians(10), math.radians(-35))
box('ground', (0, 0, -0.05), (30, 60, 0.1), 'under')
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam); scene.camera = cam
cam.data.lens = 35
target = Vector((0, -1.5, 2.0)); cam.location = Vector((13.5, -17, 3.6))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
scene.view_settings.view_transform = 'AgX'
scene.render.filepath = OUT_PNG
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'coach.blend'), relative_remap=True)
exec(open(os.path.join(os.path.dirname(__file__), 'sim_export.py')).read())   # the sim's copy, last
