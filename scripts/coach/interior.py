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
    """Window mesh: a diamond grid of wire, the gaps see-through."""
    m, nt, N, Lk, b = pmat('window_mesh')
    b.inputs['Base Color'].default_value = (*srgb('6f706c'), 1)
    b.inputs['Metallic'].default_value = 0.7; b.inputs['Roughness'].default_value = 0.5
    _, y, z = position(N, Lk)
    p, w = 0.04, 0.14
    d1 = mnode(N, Lk, 'FRACT', mnode(N, Lk, 'DIVIDE', mnode(N, Lk, 'ADD', y, mnode(N, Lk, 'MULTIPLY', z, 1.5)), p))
    d2 = mnode(N, Lk, 'FRACT', mnode(N, Lk, 'DIVIDE', mnode(N, Lk, 'SUBTRACT', y, mnode(N, Lk, 'MULTIPLY', z, 1.5)), p))
    wire = mnode(N, Lk, 'MAXIMUM', mnode(N, Lk, 'LESS_THAN', d1, w), mnode(N, Lk, 'LESS_THAN', d2, w))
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
    col = mixc(rgb('b9b6aa'), rgb('e2ded2'), mnode(N, Lk, 'GREATER_THAN', z, WIN_LO - 0.05))
    col = mixc(col, rgb('efede6'), mnode(N, Lk, 'GREATER_THAN', z, CANT - 0.15))
    noise = N.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 6.0; noise.inputs['Detail'].default_value = 6.0
    grime = N.new('ShaderNodeMix'); grime.data_type = 'RGBA'; grime.blend_type = 'MULTIPLY'
    Lk(mnode(N, Lk, 'MULTIPLY', noise.outputs['Fac'], 0.35), grime.inputs['Factor'])
    Lk(col, grime.inputs[6]); grime.inputs[7].default_value = (*srgb('8a8476'), 1)
    Lk(grime.outputs[2], b.inputs['Base Color'])

lining_material()
M['tread'] = tread_material()
M['mesh'] = mesh_material()
M['stainless'] = mat('stainless', srgb('c3c5c4'), 0.3, 0.95)
M['bench'] = mat('bench_steel', srgb('a9abaa'), 0.35, 0.9)
M['cushion'] = mat('cushion', srgb('1f5a8c'), 0.55)
M['wood'] = mat('louvre', srgb('8a5a32'), 0.6)
M['fan'] = mat('fan', srgb('4a4b4d'), 0.5, 0.6)
M['tube'] = mat('tube', (1, 1, 1), 0.3)
tb = M['tube'].node_tree.nodes['Principled BSDF']
tb.inputs['Emission Color'].default_value = (1.0, 0.98, 0.92, 1); tb.inputs['Emission Strength'].default_value = 12.0

# --- Small parts, shared meshes ---------------------------------------------
def tube(name, a, b, r=0.016, material='stainless', verts=8):
    a, b = Vector(a), Vector(b); d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=d.length, location=(a + b) / 2)
    o = bpy.context.active_object; o.name = name
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    o.data.materials.append(M[material]); return o

def instance(src, loc, name=None):
    o = bpy.data.objects.new(name or src.name, src.data); o.location = loc
    o.rotation_euler = src.rotation_euler; scene.collection.objects.link(o); return o

# Floor plate over the whole saloon.
fl = box('floor', (0, 0, FLOOR + 0.004), (2 * IW, L - 2 * END_WALL, 0.008), 'tread')

# Windows from inside: diamond mesh at the outer face, louvres in the upper part.
for y in WINDOWS:
    for sx in (1, -1):
        bpy.ops.mesh.primitive_plane_add(size=1, location=(sx * (HW - 0.012), y, (WIN_LO + WIN_HI) / 2), rotation=(0, math.pi / 2, 0))
        g = bpy.context.active_object; g.name = 'winmesh'; g.scale = ((WIN_HI - WIN_LO), WIN_W, 1)
        g.data.materials.append(M['mesh'])
        top = WIN_HI - 0.02
        for k in range(7):
            z = top - 0.035 - k * 0.062
            s = box('louvre', (0, 0, 0), (0.012, WIN_W - 0.02, 0.07), 'wood')
            s.location = (sx * (IW + 0.02), y, z); s.rotation_euler = (0, sx * math.radians(-35), 0)

