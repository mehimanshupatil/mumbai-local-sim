# The cab coach's driving end, after the photos of 5173C, 5117C, 6034C and 5528C:
# the body section carried on NOSE metres past the body's end and rounded off at
# the corners and roof edge; the front painted yellow (wrapping round the
# corners and over the roof edge), a black band carrying the lower headlights,
# cream below with a thin violet line running round the nose; two windscreens
# and two destination displays in grey surrounds, a twin headlight at the top,
# the unit number, tail boards, wipers, horns on the roof corners; and below,
# buffers, coupler and the silver cowcatcher grille. Run by coach.py (exec).

M['cab_yellow'] = mat('cab_yellow', srgb('eaa21c'), 0.45)
M['cab_cream'] = mat('cab_cream', srgb('e9e3cf'), 0.45)
M['cab_black'] = mat('cab_black', srgb('1b1b1c'), 0.6)
M['cab_line'] = mat('cab_line', srgb('5d3b7a'), 0.45)
M['surround'] = mat('surround', srgb('c9c9c2'), 0.5)
M['lamp'] = mat('lamp', srgb('eeeeea'), 0.15, 0.3)
M['lamp_ring'] = mat('lamp_ring', srgb('7a2c78'), 0.5)
M['red'] = mat('red', srgb('d0202a'), 0.5)
M['white'] = mat('white', srgb('f2f0ea'), 0.6)
led = mat('led', srgb('ff9a2a'), 0.5)
led.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = (1.0, 0.35, 0.05, 1)
led.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 3.0
M['led'] = led

Y0 = -L / 2                  # where the body ends and the nose begins
R = 0.28                     # corner radius of the nose, in plan and at the roof edge
YF = Y0 - NOSE               # the front face
STRAIGHT = Y0 - (NOSE - R)   # where the rounding starts: the yellow starts here too

# --- The nose: the body's own section, inset step by step round a quarter circle.
def inset_ring(d):
    out = []
    for x, z in SECTION:
        nx = math.copysign(max(abs(x) - d, 0.0), x) if abs(x) > 1e-6 else 0.0
        nz = z - d * min(1.0, max(0.0, (z - CANT + 0.3) / 0.3)) if z > CANT - 0.3 else z
        out.append((nx, nz))
    return out
rings = [(Y0, 0.0), (STRAIGHT, 0.0)]
for k in range(1, 7):
    a = k / 6 * math.pi / 2
    rings.append((STRAIGHT - R * math.sin(a), R * (1 - math.cos(a))))
bm = bmesh.new()
loops = [[bm.verts.new((x, y, z)) for x, z in inset_ring(d)] for y, d in rings]
n = len(SECTION)
for a, b in zip(loops, loops[1:]):
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
bm.faces.new(loops[-1])
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
# Cut the faces at the colour boundaries so each band is its own faces.
for zc in (1.13, 1.19, 1.31, 1.40, 1.80):
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, zc), plane_no=(0, 0, 1))
nose = obj_from_bm(bm, 'cab_nose', ['cab_cream', 'cab_yellow', 'cab_black', 'cab_line', 'roof'])
for p in nose.data.polygons:
    c = p.center
    front = c.y < STRAIGHT - 0.005
    if 1.13 < c.z < 1.19: p.material_index = 3                       # violet line all round
    elif front and 1.40 < c.z < 1.80 and abs(c.x) < HW - 0.2: p.material_index = 2   # black band
    elif front and c.z > 1.31: p.material_index = 1                   # yellow front
    elif not front and c.z > CANT + 0.01: p.material_index = 4        # roof
    else: p.material_index = 0
bpy.context.view_layer.objects.active = nose
bpy.ops.object.select_all(action='DESELECT'); nose.select_set(True)
bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))

# --- Front fittings: flat rounded plates on the front face, facing -y.
def plate(name, x, z, w, h, r, depth, material, proud=0.0):
    """A rounded rectangle in the front plane, depth along y, standing proud of the face."""
    pts = []
    for cx, cz, a0 in [(w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)]:
        for k in range(5):
            a = math.radians(a0 + 90 * k / 4)
            pts.append((x + cx + r * math.cos(a), z + cz + r * math.sin(a)))
    b = bmesh.new()
    f = [b.verts.new((px, YF + 0.01, pz)) for px, pz in pts]
    k = [b.verts.new((px, YF - proud - depth + 0.01, pz)) for px, pz in pts]
    for i in range(len(pts)):
        j = (i + 1) % len(pts)
        b.faces.new((f[i], f[j], k[j], k[i]))
    b.faces.new(list(reversed(f))); b.faces.new(k)
    bmesh.ops.recalc_face_normals(b, faces=b.faces)
    return obj_from_bm(b, name, [material])

