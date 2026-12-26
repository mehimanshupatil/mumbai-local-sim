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

def rmpu(yc):
    """The AC coach's roof-mounted air-conditioning unit (layout.json AC.RMPU): a long low
    casing with sloped ends on a frame, louvred grilles along its sides, two fan rings on top."""
    l, w, h = RMPU['L'], RMPU['W'], RMPU['H']
    z0 = roof_z(w / 2) + 0.03
    for sx in (1, -1):
        zr = roof_z(w / 2 - 0.1)
        box('rmpu_frame', (sx * (w / 2 - 0.1), yc, (zr + z0) / 2), (0.08, l - 0.2, z0 - zr + 0.02), 'dark')
    hull('rmpu', [(w / 2, l / 2, z0, yc), (w / 2, l / 2 - 0.12, z0 + h * 0.75, yc), (w / 2 - 0.12, l / 2 - 0.3, z0 + h, yc)], 'rmpu')
    for sx in (1, -1):
        for k in range(3):
            box('rmpu_grille', (sx * (w / 2 + 0.002), yc + (k - 1) * l * 0.28, z0 + h * 0.38), (0.006, l * 0.22, h * 0.45), 'dark')
    for dy in (-l * 0.22, l * 0.22):
        disc(0.32, 0.03, (0, yc + dy, z0 + h + 0.005), 'dark', verts=20)
        disc(0.26, 0.04, (0, yc + dy, z0 + h + 0.01), 'rmpu', verts=20)

if AC:
    M['rmpu'] = mat('rmpu', srgb('c9cccf'), 0.5, 0.2)
    for sy in (1, -1):
        yc = sy * (L / 2 - RMPU['AT'])
        # Clear of a motor coach's pantograph.
        if PANTOGRAPH is not None and abs(yc - PANTOGRAPH) < RMPU['L'] / 2 + 1.5: continue
        rmpu(yc)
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
