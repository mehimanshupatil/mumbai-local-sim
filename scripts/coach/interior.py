# The saloon of a non-AC Mumbai EMU coach, after the reference clips: chequered
# steel floor, transverse benches in bays between the doors (steel in second class,
# blue cushions in first), barred partitions at each vestibule, grab rails with
# ring handles, luggage racks, caged fans and tube lights, louvred windows with a
# diamond mesh. Run by coach.py (exec), so it shares its names.

# --- Procedural materials, mapped by position in metres (no UVs needed) ------
def pmat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree
    return m, nt, nt.nodes, nt.links.new, nt.nodes['Principled BSDF']

def mnode(N, Lk, op, a, b=0.0):
    n = N.new('ShaderNodeMath'); n.operation = op
    for k, x in enumerate((a, b)):
        if isinstance(x, (int, float)): n.inputs[k].default_value = x
        else: Lk(x, n.inputs[k])
    return n.outputs[0]

def position(N, Lk):
    g = N.new('ShaderNodeNewGeometry'); s = N.new('ShaderNodeSeparateXYZ'); Lk(g.outputs['Position'], s.inputs['Vector'])
    return s.outputs['X'], s.outputs['Y'], s.outputs['Z']

def tread_material():
    """Chequer plate: raised lenses, alternating at +-45 degrees, 35 mm pitch."""
    m, nt, N, Lk, b = pmat('floor_tread')
    b.inputs['Base Color'].default_value = (*srgb('8d8f90'), 1)
    b.inputs['Metallic'].default_value = 0.85; b.inputs['Roughness'].default_value = 0.45
    x, y, _ = position(N, Lk)
    p = 0.035
    X = mnode(N, Lk, 'DIVIDE', x, p); Y = mnode(N, Lk, 'DIVIDE', y, p)
    fx = mnode(N, Lk, 'SUBTRACT', mnode(N, Lk, 'FRACT', X), 0.5)
    fy = mnode(N, Lk, 'SUBTRACT', mnode(N, Lk, 'FRACT', Y), 0.5)
    cell = mnode(N, Lk, 'ADD', mnode(N, Lk, 'FLOOR', X), mnode(N, Lk, 'FLOOR', Y))
    parity = mnode(N, Lk, 'SUBTRACT', 0.5, mnode(N, Lk, 'MULTIPLY', mnode(N, Lk, 'COSINE', mnode(N, Lk, 'MULTIPLY', cell, math.pi)), 0.5))
    a = mnode(N, Lk, 'MULTIPLY', mnode(N, Lk, 'ADD', fx, fy), 0.707)
    c = mnode(N, Lk, 'MULTIPLY', mnode(N, Lk, 'SUBTRACT', fx, fy), 0.707)
    def mixf(u, v, f):
        n = N.new('ShaderNodeMix'); n.data_type = 'FLOAT'; Lk(f, n.inputs['Factor']); Lk(u, n.inputs[2]); Lk(v, n.inputs[3]); return n.outputs[0]
    A = mixf(a, c, parity); B = mixf(c, a, parity)
    r = mnode(N, Lk, 'ADD', mnode(N, Lk, 'POWER', mnode(N, Lk, 'DIVIDE', A, 0.34), 2.0), mnode(N, Lk, 'POWER', mnode(N, Lk, 'DIVIDE', B, 0.09), 2.0))
    h = mnode(N, Lk, 'MAXIMUM', mnode(N, Lk, 'SUBTRACT', 1.0, r), 0.0)
    bump = N.new('ShaderNodeBump'); bump.inputs['Distance'].default_value = 0.002; bump.inputs['Strength'].default_value = 0.9
    Lk(h, bump.inputs['Height']); Lk(bump.outputs['Normal'], b.inputs['Normal'])
    # Worn: grime in the low parts and a scuffed, uneven sheen.
    noise = N.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 3.0
    ramp = N.new('ShaderNodeMix'); ramp.data_type = 'RGBA'
    Lk(noise.outputs['Fac'], ramp.inputs['Factor'])
    ramp.inputs[6].default_value = (*srgb('5d5e5e'), 1); ramp.inputs[7].default_value = (*srgb('a3a5a6'), 1)
    Lk(ramp.outputs[2], b.inputs['Base Color'])
    return m

def mesh_material():
    """Window grille: welded steel mesh of rounded diamond cells, each touching its
    neighbours at thick knots (photo of a window grille). Holes are rounded diamonds
    centred on two offset rectangular lattices; what they leave is wire, see-through
    elsewhere."""
    m, nt, N, Lk, b = pmat('window_mesh')
    b.inputs['Base Color'].default_value = (*srgb('3b3632'), 1)
    b.inputs['Metallic'].default_value = 0.6; b.inputs['Roughness'].default_value = 0.55
    _, y, z = position(N, Lk)
    u = mnode(N, Lk, 'DIVIDE', y, 0.115); v = mnode(N, Lk, 'DIVIDE', z, 0.09)
    def dist(du_off):
        du = mnode(N, Lk, 'ABSOLUTE', mnode(N, Lk, 'SUBTRACT', mnode(N, Lk, 'FRACT', mnode(N, Lk, 'ADD', u, du_off)), 0.5))
        dv = mnode(N, Lk, 'ABSOLUTE', mnode(N, Lk, 'SUBTRACT', mnode(N, Lk, 'FRACT', mnode(N, Lk, 'ADD', v, du_off)), 0.5))
        e = 1.35                                          # between a diamond (1) and an ellipse (2)
        return mnode(N, Lk, 'POWER', mnode(N, Lk, 'ADD', mnode(N, Lk, 'POWER', du, e), mnode(N, Lk, 'POWER', dv, e)), 1 / e)
    d = mnode(N, Lk, 'MINIMUM', dist(0.0), dist(0.5))
    wire = mnode(N, Lk, 'GREATER_THAN', d, 0.395)
    Lk(wire, b.inputs['Alpha'])
    return m