# Bays between the vestibules. Each vestibule spans its door and a little more.
VEST = DOOR_W / 2 + 0.05
edges = [-L / 2 + END_WALL] + [e for d in DOORS for e in (d - VEST, d + VEST)] + [L / 2 - END_WALL]
BAYS = [(edges[i], edges[i + 1]) for i in range(0, len(edges), 2)]
AISLE = 0.36                    # half-width of the aisle between benches
SEAT_H, SEAT_D, BACK_H = FLOOR + 0.45, 0.45, FLOOR + 0.98
X_IN, X_OUT = AISLE, IW - 0.03  # bench from the aisle to the wall
BX = (X_IN + X_OUT) / 2; BW = X_OUT - X_IN

def bench(y_back, facing, sx, kind):
    """One bench: seat and back, its back at y_back, the sitter facing +y or -y."""
    yc = y_back + facing * (0.04 + SEAT_D / 2)
    mat_ = 'cushion' if kind == 'first' else 'bench'
    th = 0.09 if kind == 'first' else 0.03
    s = box('seat', (sx * BX, yc, SEAT_H - th / 2), (BW, SEAT_D, th), mat_)
    bk = box('back', (sx * BX, y_back + facing * (0.03 + th / 2), (SEAT_H + BACK_H) / 2), (BW, th, BACK_H - SEAT_H), mat_)
    if kind == 'first':
        for o in (s, bk):
            bv = o.modifiers.new('bevel', 'BEVEL'); bv.width = 0.025; bv.segments = 3
        box('seatpan', (sx * BX, yc, SEAT_H - th - 0.015), (BW, SEAT_D, 0.03), 'bench')
    box('pedestal', (sx * BX, yc, (FLOOR + SEAT_H - th) / 2), (BW - 0.3, 0.05, SEAT_H - th - FLOOR), 'bench')
    # Steel frame: a rail along the top of the back.
    tube('backrail', (sx * X_IN, y_back, BACK_H + 0.04), (sx * X_OUT, y_back, BACK_H + 0.04), 0.017)

def partition(y, sx):
    """At a vestibule: a steel panel up to the bench back, bars above to rack height."""
    box('panel', (sx * BX, y, (FLOOR + BACK_H) / 2), (BW, 0.03, BACK_H - FLOOR), 'bench')
    tube('post', (sx * X_IN, y, FLOOR), (sx * X_IN, y, FLOOR + 1.95), 0.02)
    for k in range(7):
        z = BACK_H + 0.08 + k * 0.125
        tube('bar', (sx * X_IN, y, z), (sx * X_OUT, y, z), 0.012)

KINDS = BAY_KINDS if 'BAY_KINDS' in globals() else ['second'] * len(BAYS)
for (y0, y1), kind in zip(BAYS, KINDS):
    first_bay, last_bay = y0 <= -L / 2 + END_WALL + 1e-6, y1 >= L / 2 - END_WALL - 1e-6
    for sx in (1, -1):
        if first_bay:          # end bay: one bench against the end wall
            bench(y0, 1, sx, kind); partition(y1, sx); bench(y1, -1, sx, kind) if y1 - y0 > 2.2 else None
            continue
        if last_bay:
            bench(y1, -1, sx, kind); partition(y0, sx); bench(y0, 1, sx, kind) if y1 - y0 > 2.2 else None
            continue
        partition(y0, sx); partition(y1, sx)
        bench(y0, 1, sx, kind); bench(y1, -1, sx, kind)
        yc = (y0 + y1) / 2     # a back-to-back pair in the middle of the bay
        bench(yc, 1, sx, kind); bench(yc, -1, sx, kind)
        tube('pole', (sx * X_IN, yc, FLOOR), (sx * X_IN, yc, FLOOR + 1.95), 0.02)

