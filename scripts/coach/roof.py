# Every coach's roof fittings, after the photos of 5527A, 5528C and 5173: the
# roof exhaust box near one end (a long, low box on a steel frame, with sloped
# ends and a hipped, riveted lid; a small hatch with a pipe and stickers on the
# end its EXHAUST entry faces) and grab handles beside it. The fine ribs of the
# corrugated roof are in the roof texture. Run by coach.py (exec), so it shares
# its names; also defines roof_z() and disc() for pantograph.py.

M['exhaust'] = mat('exhaust', srgb('c8b89d'), 0.55)   # beige, as on 5173C
M['sticker'] = mat('sticker', srgb('e8b31c'), 0.5)

def roof_z(x):
    """Outer roof height at a distance x from the centreline."""
    pts = [p for p in prof if p[1] > CANT - 0.01]
    for (x1, z1), (x2, z2) in zip(pts, pts[1:]):
        if min(x1, x2) <= abs(x) <= max(x1, x2) and x1 != x2:
            return z1 + (z2 - z1) * (abs(x) - x1) / (x2 - x1)
    return ROOF

def disc(r, depth, loc, material, rot=(0, 0, 0), verts=16):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object; o.data.materials.append(M[material]); return o

def hull(name, rings, material):
    """A solid from horizontal rectangles (half width, half length, z), centred on (0, yc)."""
    bm = bmesh.new()
    for hw, hl, z, yc in rings:
        for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
            bm.verts.new((sx * hw, yc + sy * hl, z))
    bmesh.ops.convex_hull(bm, input=bm.verts)
    return obj_from_bm(bm, name, [material])

def exhaust_box(yc, face):
    z0, z1 = ROOF + 0.07, ROOF + 0.29          # body foot and top
    # Steel frame: two rails along the coach, reaching down to the curved roof, and cross bars.
    for sx in (1, -1):
        zr = roof_z(0.78)
        box('exhaust_frame', (sx * 0.78, yc, (zr + z0) / 2), (0.06, 2.2, z0 - zr), 'dark')
    for dy in (-1.0, 0, 1.0):
        box('exhaust_frame', (0, yc + dy, z0 - 0.025), (1.62, 0.06, 0.05), 'dark')
    # Body: long and low, its ends sloping in; then the hipped lid with a lip and seams.
    hull('exhaust_box', [(0.9, 1.0, z0, yc), (0.85, 0.68, z1, yc)], 'exhaust')
    hull('exhaust_lid', [(0.87, 0.72, z1, yc), (0.87, 0.72, z1 + 0.015, yc), (0.55, 0.42, z1 + 0.07, yc)], 'exhaust')
    # The lid steps up: a raised centre panel on the hipped lid, edged with rivets.
    hull('exhaust_lid_top', [(0.56, 0.43, z1 + 0.068, yc), (0.5, 0.37, z1 + 0.1, yc)], 'exhaust')
    for sx in (1, -1):
        for k in range(9):
            disc(0.008, 0.008, (sx * 0.82, yc - 0.64 + k * 0.16, z1 + 0.018), 'dark', verts=8)
    for dy in (-0.25, 0.25):
        box('exhaust_seam', (0, yc + dy, z1 + 0.045), (1.0, 0.025, 0.05), 'exhaust')
    # On the end it faces: a hatch with a pipe running down to the roof, and stickers.
    ye = yc + face * 0.86                          # partway down the sloped end
    zm = (z0 + z1) / 2
    box('exhaust_hatch', (0, ye, zm), (0.32, 0.05, 0.14), 'exhaust')
    tube('exhaust_pipe', (0, ye + face * 0.04, zm), (0, ye + face * 0.2, roof_z(0) + 0.02), 0.03, 'dark', 10)
    for sx in (1, -1):
        box('exhaust_sticker', (sx * 0.5, ye - face * 0.02, zm + 0.02), (0.12, 0.05, 0.09), 'sticker')