def lining_material():
    """Inside walls and ceiling: painted panels, darker and grubbier low down."""
    m = M['interior']; nt = m.node_tree; N = nt.nodes; Lk = nt.links.new; b = N['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.6
    _, _, z = position(N, Lk)
    def rgb(h):
        n = N.new('ShaderNodeRGB'); n.outputs[0].default_value = (*srgb(h), 1); return n.outputs[0]
    def mixc(a, b_, f):
        n = N.new('ShaderNodeMix'); n.data_type = 'RGBA'; Lk(f, n.inputs['Factor']); Lk(a, n.inputs[6]); Lk(b_, n.inputs[7]); return n.outputs[2]
    # Beige paint, grubby: darker below the windows, patchy grime, and rub marks
    # at shoulder height where people lean.
    col = mixc(rgb('a8a291'), rgb('d3cbb6'), mnode(N, Lk, 'GREATER_THAN', z, WIN_LO - 0.05))
    col = mixc(col, rgb('dcd6c6'), mnode(N, Lk, 'GREATER_THAN', z, CANT - 0.15))
    noise = N.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 4.0; noise.inputs['Detail'].default_value = 8.0
    grime = N.new('ShaderNodeMix'); grime.data_type = 'RGBA'; grime.blend_type = 'MULTIPLY'
    patch = mnode(N, Lk, 'MULTIPLY', mnode(N, Lk, 'MAXIMUM', mnode(N, Lk, 'SUBTRACT', noise.outputs['Fac'], 0.5), 0.0), 1.2)
    Lk(patch, grime.inputs['Factor'])
    Lk(col, grime.inputs[6]); grime.inputs[7].default_value = (*srgb('8a8270'), 1)
    # Scuffed beside each doorway, where hands and shoulders rub the walls: darkest within
    # a metre of the door, around shoulder height (the sim's coach-livery.ts does the same).
    y = position(N, Lk)[1]
    dd = None
    for d in DOORS:
        e = mnode(N, Lk, 'ABSOLUTE', mnode(N, Lk, 'SUBTRACT', y, d))
        dd = e if dd is None else mnode(N, Lk, 'MINIMUM', dd, e)
    near = mnode(N, Lk, 'SUBTRACT', 1.0, mnode(N, Lk, 'MINIMUM', mnode(N, Lk, 'MAXIMUM', mnode(N, Lk, 'DIVIDE', mnode(N, Lk, 'SUBTRACT', dd, 0.75), 0.65), 0.0), 1.0))
    high = mnode(N, Lk, 'SUBTRACT', 1.0, mnode(N, Lk, 'MINIMUM', mnode(N, Lk, 'MAXIMUM', mnode(N, Lk, 'DIVIDE', mnode(N, Lk, 'SUBTRACT', mnode(N, Lk, 'ABSOLUTE', mnode(N, Lk, 'SUBTRACT', z, WIN_LO + 0.35)), 0.7), 0.4), 0.0), 1.0))
    n2 = N.new('ShaderNodeTexNoise'); n2.inputs['Scale'].default_value = 7.0; n2.inputs['Detail'].default_value = 6.0
    rub = mnode(N, Lk, 'MULTIPLY', mnode(N, Lk, 'MULTIPLY', near, high), mnode(N, Lk, 'MULTIPLY', mnode(N, Lk, 'MAXIMUM', mnode(N, Lk, 'SUBTRACT', n2.outputs['Fac'], 0.3), 0.0), 0.85))
    scuff = N.new('ShaderNodeMix'); scuff.data_type = 'RGBA'; scuff.blend_type = 'MULTIPLY'
    Lk(rub, scuff.inputs['Factor']); Lk(grime.outputs[2], scuff.inputs[6]); scuff.inputs[7].default_value = (0.55, 0.53, 0.5, 1)
    Lk(scuff.outputs[2], b.inputs['Base Color'])

lining_material()
M['tread'] = tread_material()
M['mesh'] = mesh_material()
M['stainless'] = mat('stainless', srgb('c3c5c4'), 0.3, 0.95)
M['bench'] = mat('bench_steel', srgb('a9abaa'), 0.35, 0.9)

def perforated_material():
    """Second-class bench backs: stainless sheet punched with rows of small holes."""
    m, nt, N, Lk, b = pmat('bench_perforated')
    b.inputs['Metallic'].default_value = 0.9; b.inputs['Roughness'].default_value = 0.38
    x, y, z = position(N, Lk)
    p = 0.016
    u = mnode(N, Lk, 'SUBTRACT', mnode(N, Lk, 'FRACT', mnode(N, Lk, 'DIVIDE', mnode(N, Lk, 'ADD', x, y), p)), 0.5)
    v = mnode(N, Lk, 'SUBTRACT', mnode(N, Lk, 'FRACT', mnode(N, Lk, 'DIVIDE', z, p)), 0.5)
    hole = mnode(N, Lk, 'LESS_THAN', mnode(N, Lk, 'ADD', mnode(N, Lk, 'MULTIPLY', u, u), mnode(N, Lk, 'MULTIPLY', v, v)), 0.035)
    c = N.new('ShaderNodeMix'); c.data_type = 'RGBA'; Lk(hole, c.inputs['Factor'])
    c.inputs[6].default_value = (*srgb('a9abaa'), 1); c.inputs[7].default_value = (*srgb('1e1f1f'), 1)
    Lk(c.outputs[2], b.inputs['Base Color'])
    return m
M['perforated'] = perforated_material()
M['fan_black'] = mat('fan_guard', srgb('b4b8ba'), 0.4, 0.7)   # pale grey guard and blades, as on the saloons' fans (reference clips)
M['vent'] = mat('roof_vent', srgb('2b2d2f'), 0.6)
M['alarm'] = mat('alarm_red', srgb('b3161a'), 0.45)
M['switch'] = mat('switch_box', srgb('8e9295'), 0.5, 0.4)
M['vinyl'] = mat('floor_vinyl', srgb('aeb2b4'), 0.45)        # the AC saloon's light grey floor, end to end (the maintainer's AC clips)
M['yellow'] = mat('pole_yellow', srgb('e2b51c'), 0.4)        # the AC coach's door poles
M['extinguisher'] = mat('extinguisher', srgb('a8141b'), 0.35, 0.2)
M['led_box'] = mat('led_box', srgb('141414'), 0.4)
M['led'] = mat('led', (0, 0, 0), 0.4)
lb = M['led'].node_tree.nodes['Principled BSDF']
# Red dot-matrix in the non-AC coach, green in the AC one (AC clip: green boards at each vestibule).
lb.inputs['Emission Color'].default_value = ((0.1, 1.0, 0.25, 1) if AC else (1.0, 0.08, 0.02, 1)); lb.inputs['Emission Strength'].default_value = 2.5
M['diffuser'] = mat('diffuser', srgb('eeeae0'), 0.5)
M['teal'] = mat('teal_trim', srgb('1d8790'), 0.45)
M['sheet'] = mat('luggage_sheet', srgb('9ea2a3'), 0.42, 0.85)
M['cushion'] = mat('cushion', srgb('1f5a8c'), 0.55)
M['wood'] = mat('louvre', srgb('a3a7a4'), 0.45, 0.6)   # aluminium shutters, grey as on 5527A's windows (#153)
M['fan'] = mat('fan', srgb('4a4b4d'), 0.5, 0.6)
M['tube'] = mat('tube', (1, 1, 1), 0.3)
tb = M['tube'].node_tree.nodes['Principled BSDF']
tb.inputs['Emission Color'].default_value = (1.0, 0.98, 0.92, 1); tb.inputs['Emission Strength'].default_value = 12.0

# --- Small parts, shared meshes ---------------------------------------------
def tube(name, a, b, r=0.016, material='stainless', verts=8):
    a, b = Vector(a), Vector(b); d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=max(verts, 8), radius=r, depth=d.length, location=(a + b) / 2)
    o = bpy.context.active_object; o.name = name
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))   # round, not faceted
    o.data.materials.append(M[material]); return o