# Overhead: grab rails over each edge of the aisle with ring handles, luggage racks.
RAIL_Z = FLOOR + 2.02
for sx in (1, -1):
    tube('grabrail', (sx * 0.42, -L / 2 + END_WALL + 0.1, RAIL_Z), (sx * 0.42, L / 2 - END_WALL - 0.1, RAIL_Z), 0.016)
    y = -L / 2 + END_WALL + 0.6
    while y < L / 2 - END_WALL - 0.5:
        tube('drop', (sx * 0.42, y, RAIL_Z), (sx * 0.42, y, ceiling_z(0.42)), 0.012)
        y += 1.6
    for y0, y1 in BAYS:
        for k in range(4):
            tube('rack', (sx * (1.28 + k * 0.13), y0 + 0.1, FLOOR + 1.98 - k * 0.04), (sx * (1.28 + k * 0.13), y1 - 0.1, FLOOR + 1.98 - k * 0.04), 0.011)
bpy.ops.mesh.primitive_torus_add(major_radius=0.06, minor_radius=0.009, major_segments=14, minor_segments=6, location=(0, 0, 0), rotation=(math.pi / 2, 0, 0))
ring_src = bpy.context.active_object; ring_src.name = 'handle'; ring_src.data.materials.append(M['stainless'])
strap_src = tube('handle_strap', (0, 0, 0), (0, 0, 0.12), 0.008)
for sx in (1, -1):
    y = -L / 2 + END_WALL + 0.35
    first = True
    while y < L / 2 - END_WALL - 0.3:
        if first: ring_src.location = (sx * 0.42, y, RAIL_Z - 0.19); strap_src.location = (sx * 0.42, y, RAIL_Z - 0.13); first = False
        else:
            instance(ring_src, (sx * 0.42, y, RAIL_Z - 0.19)); instance(strap_src, (sx * 0.42, y, RAIL_Z - 0.13))
        y += 0.24

# Caged fans along the ceiling's centre, tube lights along each side.
bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=6, radius=0.2, scale=(1, 1, 0.45))
cage_src = bpy.context.active_object; cage_src.name = 'fan_cage'
wf = cage_src.modifiers.new('wire', 'WIREFRAME'); wf.thickness = 0.006
cage_src.data.materials.append(M['fan'])
fan_y = [(y0 + y1) / 2 + o for y0, y1 in BAYS for o in ((-0.95, 0.95) if y1 - y0 > 3 else (0,))]
for i, y in enumerate(fan_y):
    zc = ceiling_z(0) - 0.24
    if i == 0: cage_src.location = (0, y, zc)
    else: instance(cage_src, (0, y, zc), 'fan_cage')
    box('fan_hub', (0, y, zc), (0.1, 0.1, 0.08), 'fan')
    box('fan_mount', (0, y, (zc + ceiling_z(0)) / 2 + 0.03), (0.05, 0.05, 0.2), 'fan')
for sx in (1, -1):
    xl = 0.92
    for y0, y1 in BAYS:
        box('tubelight', (sx * xl, (y0 + y1) / 2, ceiling_z(xl) - 0.04), (0.06, min(1.2, y1 - y0 - 0.4), 0.05), 'tube')

# Light the saloon for renders (not part of the model).
for y in range(-8, 9, 4):
    lt = bpy.data.lights.new('saloon', 'AREA'); lt.energy = 45; lt.size = 1.2; lt.color = (1, 0.97, 0.9)
    lo = bpy.data.objects.new('saloon_light', lt); lo.location = (0, y, ceiling_z(0) - 0.05); scene.collection.objects.link(lo)