RMPU_MATS = {'MAT_Metal_Galvanised': 'rmpu', 'MAT_Metal_Grille': 'dark', 'MAT_Paint_FrameDark': 'dark'}
def rmpu_part():
    """The AC coach's roof-mounted air-conditioning unit, modelled in Blender as a part of its own
    after the AC rake photos (layout.json AC.RMPU.PART): a tall block at one end with chamfered top
    edges, a middle with condenser grilles on its sloped sides, a low hipped hood at the other end,
    all on a dark frame with brackets that stands it clear of the roof. Its origin is the frame's
    foot at the middle, its tall block towards +y. Checked against RMPU's L, W and H."""
    path = os.path.join(os.path.dirname(__file__), '..', '..', RMPU['PART'])
    with bpy.data.libraries.load(path) as (src, dst): dst.objects = list(src.objects)
    objs = [o for o in dst.objects if o]
    pts = [o.matrix_basis @ Vector(c) for o in objs for c in o.bound_box]
    size = [max(p[i] for p in pts) - min(p[i] for p in pts) for i in range(3)]
    size[2] = max(p.z for p in pts)
    for got, want in zip(size, (RMPU['W'], RMPU['L'], RMPU['H'])):
        assert abs(got - want) < 0.03, f'{RMPU["PART"]} is {size}, layout.json AC.RMPU says W, L, H {RMPU["W"]}, {RMPU["L"]}, {RMPU["H"]}'
    for o in objs:
        for i, m in enumerate(o.data.materials):   # the lifting eyes share one mesh: swap once
            if m.name in RMPU_MATS: o.data.materials[i] = M[RMPU_MATS[m.name]]
    return objs

def rmpu(yc, objs):
    """Place a copy of the part with its tall block towards the coach's nearer end."""
    z0 = roof_z(RMPU['W'] / 2 - 0.05)
    place = Matrix.Translation((0, yc, z0)) @ Matrix.Rotation(0 if yc > 0 else math.pi, 4, 'Z')
    for o in objs:
        c = o.copy(); c.data = o.data.copy()
        c.matrix_world = place @ o.matrix_basis
        scene.collection.objects.link(c)

if AC:
    # Galvanised sheet, mottled with grime: noise over the coach's own coordinates, blending
    # clean into dirty. A GLB cannot carry it, so the sim draws its twin (coach-livery.ts, rmpu).
    M['rmpu'] = mat('rmpu', srgb('c3c7c9'), 0.45, 0.6)
    nt = M['rmpu'].node_tree
    pos = nt.nodes.new('ShaderNodeNewGeometry')
    noise = nt.nodes.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 9; noise.inputs['Detail'].default_value = 4
    ramp = nt.nodes.new('ShaderNodeValToRGB'); ramp.color_ramp.elements[0].position = 0.3; ramp.color_ramp.elements[1].position = 0.7
    ramp.color_ramp.elements[0].color = (*srgb('aeb2b4'), 1); ramp.color_ramp.elements[1].color = (*srgb('c3c7c9'), 1)
    nt.links.new(pos.outputs['Position'], noise.inputs['Vector'])
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
    rmpu_objs = rmpu_part()
    for sy in (1, -1):
        yc = sy * (L / 2 - RMPU['AT'])
        # Clear of a motor coach's pantograph.
        if PANTOGRAPH is not None and abs(yc - PANTOGRAPH) < RMPU['L'] / 2 + 1.5: continue
        rmpu(yc, rmpu_objs)
elif 'EXHAUST' in globals():
    yc, face = EXHAUST
    exhaust_box(yc, face)
    # Grab handles on the roof beside the box: small steel hoops along the coach.
    for sx in (1, -1):
        for dy in (-1.4, 1.4):
            x, y = sx * 1.05, yc + dy
            z = roof_z(1.05)
            tube('roof_handle', (x, y - 0.15, z), (x, y - 0.15, z + 0.1), 0.012, 'steel')
            tube('roof_handle', (x, y + 0.15, z), (x, y + 0.15, z + 0.1), 0.012, 'steel')
            tube('roof_handle', (x, y - 0.15, z + 0.1), (x, y + 0.15, z + 0.1), 0.012, 'steel')