def instance(src, loc, name=None):
    o = bpy.data.objects.new(name or src.name, src.data); o.location = loc
    o.rotation_euler = src.rotation_euler; o.scale = src.scale; scene.collection.objects.link(o); return o

# Floor plate over the whole saloon.
fl = box('floor', (0, (SALOON0 + L / 2 - END_WALL) / 2, FLOOR + 0.004), (2 * IW, L / 2 - END_WALL - SALOON0, 0.008), 'tread')
# Through each open end of the AC coach (coach.py's OPEN_ENDS), chequer plate across the
# doorway and over the gap to midway, where the next coach's plate meets it (AC clip).
for sy in OPEN_ENDS:
    y0_, y1_ = sy * (L / 2 - END_WALL - 0.01), sy * (L / 2 + GAP)
    plate_ = box('gangway_plate', (0, (y0_ + y1_) / 2, FLOOR + 0.006), (AC_END[0] + 0.28, abs(y1_ - y0_), 0.012), 'tread')
    plate_['part'] = f"end_open_{'pos' if sy > 0 else 'neg'}"   # drawn only where the end is open

# Windows from inside: diamond mesh at the outer face, louvres in the upper part (the AC
# coach's are sealed glass: neither).
for y, win_w in ([] if AC else WIN):
    for sx in (1, -1):
        bpy.ops.mesh.primitive_plane_add(size=1, location=(sx * (HW - 0.012), y, (WIN_LO + WIN_HI) / 2), rotation=(0, math.pi / 2, 0))
        g = bpy.context.active_object; g.name = 'winmesh'; g.scale = ((WIN_HI - WIN_LO), win_w, 1)
        g.data.materials.append(M['mesh'])
        top = WIN_HI - 0.02
        for k in range(7):
            z = top - 0.035 - k * 0.062
            s = box('louvre', (0, 0, 0), (0.012, win_w - 0.02, 0.07), 'wood')
            s.location = (sx * (IW + 0.02), y, z); s.rotation_euler = (0, sx * math.radians(-35), 0)

# Bays between the vestibules. Each vestibule spans its door and a little more.
VEST = DOOR_W / 2 + 0.05
edges = [SALOON0] + [e for d in DOORS for e in (d - VEST, d + VEST)] + [L / 2 - END_WALL]
BAYS = [(edges[i], edges[i + 1]) for i in range(0, len(edges), 2)]
AISLE = 0.36                    # half-width of the aisle between benches
SEAT_H, SEAT_D, BACK_H = FLOOR + 0.45, 0.45, FLOOR + 0.98
X_IN, X_OUT = AISLE, IW - 0.03  # bench from the aisle to the wall
BX = (X_IN + X_OUT) / 2; BW = X_OUT - X_IN
if AC:   # one floor through bays and doorways alike; chequer plate only on the gangway's walkway
    box('floor_vinyl', (0, (SALOON0 + L / 2 - END_WALL) / 2, FLOOR + 0.0095), (2 * IW, L / 2 - END_WALL - SALOON0, 0.003), 'vinyl')

def bent(name, pts, r=0.016, fillet=0.1, material='stainless'):
    """A tube bent through pts, each corner rounded to the fillet radius (as the
    stainless railings are bent, not welded at corners)."""
    pts = [Vector(p) for p in pts]
    path = [pts[0]]
    for a, b, c in zip(pts, pts[1:], pts[2:]):
        u, v = (a - b), (c - b)
        f = min(fillet, u.length / 2, v.length / 2)
        p0, p1 = b + u.normalized() * f, b + v.normalized() * f
        for k in range(7):                       # quadratic arc from p0 to p1 about the corner
            t = k / 6
            path.append((1 - t) ** 2 * p0 + 2 * (1 - t) * t * b + t * t * p1)
    path.append(pts[-1])
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '3D'
    cu.bevel_depth = r; cu.bevel_resolution = 1; cu.use_fill_caps = True
    sp = cu.splines.new('POLY'); sp.points.add(len(path) - 1)
    for q, p in zip(sp.points, path): q.co = (*p, 1)
    o = bpy.data.objects.new(name, cu); scene.collection.objects.link(o)
    cu.materials.append(M[material])
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.convert(target='MESH')
    return bpy.context.active_object

def catmull(pts, n=4):
    """Points through pts, smoothed (Catmull-Rom, n samples per span)."""
    P = [pts[0]] + list(pts) + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = (Vector(P[j]) for j in (i - 1, i, i + 1, i + 2))
        for k in range(n):
            t = k / n
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(Vector(pts[-1])); return out