for sx in (1, -1):
    # Windscreens, with a wiper each.
    plate('windscreen_surround', sx * 0.74, 2.38, 0.98, 0.82, 0.16, 0.02, 'surround')
    plate('windscreen', sx * 0.74, 2.38, 0.84, 0.68, 0.11, 0.02, 'glass', 0.015)
    tube('wiper', (sx * 0.62, YF - 0.05, 2.1), (sx * 0.86, YF - 0.05, 2.62), 0.008, 'dark')
    # Destination displays, amber LEDs on black.
    plate('display_surround', sx * 0.74, 3.07, 0.9, 0.26, 0.1, 0.02, 'surround')
    plate('display', sx * 0.74, 3.07, 0.8, 0.17, 0.07, 0.02, 'cab_black', 0.012)
    plate('display_led', sx * 0.74, 3.07, 0.56, 0.05, 0.02, 0.005, 'led', 0.03)
    # Lower headlights in the black band.
    plate('headlight_ring', sx * 1.0, 1.6, 0.42, 0.26, 0.12, 0.03, 'lamp_ring')
    for dx in (-0.09, 0.09):
        disc(0.07, 0.03, (sx * 1.0 + dx, YF - 0.04, 1.6), 'lamp', (math.pi / 2, 0, 0))
# The twin headlight at the top, centred.
plate('headlight_ring', 0, 3.34, 0.42, 0.22, 0.1, 0.03, 'lamp_ring')
for dx in (-0.09, 0.09):
    disc(0.07, 0.03, (dx, YF - 0.04, 3.34), 'lamp', (math.pi / 2, 0, 0))
# Red marker dots on the black band, the two tail boards below it.
for x in (-0.32, 0.02):
    for z in (1.5, 1.7):
        disc(0.03, 0.01, (x, YF - 0.005, z), 'red', (math.pi / 2, 0, 0), 12)
plate('tailboard', -0.62, 1.42, 0.24, 0.22, 0.01, 0.01, 'white', 0.01)
for dx in (-0.05, 0.05):
    for dz in (-0.05, 0.05):
        disc(0.025, 0.01, (-0.62 + dx, YF - 0.025, 1.42 + dz), 'red', (math.pi / 2, 0, 0), 12)
plate('tailboard', 0.42, 1.42, 0.24, 0.22, 0.01, 0.01, 'white', 0.01)
for a in (45, -45):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.42, YF - 0.027, 1.42), rotation=(0, math.radians(a), 0), scale=(0.26, 0.006, 0.03))
    bpy.context.active_object.data.materials.append(M['red'])
# The unit number under the railway's mark, between the windscreens.
for dz, w in ((2.66, 0.3), (2.52, 0.3)):
    plate('mark', 0, dz, w, 0.025, 0.005, 0.004, 'red', 0.002)
bpy.ops.object.text_add(location=(0, YF - 0.008, 2.3), rotation=(math.pi / 2, 0, 0))
num = bpy.context.active_object; num.name = 'cab_number'
num.data.body = NUMBER[:-1]; num.data.size = 0.17; num.data.align_x = 'CENTER'; num.data.align_y = 'CENTER'
num.data.extrude = 0.003; num.data.materials.append(M['cab_black'])
num.rotation_euler = (math.pi / 2, 0, 0)   # stands in the front plane, read from in front (-y)

# Horns on the roof corners, pointing ahead.
for sx in (1, -1):
    x = sx * 1.15; z = roof_z(1.15)
    tube('horn_mount', (x, STRAIGHT + 0.1, z), (x, STRAIGHT - 0.1, z + 0.06), 0.03, 'dark')
    bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.07, radius2=0.025, depth=0.2,
                                    location=(x, STRAIGHT - 0.2, z + 0.07), rotation=(math.pi / 2, 0, 0))
    bpy.context.active_object.data.materials.append(M['lamp_ring'])
# A grab handle by the cab door, outside the nose.
for sx in (1, -1):
    tube('cab_handle', (sx * (HW + 0.05), Y0 - 0.1, FLOOR + 0.3), (sx * (HW + 0.05), Y0 - 0.1, FLOOR + 1.5), 0.015, 'steel')

# --- Below the front: buffer beam, buffers, coupler, cowcatcher.
box('buffer_beam', (0, YF + 0.15, 0.86), (2.7, 0.3, 0.28), 'cab_cream')
for sx in (1, -1):
    tube('buffer_stem', (sx * 0.95, YF + 0.05, 0.86), (sx * 0.95, YF - 0.32, 0.86), 0.06, 'steel', 12)
    disc(0.21, 0.04, (sx * 0.95, YF - 0.34, 0.86), 'steel', (math.pi / 2, 0, 0), 24)
box('coupler', (0, YF - 0.25, 0.84), (0.25, 0.55, 0.2), 'dark')
box('cowcatcher_frame', (0, YF - 0.12, 0.7), (2.6, 0.08, 0.05), 'steel')
box('cowcatcher_frame', (0, YF - 0.2, 0.22), (2.4, 0.08, 0.05), 'steel')
for k in range(15):
    x = -1.2 + k * 2.4 / 14
    tube('cowcatcher_bar', (x, YF - 0.12, 0.7), (x, YF - 0.2, 0.22), 0.02, 'steel')