# A second-class bench in side section (d: out from its back's plane, z): one steel
# sheet, from the rolled front lip over the dished seat, curving up into the reclined
# back and rolled over at the top.
BENCH_SECTION = [(SEAT_D + 0.02, SEAT_H - 0.07), (SEAT_D + 0.04, SEAT_H - 0.01), (SEAT_D - 0.04, SEAT_H + 0.005),
                 (0.22, SEAT_H - 0.015), (0.12, SEAT_H + 0.0), (0.085, SEAT_H + 0.08), (0.07, SEAT_H + 0.25),
                 (0.045, BACK_H - 0.08), (0.04, BACK_H), (0.07, BACK_H + 0.035)]

def sheet_bench(y_back, facing, sx, plain=False):
    sec = catmull([Vector((0, d, z)) for d, z in BENCH_SECTION], 4)
    bm = bmesh.new()
    rows = []
    for x in (X_IN, X_OUT):
        rows.append([bm.verts.new((sx * x, y_back + facing * p.y, p.z)) for p in sec])
    for i in range(len(sec) - 1):
        f = bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
        f.material_index = 0 if plain or sec[i].y > SEAT_D else 1   # perforated all over but the rolled lip (the AC coach's plain)
        f.smooth = True
    o = obj_from_bm(bm, 'bench', ['bench', 'perforated'])
    so = o.modifiers.new('sheet', 'SOLIDIFY'); so.thickness = 0.012; so.offset = 0
    return o

def back_handle(y_back, facing, sx):
    """The grab handle at a bench back's aisle end: a tube up from the back's top and over
    toward the aisle, held by standing passengers (reference clips, both saloons)."""
    y = y_back + facing * 0.05
    bent('bench_handle', [(sx * (X_IN + 0.16), y, BACK_H - 0.02), (sx * (X_IN + 0.16), y, BACK_H + 0.12),
                          (sx * (X_IN + 0.02), y, BACK_H + 0.12), (sx * (X_IN + 0.02), y, BACK_H - 0.12)], 0.014, 0.05)

def bench(y_back, facing, sx, kind):
    """One bench: seat and back, its back at y_back, the sitter facing +y or -y."""
    yc = y_back + facing * (0.04 + SEAT_D / 2)
    back_handle(y_back, facing, sx)
    if kind != 'first':
        sheet_bench(y_back, facing, sx, plain=AC)
        box('pedestal', (sx * BX, yc, (FLOOR + SEAT_H - 0.03) / 2), (BW - 0.3, 0.05, SEAT_H - 0.03 - FLOOR), 'bench')
        return
    mat_ = 'cushion' if kind == 'first' else 'bench'
    th = 0.09 if kind == 'first' else 0.03
    s = box('seat', (sx * BX, yc, SEAT_H - th / 2), (BW, SEAT_D, th), mat_)
    bk = box('back', (sx * BX, y_back + facing * (0.03 + th / 2), (SEAT_H + BACK_H) / 2), (BW, th, BACK_H - SEAT_H), mat_ if kind == 'first' else 'perforated')
    if kind == 'first':
        for o in (s, bk):
            bv = o.modifiers.new('bevel', 'BEVEL'); bv.width = 0.025; bv.segments = 3
        box('seatpan', (sx * BX, yc, SEAT_H - th - 0.015), (BW, SEAT_D, 0.03), 'bench')
    box('pedestal', (sx * BX, yc, (FLOOR + SEAT_H - th) / 2), (BW - 0.3, 0.05, SEAT_H - th - FLOOR), 'bench')

def partition(y, sx):
    """At a vestibule: a steel panel up to the bench back, bars above to rack height."""
    box('panel', (sx * BX, y, (FLOOR + BACK_H) / 2), (BW, 0.03, BACK_H - FLOOR), 'bench')
    # Above the panel, horizontal bars up to the rack, inside one bent tube: up the
    # aisle post and over a big rounded corner into the top rail (photo of a saloon).
    top, f = FLOOR + 1.95, 0.45
    bent('partition_frame', [(sx * X_IN, y, FLOOR), (sx * X_IN, y, top), (sx * X_OUT, y, top)], 0.02, f)
    z = BACK_H + 0.011              # the first bar caps the panel's top edge
    while z < top - 0.05:
        t = 1 - math.sqrt(max(0.0, (top - z) / f)) if z > top - f else 0.0
        tube('bar', (sx * (X_IN + f * t * t), y, z), (sx * X_OUT, y, z), 0.011)
        z += 0.11

# Compartments. Each door serves one, its kind read from the door's style (8 is the
# luggage compartment). Where the bay
# between two doors joins two different kinds, a grille closes it at mid-bay, in place
# of the back-to-back benches' gap; two compartments of the same kind stay open. Luggage
# and divyangjan are short: each is closed off at its own doorway's edge instead, luggage
# by a steel wall, divyangjan by a grille.
STYLE_KIND = {0: 'second', 5: 'second', 1: 'first', 4: 'first', 6: 'ladies-first', 2: 'disabled', 3: 'ladies', 7: 'senior', 8: 'luggage'}
DOOR_KIND = [STYLE_KIND.get(st, 'second') for st in DOOR_STYLES]
# An AC local has no classes (#153): its compartments are only ladies', divyangjan and
# general, so no cushioned first-class benches (the maintainer, #179).
if AC: DOOR_KIND = [{'first': 'second', 'ladies-first': 'ladies', 'senior': 'second', 'luggage': 'second'}.get(k, k) for k in DOOR_KIND]
CUSHIONED = ('first', 'ladies-first')
SHORT = ('luggage', 'disabled')

def seats(ya, yb, kind, sx, back_a=True, back_b=True):
    """Fit out the stretch ya..yb on one side: benches facing each other across it, or,
    for luggage, a steel side bench along the wall under steel sheet with teal trim."""
    if kind == 'luggage':
        x = sx * (IW - 0.2)
        box('luggage_bench', (x, (ya + yb) / 2, SEAT_H - 0.02), (0.4, yb - ya - 0.2, 0.04), 'sheet')
        for y in (ya + 0.2, yb - 0.2):
            box('luggage_bench_leg', (x, y, (FLOOR + SEAT_H) / 2), (0.36, 0.04, SEAT_H - FLOOR - 0.04), 'sheet')
        box('luggage_lining', (sx * (IW - 0.008), (ya + yb) / 2, (FLOOR + WIN_LO - 0.06) / 2), (0.012, yb - ya, WIN_LO - 0.06 - FLOOR), 'sheet')
        box('teal_trim', (sx * (IW - 0.012), (ya + yb) / 2, WIN_LO - 0.06), (0.016, yb - ya, 0.04), 'teal')
        box('teal_skirting', (sx * (IW - 0.014), (ya + yb) / 2, FLOOR + 0.05), (0.02, yb - ya, 0.1), 'teal')
        return
    seat = 'first' if kind in CUSHIONED else 'second'
    if back_a: bench(ya, 1, sx, seat)
    if back_b: bench(yb, -1, sx, seat)

def two_seater(y_back, facing, sx, kind):
    """A bench two seats wide, from the wall in (TWO_W), for beside the AC gangway."""
    global X_IN, BX, BW
    saved = X_IN, BX, BW
    X_IN = X_OUT - TWO_W; BX = (X_IN + X_OUT) / 2; BW = X_OUT - X_IN
    bench(y_back, facing, sx, 'first' if kind in CUSHIONED else 'second')
    X_IN, BX, BW = saved

TWO_W = 0.95                    # two seats

def divider(y, wall):
    """Across the whole saloon at y: a steel wall, or a grille (a steel panel to bench-back
    height, vertical bars above it up to the ceiling), its edges trimmed. None in the AC
    coach: it is open end to end, its compartments told apart only by their boards (the
    maintainer, #179)."""
    if AC: return
    if wall:
        extrude(inner_right, y - 0.015, y + 0.015, 'divider_wall', ['sheet'])   # the saloon's own section: fits the curved ceiling
        for sx in (1, -1):
            box('teal_trim', (sx * (IW - 0.03), y, (FLOOR + ceiling_z(IW)) / 2), (0.05, 0.05, ceiling_z(IW) - FLOOR), 'teal')
        box('teal_trim', (0, y, FLOOR + 0.05), (2 * IW, 0.05, 0.1), 'teal')
        return
    box('divider_panel', (0, y, (FLOOR + BACK_H) / 2), (2 * IW, 0.03, BACK_H - FLOOR), 'bench')
    for x in (-0.4, 0.4):
        tube('divider_post', (x, y, FLOOR), (x, y, ceiling_z(abs(x))), 0.02)
    z = BACK_H + 0.011              # the first bar caps the panel's top edge
    while z < ceiling_z(IW) - 0.05:
        tube('divider_bar', (-IW, y, z), (IW, y, z), 0.011)
        z += 0.11

last = len(BAYS) - 1
for i, (y0, y1) in enumerate(BAYS):
    # The doors at either end of this bay (an end bay has only one).
    kA = DOOR_KIND[i - 1] if i > 0 else DOOR_KIND[0]
    kB = DOOR_KIND[i] if i < last else DOOR_KIND[-1]
    if i == 0 or i == last:
        for sx in (1, -1):
            ya, yb = y0, y1
            if kA != 'luggage': partition(y1 if i == 0 else y0, sx)
            short = y1 - y0 <= 2.2   # a short end bay: one bench, its back to the end wall
            end_sy = -1 if i == 0 else 1
            if AC and end_sy in OPEN_ENDS:
                # The AC coach's bench against an open end is a two-seater, the walkway
                # widening to the gangway's doorway beside it (the maintainer's AC clips).
                seats(ya, yb, kA, sx, back_a=(i != 0 and not short), back_b=(i != last and not short))
                two_seater(ya if i == 0 else yb, 1 if i == 0 else -1, sx, kA)
            else:
                seats(ya, yb, kA, sx, back_a=(i == 0 or not short), back_b=(i == last or not short))
        continue
    yc = (y0 + y1) / 2
    if (kA in SHORT or kB in SHORT) and kA != kB:
        # A short compartment is only its doorway (and the end bay): its wall or grille stands
        # at the doorway's edge, and this whole bay belongs to the compartment beyond.
        short_a = kA in SHORT
        k = kB if short_a else kA
        divider(y0 if short_a else y1, (kA if short_a else kB) == 'luggage')
        for sx in (1, -1):
            partition(y1 if short_a else y0, sx)
            seats(y0, yc, k, sx); seats(yc, y1, k, sx)
        continue
    for sx in (1, -1):
        if kA != 'luggage': partition(y0, sx)
        if kB != 'luggage': partition(y1, sx)
        seats(y0, yc, kA, sx); seats(yc, y1, kB, sx)
    if kA != kB:
        divider(yc, 'luggage' in (kA, kB))

# Overhead: grab rails, two over each side (over the aisle's edge, and further out over
# the benches, a little higher), on drops from the ceiling, all hung with loops; luggage racks.
RAIL_Z = FLOOR + 2.02
RAILS = [(0.42, RAIL_Z, 0.27), (0.8, RAIL_Z + 0.08, 0.42)]   # (x, z, loop pitch), counted off the reference clips
for sx in (1, -1):
    for xr, zr, _ in RAILS:
        tube('grabrail', (sx * xr, SALOON0 + 0.1, zr), (sx * xr, L / 2 - END_WALL - 0.1, zr), 0.016)
        y = SALOON0 + 0.6
        while y < L / 2 - END_WALL - 0.5:
            tube('drop', (sx * xr, y, zr), (sx * xr, y, ceiling_z(xr)), 0.012)
            y += 1.6
    for y0, y1 in BAYS:
        for k in range(4):
            tube('rack', (sx * (1.28 + k * 0.13), y0 + 0.1, FLOOR + 1.98 - k * 0.04), (sx * (1.28 + k * 0.13), y1 - 0.1, FLOOR + 1.98 - k * 0.04), 0.011)
# Hand loops (the maintainer's photo of them, #179): a stainless D, its flat side up and its
# plane along the coach, on a flat stem hung from a collar clamped round the rail. One mesh,
# built once and instanced: the D swept as a 12 mm tube through 11 points, six sides round.
def hand_loop():
    bm = bmesh.new()
    path = [(-0.04, 0.0), (0.04, 0.0)] + [(0.062 * math.cos(math.radians(a)), -0.012 + 0.068 * math.sin(math.radians(a)))
                                          for a in range(-10, -171, -20)]
    pts = [Vector((0.0, y, z)) for y, z in path]
    n, r = 6, 0.006
    rings = []
    for i, p in enumerate(pts):
        t = (pts[(i + 1) % len(pts)] - pts[i - 1]).normalized()
        u = Vector((1, 0, 0)); v = t.cross(u).normalized()
        rings.append([bm.verts.new(p + r * (math.cos(2 * math.pi * k / n) * u + math.sin(2 * math.pi * k / n) * v)) for k in range(n)])
    for i in range(len(rings)):
        ra, rb = rings[i], rings[(i + 1) % len(rings)]
        for k in range(n): bm.faces.new((ra[k], ra[(k + 1) % n], rb[(k + 1) % n], rb[k]))
    def block(c, s):
        g = bmesh.ops.create_cube(bm, size=1)['verts']
        for vv in g: vv.co = Vector((vv.co.x * s[0] + c[0], vv.co.y * s[1] + c[1], vv.co.z * s[2] + c[2]))
    block((0, 0, 0.05), (0.004, 0.014, 0.1))          # the flat stem, loop top to the collar
    block((0, 0, 0.106), (0.012, 0.012, 0.016))       # the link
    block((0, 0, 0.12), (0.042, 0.03, 0.044))         # the collar round the rail
    me = bpy.data.meshes.new('handle'); bm.to_mesh(me); bm.free()
    for f in me.polygons: f.use_smooth = True
    o = bpy.data.objects.new('handle', me); scene.collection.objects.link(o); me.materials.append(M['stainless'])
    return o
loop_src = hand_loop()
first = True
for sx in (1, -1):
    for xr, zr, pitch in RAILS:
        y = SALOON0 + 0.35
        while y < L / 2 - END_WALL - 0.3:
            at = (sx * xr, y, zr - 0.12)      # the collar's middle on the rail's axis
            if first: loop_src.location = at; first = False
            else: instance(loop_src, at)
            y += pitch

# Caged fans in a row over each side of the aisle, tilted toward it.

def fan_unit():
    """A caged ceiling fan, black: a front grille of rings and spokes, a domed back cage,
    three blades and the motor, on a short stalk. Built once, then instanced."""
    parts = []
    R = 0.21
    for r in (0.07, 0.14, R):
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=0.004, major_segments=16, minor_segments=3, location=(0, 0, -0.05))
        parts.append(bpy.context.active_object)
    for k in range(8):
        a = k * math.pi / 4
        parts.append(tube('spoke', (0, 0, -0.05), (R * math.cos(a), R * math.sin(a), -0.05), 0.003, 'fan_black', 4))
        parts.append(tube('cage', (R * math.cos(a), R * math.sin(a), -0.05), (0.08 * math.cos(a), 0.08 * math.sin(a), 0.07), 0.003, 'fan_black', 4))
    for k in range(3):
        a = k * 2 * math.pi / 3
        bl = box('blade', (0.08, 0, 0), (0.15, 0.07, 0.006), 'fan_black')   # built pointing +x from the hub
        bl.rotation_euler = (math.radians(20), 0, a); parts.append(bl)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.07, depth=0.12, location=(0, 0, 0.1)); motor = bpy.context.active_object
    stalk = tube('stalk', (0, 0, 0.16), (0, 0, 0.32), 0.02, 'fan', 8)
    for o in parts:
        o.data.materials.clear(); o.data.materials.append(M['fan_black'])
    # The motor housing and its stalk are dark, the guard and blades pale (AC clip, frames 2 and 10).
    for o in (motor, stalk):
        o.data.materials.clear(); o.data.materials.append(M['fan_black']); o.data.materials.append(M['fan'])
        for poly in o.data.polygons: poly.material_index = 1
        parts.append(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join(); f = bpy.context.active_object; f.name = 'fan'
    return f
fan_src = fan_unit()
FAN_X = 0.98
fan_y = [(y0 + y1) / 2 + o for y0, y1 in BAYS for o in ((-0.95, 0.95) if y1 - y0 > 3 else (0,))]
zc = ceiling_z(FAN_X) - 0.3
fan_src.location = (FAN_X, fan_y[0], zc); fan_src.rotation_euler = (0, math.radians(25), 0)    # face tilted toward the aisle
for i, y in enumerate(fan_y):
    for sx in (1, -1):
        if i == 0 and sx == 1: continue
        f_ = instance(fan_src, (sx * FAN_X, y, zc), 'fan'); f_.rotation_euler = (0, math.radians(25 * sx), 0)

# Next-station LED boards: a black box hung from the ceiling to one side of the aisle
# at each vestibule (alternating sides), its red dot-matrix face toward each bay.
for i, d in enumerate(DOORS):
    xb = (1 if i % 2 == 0 else -1) * 0.78
    zc = ceiling_z(abs(xb)) - 0.2
    box('led_board', (xb, d, zc), (0.62, 0.12, 0.13), 'led_box')
    for f_ in (1, -1):
        box('led_face', (xb, d + f_ * 0.061, zc - 0.005), (0.54, 0.004, 0.06), 'led')
    for dx in (-0.22, 0.22):
        tube('led_hanger', (xb + dx, d, zc + 0.065), (xb + dx, d, ceiling_z(abs(xb + dx))), 0.008, 'stainless', 6)

# The AC coach's closed doorways from inside (the maintainer's AC clips): a strip down
# each side of the leaves, striped red and yellow.
STRIPE = 0.1
if AC:
    for d in DOORS:
        for sx in (1, -1):
            for dy in (-1, 1):
                for k in range(int((DOOR_TOP - FLOOR) / STRIPE)):
                    box('door_edge', (sx * (IW - 0.004), d + dy * (DOOR_W / 2 + 0.025), FLOOR + (k + 0.5) * STRIPE),
                        (0.012, 0.05, STRIPE), 'alarm' if k % 2 else 'yellow')

# In each doorway, the pole people hold to hang out of the door (the AC coach's closed
# doors have none: the maintainer's AC clips); and a rail across the vestibule ceiling.
for d in DOORS:
    for sx in ([] if AC else (1, -1)):
        tube('door_pole', (sx * (IW - 0.42), d, FLOOR), (sx * (IW - 0.42), d, ceiling_z(IW - 0.42)), 0.019, 'stainless')
    tube('vestibule_rail', (-(IW - 0.42), d, RAIL_Z + 0.05), (IW - 0.42, d, RAIL_Z + 0.05), 0.016)

# Each side of the AC coach's end doorway, the electrical cabinets: two mustard doors
# floor to near the ceiling, a dark line between, a lock each (the maintainer's AC clips).
M['cabinet'] = mat('cabinet', srgb('c9a23a'), 0.5)
CAB_H = 1.95
for sy in OPEN_ENDS:
    yw = sy * (L / 2 - END_WALL - 0.012)
    for sx in (1, -1):
        x0, x1 = AC_END[0] / 2 + 0.1, IW - 0.12
        xm = sx * (x0 + x1) / 2
        box('end_cabinet', (xm, yw, FLOOR + 0.05 + CAB_H / 2), (x1 - x0, 0.02, CAB_H), 'cabinet')
        box('cabinet_split', (xm, yw - sy * 0.011, FLOOR + 0.05 + CAB_H / 2), (0.008, 0.004, CAB_H - 0.04), 'dark')
        for dx in (-0.05, 0.05):
            box('cabinet_lock', (xm + dx, yw - sy * 0.013, FLOOR + 1.1), (0.025, 0.006, 0.05), 'dark')

# Beside each vestibule, above the windows: the switch box for the fans and lights on one
# side, the passenger alarm (a red box, its handle hanging below) on the other; in the AC
# coach a fire extinguisher stands in the vestibule's corner (reference clips).
SIDE_Z = WIN_HI + 0.14
for i, d in enumerate(DOORS):
    sx = 1 if i % 2 == 0 else -1
    y = d + VEST + 0.2
    box('switch_box', (sx * (IW - 0.035), y, SIDE_Z), (0.05, 0.26, 0.17), 'switch')
    ya = d - VEST - 0.2
    box('alarm_box', (sx * (IW - 0.03), ya, SIDE_Z), (0.045, 0.11, 0.14), 'alarm')
    bent('alarm_handle', [(sx * (IW - 0.06), ya - 0.04, SIDE_Z - 0.05), (sx * (IW - 0.06), ya - 0.04, SIDE_Z - 0.12),
                          (sx * (IW - 0.06), ya + 0.04, SIDE_Z - 0.12), (sx * (IW - 0.06), ya + 0.04, SIDE_Z - 0.05)], 0.008, 0.02, 'alarm')
    if AC:
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.075, depth=0.5, location=(-sx * (IW - 0.12), d + VEST - 0.12, FLOOR + 0.3))
        ex = bpy.context.active_object; ex.name = 'extinguisher'; ex.data.materials.append(M['extinguisher'])
# The light fixture runs down the middle of the ceiling: a housing with a diffuser
# per bay, the tube behind it.
LIGHT_X, VENT_X = 1.1, 0.45
if AC:
    # The AC saloon's ceiling (AC clip, frames 1, 4 and 9): an air duct down each side of
    # the middle, the whole length of the saloon over bays and vestibules alike, its
    # diffuser a dark slot of close slats in a pale frame; the strip lights unbroken too.
    ya, yb = SALOON0 + 0.25, L / 2 - END_WALL - 0.25
    ym, ln = (ya + yb) / 2, yb - ya
    for sx in (1, -1):
        box('ac_duct', (sx * VENT_X, ym, ceiling_z(VENT_X) - 0.03), (0.3, ln, 0.05), 'diffuser')
        box('ac_diffuser', (sx * VENT_X, ym, ceiling_z(VENT_X) - 0.057), (0.18, ln, 0.006), 'vent')
        for k in range(int(ln / 0.25)):
            box('vent_slat', (sx * VENT_X, ya + 0.125 + k * 0.25, ceiling_z(VENT_X) - 0.062), (0.19, 0.012, 0.006), 'stainless')
        box('light_housing', (sx * LIGHT_X, ym, ceiling_z(LIGHT_X) - 0.03), (0.16, ln, 0.05), 'diffuser')
        box('tubelight', (sx * LIGHT_X, ym, ceiling_z(LIGHT_X) - 0.058), (0.08, ln - 0.1, 0.012), 'tube')
for y0, y1 in ([] if AC else BAYS):
    ln = y1 - y0 - 0.3
    for sx in (1, -1):
        box('light_housing', (sx * LIGHT_X, (y0 + y1) / 2, ceiling_z(LIGHT_X) - 0.03), (0.16, ln + 0.1, 0.05), 'diffuser')
        box('tubelight', (sx * LIGHT_X, (y0 + y1) / 2, ceiling_z(LIGHT_X) - 0.058), (0.08, ln, 0.012), 'tube')
        # The roof vent: a dark slot with cross slats, down each side of the ceiling's middle.
        box('roof_vent', (sx * VENT_X, (y0 + y1) / 2, ceiling_z(VENT_X) - 0.008), (0.16, ln, 0.012), 'vent')
        for k in range(int(ln / 0.6)):
            box('vent_slat', (sx * VENT_X, y0 + 0.15 + 0.3 + k * 0.6, ceiling_z(VENT_X) - 0.016), (0.17, 0.02, 0.006), 'stainless')

# Light the saloon for renders (not part of the model).
for y in range(-8, 9, 4):
    lt = bpy.data.lights.new('saloon', 'AREA'); lt.energy = 28; lt.size = 1.2; lt.color = (1, 0.97, 0.9)
    lo = bpy.data.objects.new('saloon_light', lt); lo.location = (0, y, ceiling_z(0) - 0.05); scene.collection.objects.link(lo)

# TV screens showing ads (the maintainer: in every class, AC too): in each long bay, one each
# side in line with the fans, between the bay's two, hung from the ceiling with a screen each
# way along the coach (textures/tv.png, drawn by textures.mjs; the sim moves them on slide by
# slide). Every screen is UV'd onto the atlas's first slide (top left).
TV_W, TV_H, TV_D = 0.56, 0.33, 0.05            # a 24-inch screen's case
tv_img = bpy.data.images.load(os.path.join(OUT, 'textures', 'tv.png'))
tm = bpy.data.materials.new('tv_screen'); tm.use_nodes = True
tnt = tm.node_tree; tb = tnt.nodes['Principled BSDF']; tb.inputs['Roughness'].default_value = 0.25
tt = tnt.nodes.new('ShaderNodeTexImage'); tt.image = tv_img
tnt.links.new(tt.outputs['Color'], tb.inputs['Base Color'])
tnt.links.new(tt.outputs['Color'], tb.inputs['Emission Color']); tb.inputs['Emission Strength'].default_value = 0.6
M['tv_screen'] = tm
M['tv_case'] = mat('tv_case', srgb('1b1c1e'), 0.5)
tbm = bmesh.new(); tuv = tbm.loops.layers.uv.new('UVMap')
TV_X = FAN_X - 0.12                            # its middle, a little in from the fans' line
TVS = [(sx, (y0 + y1) / 2) for y0, y1 in BAYS if y1 - y0 > 3 for sx in (1, -1)]
for sx, y in TVS:
    xc = sx * TV_X
    zt = ceiling_z(TV_X + TV_W / 2) - 0.04 - TV_H / 2   # its top just clear of the ceiling's curve
    box('tv_case', (xc, y, zt), (TV_W, TV_D, TV_H), 'tv_case')
    tube('tv_mount', (xc, y, zt + TV_H / 2), (xc, y, ceiling_z(TV_X) + 0.02), 0.02, 'tv_case', 8)
    for face in (1, -1):
        yf = y + face * (TV_D / 2 + 0.002)
        # Seen from the face's side (looking along -face), right is -face * x.
        corners = [(-1, -1, 0, 0.5), (1, -1, 0.5, 0.5), (1, 1, 0.5, 1), (-1, 1, 0, 1)]
        vs = [tbm.verts.new((xc - face * a * (TV_W - 0.03) / 2, yf, zt + b * (TV_H - 0.03) / 2)) for a, b, _, _ in corners]
        f = tbm.faces.new(vs)   # counter-clockwise seen from the face's side, so it faces +-y
        for loop, c in zip(f.loops, corners): loop[tuv].uv = (c[2], c[3])
if TVS: obj_from_bm(tbm, 'tv_screen', ['tv_screen'])
print('TV bottom above rail', round(ceiling_z(TV_X + TV_W / 2) - 0.04 - TV_H - (RAIL_Z + 0.08), 3))

# Signs (textures/inside.png, drawn by textures.mjs: our own wording, no emblem), one
# plate per sign, all in one object UV'd onto the atlas's 4 x 2 tiles: the compartment's
# kind on the wall above the windows a little into each bay from its doorway, the alarm's
# and the switches' labels, no smoking mid-bay, and "keep clear" on each partition facing
# its doorway (reference clips: small boards above the windows and on the partitions).
INSIDE_TILES = {'first': 0, 'second': 1, 'ladies': 2, 'ladies-first': 2, 'senior': 3, 'alarm': 4, 'switch': 5, 'smoking': 6, 'door': 7}
img = bpy.data.images.load(os.path.join(OUT, 'textures', 'inside.png'))
sm = bpy.data.materials.new('inside_signs'); sm.use_nodes = True
snt = sm.node_tree; sb = snt.nodes['Principled BSDF']; sb.inputs['Roughness'].default_value = 0.6
st = snt.nodes.new('ShaderNodeTexImage'); st.image = img
snt.links.new(st.outputs['Color'], sb.inputs['Base Color']); snt.links.new(st.outputs['Alpha'], sb.inputs['Alpha'])
M['inside_signs'] = sm
sbm = bmesh.new(); suv = sbm.loops.layers.uv.new('UVMap')
def plate(kind, c, right, w, h=None):
    """A sign facing the viewer whose right hand is `right` (a unit vector across the plate)."""
    h = h or w; t = INSIDE_TILES[kind]
    c, right, up = Vector(c), Vector(right), Vector((0, 0, 1))
    u0, u1 = (t % 4) / 4, (t % 4 + 1) / 4
    v1 = 1 - (t // 4) / 2; v0 = v1 - 0.5
    corners = [(-1, -1, u0, v0), (1, -1, u1, v0), (1, 1, u1, v1), (-1, 1, u0, v1)]
    vs = [sbm.verts.new(c + right * (a * w / 2) + up * (b * h / 2)) for a, b, _, _ in corners]
    f = sbm.faces.new(vs)
    for loop, (_, _, u, v) in zip(f.loops, corners): loop[suv].uv = (u, v)

def on_wall(kind, y, z, sx, w, inset=0.012):
    # Seen from the aisle looking at the wall on side sx, right is -sx * y.
    plate(kind, (sx * (IW - inset), y, z), (0, -sx, 0), w)

Y0, Y1 = SALOON0 + 0.2, L / 2 - END_WALL - 0.2
for i, d in enumerate(DOORS):
    k = DOOR_KIND[i]
    sx_alarm = 1 if i % 2 == 0 else -1
    on_wall('alarm', d - VEST - 0.42, SIDE_Z, sx_alarm, 0.2)
    # On the switch box's face, toward the aisle.
    on_wall('switch', d + VEST + 0.2, SIDE_Z, sx_alarm, 0.2, inset=0.035 + 0.027)
    if k in SHORT: continue
    if AC and not k.startswith('ladies'): continue   # the AC coach has no classes (#153)
    for sx in (1, -1):
        for dy in (1, -1):
            y = d + dy * (VEST + 0.85)
            if Y0 < y < Y1: on_wall(k, y, SIDE_Z, sx, 0.26)
for j, (y0, y1) in enumerate(BAYS):
    if y1 - y0 > 2.4: on_wall('smoking', (y0 + y1) / 2, SIDE_Z, 1 if j % 2 else -1, 0.24)
# "Keep clear" on each partition's panel, facing the doorway it stands beside.
for o in [o for o in scene.objects if o.name.startswith('panel')]:
    bb = [o.matrix_world @ Vector(v) for v in o.bound_box]
    yc = sum(v.y for v in bb) / 8; xc = sum(v.x for v in bb) / 8
    d = min(DOORS, key=lambda d: abs(d - yc))
    face = 1 if d > yc else -1
    # Seen from the doorway (looking along -face), right is -face * x.
    plate('door', (xc, yc + face * 0.017, FLOOR + 0.62), (-face, 0, 0), 0.26)
signs = obj_from_bm(sbm, 'inside_signs', ['inside_signs'])
