# The cab coach's driving end, after the photos of 5173C, 5117C, 6034C and 5528C:
# the body section carried on NOSE metres past the body's end and rounded off at
# the corners and roof edge, as a 4 cm shell around the cab, leaning back above the
# black band; the front painted
# yellow (wrapping round the corners and over the roof edge), a black band
# panel carrying the lower headlights, cream below with a thin violet line
# running round the nose; two see-through windscreens in grey gaskets, two
# destination displays, a twin headlight at the top, the unit number, tail
# boards, wipers, horns on the roof corners; buffers, coupler and the silver
# cowcatcher below. Inside, the driver's desk and seat; the cab door's leaf
# hangs open. Paint is weathered: streaks, dust low down, uneven finish.
# The driver's eye is the camera `cab_camera`, for the sim's cab view.
# Run by coach.py (exec). The weathering is procedural, so it shows in Blender
# renders but not in the sim's copy.

CAB_START = set(bpy.data.objects)     # everything made below belongs to the cab

def weather(m, amount, scale=6.0):
    """Multiply a material's colour by fine grime streaks (noise stretched downward), broad
    uneven patches, and dust thickening toward the bottom; vary the roughness with them."""
    nt = m.node_tree; N = nt.nodes; Lk = nt.links.new; b = N['Principled BSDF']
    base = tuple(b.inputs['Base Color'].default_value)
    tc = N.new('ShaderNodeTexCoord')
    def noise(sxy, sz, detail, lo, hi, dark):
        mp = N.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (sxy, sxy, sz)
        Lk(tc.outputs['Object'], mp.inputs['Vector'])
        nz = N.new('ShaderNodeTexNoise'); nz.inputs['Detail'].default_value = detail
        nz.inputs['Roughness'].default_value = 0.55
        Lk(mp.outputs['Vector'], nz.inputs['Vector'])
        r = N.new('ShaderNodeMapRange'); Lk(nz.outputs['Fac'], r.inputs['Value'])
        r.inputs['From Min'].default_value = lo; r.inputs['From Max'].default_value = hi
        r.inputs['To Min'].default_value = 1 - dark; r.inputs['To Max'].default_value = 1.0
        return nz, r.outputs['Result']
    nz, streaks = noise(scale * 7, scale * 0.6, 6.0, 0.42, 0.62, 0.16 * amount)
    _, patches = noise(1.6, 1.6, 3.0, 0.35, 0.65, 0.2 * amount)
    sep = N.new('ShaderNodeSeparateXYZ'); Lk(tc.outputs['Object'], sep.inputs['Vector'])
    low = N.new('ShaderNodeMapRange'); Lk(sep.outputs['Z'], low.inputs['Value'])
    low.inputs['From Min'].default_value = 0.6; low.inputs['From Max'].default_value = 2.0
    low.inputs['To Min'].default_value = 1 - 0.3 * amount; low.inputs['To Max'].default_value = 1.0
    k = streaks
    for f in (patches, low.outputs['Result']):
        mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'
        Lk(k, mul.inputs[0]); Lk(f, mul.inputs[1]); k = mul.outputs[0]
    tint = N.new('ShaderNodeMix'); tint.data_type = 'RGBA'; tint.blend_type = 'MULTIPLY'
    tint.inputs[0].default_value = 1.0; tint.inputs[6].default_value = base
    cmb = N.new('ShaderNodeCombineColor'); Lk(k, cmb.inputs[0]); Lk(k, cmb.inputs[1])
    warm = N.new('ShaderNodeMath'); warm.operation = 'POWER'; warm.inputs[1].default_value = 1.3
    Lk(k, warm.inputs[0]); Lk(warm.outputs[0], cmb.inputs[2])        # grime is brownish
    Lk(cmb.outputs[0], tint.inputs[7]); Lk(tint.outputs[2], b.inputs['Base Color'])
    rough = N.new('ShaderNodeMapRange'); Lk(nz.outputs['Fac'], rough.inputs['Value'])
    r0 = b.inputs['Roughness'].default_value
    rough.inputs['To Min'].default_value = r0 - 0.08; rough.inputs['To Max'].default_value = r0 + 0.18
    Lk(rough.outputs['Result'], b.inputs['Roughness'])
    return m

# The AC cab (#153, after the AC rake photos): a brighter yellow face in a deep blue surround
# that wraps round its sides and under it, the front below grey like the body, grey lamp rings.
CAB_HEX = {'cab_yellow': 'f2c21b', 'cab_cream': 'b9bdc3', 'cab_line': '2b3d99', 'lamp_ring': 'a9adb1'} if AC else \
          {'cab_yellow': 'dea224', 'cab_cream': 'e6e0cc', 'cab_line': '5d3b7a', 'lamp_ring': '74306f'}
M['cab_yellow'] = weather(mat('cab_yellow', srgb(CAB_HEX['cab_yellow']), 0.3), 0.55)   # a slight gloss
M['cab_cream'] = weather(mat('cab_cream', srgb(CAB_HEX['cab_cream']), 0.45), 0.6)
M['cab_black'] = weather(mat('cab_black', srgb('1d1d1e'), 0.55), 0.3)
M['cab_line'] = mat('cab_line', srgb(CAB_HEX['cab_line']), 0.45)
M['surround'] = weather(mat('surround', srgb('bdbdb5'), 0.6), 0.45, 10.0)
M['lamp'] = mat('lamp', srgb('d8d8d4'), 0.08, 0.9)
M['lens'] = mat('lens', srgb('f4f2ea'), 0.05)
M['lamp_ring'] = weather(mat('lamp_ring', srgb(CAB_HEX['lamp_ring']), 0.45), 0.35, 10.0)
M['red'] = mat('red', srgb('c8202a'), 0.5)
M['tail_lamp'] = mat('tail_lamp', srgb('c8202a'), 0.3)
   # the red lamps, lit by the sim at the Rake's rear
M['white'] = weather(mat('white', srgb('eeece4'), 0.6), 0.4, 12.0)
glass = mat('cab_glass', srgb('1c2326'), 0.03)
glass.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = 0.22
M['cab_glass'] = glass
# Destination displays: amber LEDs showing the train's length (12/15), slow or fast (S/F)
# and its end station. Each screen is its own material with its own image (textures/
# display-left.png, display-right.png, drawn by textures.mjs with a default service), so
# the sim can swap the image per service by material name.
for side in ('left', 'right'):
    dm = mat(f'display_{side}', srgb('050505'), 0.3)
    nt = dm.node_tree; b = nt.nodes['Principled BSDF']
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(OUT, 'textures', f'display-{side}.png'))
    nt.links.new(tex.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 4.0
    M[f'display_{side}'] = dm

Y0 = -L / 2                  # where the body ends and the nose begins
R = 0.28                     # corner radius of the nose, in plan and at the roof edge
YF = Y0 - NOSE               # the front face
STRAIGHT = Y0 - (NOSE - R)   # where the rounding starts: the yellow starts here too
SHELL = 0.04                 # the nose's skin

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
for zc in (1.13, 1.19, 1.31, RAKE[0]):   # the last is where the front starts leaning back
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, zc), plane_no=(0, 0, 1))
NOSE_MATS = ['cab_cream', 'cab_yellow', 'cab_black', 'cab_line', 'roof']
nose = obj_from_bm(bm, 'cab_nose', NOSE_MATS + ['interior'] * len(NOSE_MATS))
for p in nose.data.polygons:
    c = p.center
    front = c.y < STRAIGHT - 0.005
    # The yellow face: the flat front and its rounded top edge; the side corners stay cream (5173C).
    face = (c.y < YF + 0.02 or (front and c.z > CANT - 0.3)) and abs(c.x) < HW - R + 0.02
    if 1.13 < c.z < 1.19: p.material_index = 3                       # violet line all round
    elif face and c.z > 1.31: p.material_index = 1                    # yellow face
    elif AC and c.z > 1.13 and not (not front and c.z > CANT + 0.01): p.material_index = 3   # the AC cab's blue surround
    elif not front and c.z > CANT + 0.01: p.material_index = 4        # roof
    else: p.material_index = 0
# Give it a skin: thickened inward, the inner faces in the cab's lining colour.
bpy.context.view_layer.objects.active = nose
bpy.ops.object.select_all(action='DESELECT'); nose.select_set(True)
sol = nose.modifiers.new('skin', 'SOLIDIFY'); sol.thickness = SHELL; sol.offset = -1
sol.material_offset = len(NOSE_MATS); sol.use_rim = True
bpy.ops.object.modifier_apply(modifier=sol.name)

# --- Front fittings: rounded plates in the front plane, depth along y.
def prism_y(name, x, z, w, h, r, y0, y1, material, seg=5):
    pts = []
    for cx, cz, a0 in [(w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)]:
        for k in range(seg):
            a = math.radians(a0 + 90 * k / (seg - 1))
            pts.append((x + cx + r * math.cos(a), z + cz + r * math.sin(a)))
    b = bmesh.new()
    f = [b.verts.new((px, y0, pz)) for px, pz in pts]
    k = [b.verts.new((px, y1, pz)) for px, pz in pts]
    for i in range(len(pts)):
        j = (i + 1) % len(pts)
        b.faces.new((f[i], f[j], k[j], k[i]))
    b.faces.new(list(reversed(f))); b.faces.new(k)
    bmesh.ops.remove_doubles(b, verts=b.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(b, faces=b.faces)
    return obj_from_bm(b, name, [material])

def bevel(o, width=0.006):
    m = o.modifiers.new('bevel', 'BEVEL'); m.width = width; m.segments = 2; m.limit_method = 'ANGLE'
    return o

def plate(name, x, z, w, h, r, depth, material, proud=0.0):
    """A rounded plate standing proud of the front face, edges softened."""
    return bevel(prism_y(name, x, z, w, h, r, YF + 0.01, YF - proud - depth + 0.01, material),
                 min(0.006, depth / 3))

def cut_y(target, x, z, w, h, r, y0, y1, material):
    cutter = prism_y('cutter', x, z, w, h, r, y0, y1, material)
    m = target.modifiers.new('cut', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.solver = 'EXACT'
    m.material_mode = 'TRANSFER'; m.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.data.objects.remove(cutter)

for sx in (1, -1):
    # Windscreens: an opening through the nose, a grey rubber gasket round it, clear glass in it.
    cut_y(nose, sx * 0.74, 2.37, 0.94, 0.78, 0.07, YF - 0.1, YF + SHELL + 0.1, 'surround')
    gasket = prism_y('windscreen_gasket', sx * 0.74, 2.37, 1.12, 0.96, 0.13, YF + 0.01, YF - 0.03, 'surround')
    cut_y(gasket, sx * 0.74, 2.37, 0.94, 0.78, 0.07, YF - 0.1, YF + 0.1, 'surround')
    bevel(gasket, 0.01)
    prism_y('windscreen', sx * 0.74, 2.37, 0.96, 0.8, 0.08, YF + 0.012, YF + 0.02, 'cab_glass')
    # A wiper, parked: hanging from its pivot at the top of the glass, angled outward.
    piv = Vector((sx * 0.7, YF - 0.035, 2.73)); tip = Vector((sx * 0.93, YF - 0.035, 2.2))
    tube('wiper_arm', piv, tip, 0.009, 'dark')
    box_ = box('wiper_blade', (0, 0, 0), (0.012, 0.014, 0.52), 'dark')
    box_.location = piv.lerp(tip, 0.62) + Vector((0, -0.012, 0))
    box_.rotation_euler = (0, math.atan2(tip.x - piv.x, tip.z - piv.z), 0)
    disc(0.025, 0.03, (piv.x, YF - 0.02, piv.z), 'dark', (math.pi / 2, 0, 0), 12)
    # Destination displays, amber LEDs on black, in gaskets.
    plate('display_surround', sx * 0.74, 3.07, 0.9, 0.26, 0.1, 0.02, 'surround')
    plate('display', sx * 0.74, 3.07, 0.8, 0.17, 0.07, 0.02, 'cab_black', 0.008)
    # The LED screen: one quad mapped 0..1, showing its own image (see DISPLAYS below).
    side = 'left' if sx < 0 else 'right'     # as seen from in front: -x is on the viewer's left
    q = bmesh.new(); uvl = q.loops.layers.uv.new('UVMap')
    vs = [q.verts.new((sx * 0.74 + dx * 0.36, YF - 0.02, 3.07 + dz * 0.065)) for dx, dz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    f = q.faces.new(vs)
    for l, uv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): l[uvl].uv = uv   # from in front, -x is the viewer's left
    obj_from_bm(q, f'display_{side}', [f'display_{side}'])
# The black band: a panel of its own, rounded at the ends, wrapping toward the corners.
plate('black_band', 0, 1.6, 3.0, 0.42, 0.19, 0.012, 'cab_black')
for sx in (1, -1):
    # Lower headlights: reflector, lens, ring.
    plate('headlight_ring', sx * 1.0, 1.6, 0.42, 0.26, 0.12, 0.035, 'lamp_ring', 0.01)
    for dx in (-0.09, 0.09):
        disc(0.072, 0.02, (sx * 1.0 + dx, YF - 0.045, 1.6), 'lamp', (math.pi / 2, 0, 0), 20)
        disc(0.06, 0.01, (sx * 1.0 + dx, YF - 0.058, 1.6), 'lens', (math.pi / 2, 0, 0), 20)
# The twin headlight at the top, centred.
plate('headlight_ring', 0, 3.34, 0.42, 0.22, 0.1, 0.035, 'lamp_ring')
for dx in (-0.09, 0.09):
    disc(0.072, 0.02, (dx, YF - 0.035, 3.34), 'lamp', (math.pi / 2, 0, 0), 20)
    disc(0.06, 0.01, (dx, YF - 0.048, 3.34), 'lens', (math.pi / 2, 0, 0), 20)
# Red marker dots on the black band, the two tail boards below it.
for x in (-0.32, 0.02):
    for z in (1.5, 1.7):
        disc(0.03, 0.012, (x, YF - 0.02, z), 'tail_lamp', (math.pi / 2, 0, 0), 12)
plate('tailboard', -0.62, 1.42, 0.24, 0.22, 0.015, 0.01, 'white', 0.012)
for dx in (-0.05, 0.05):
    for dz in (-0.05, 0.05):
        disc(0.025, 0.01, (-0.62 + dx, YF - 0.03, 1.42 + dz), 'tail_lamp', (math.pi / 2, 0, 0), 12)
plate('tailboard', 0.42, 1.42, 0.24, 0.22, 0.015, 0.01, 'white', 0.012)
for a in (45, -45):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.42, YF - 0.032, 1.42), rotation=(0, math.radians(a), 0), scale=(0.26, 0.006, 0.03))
    bpy.context.active_object.data.materials.append(M['red'])
# Panel seams: where the nose meets the body, and the joint between yellow and cream.
for sx in (1, -1):
    box('seam', (sx * (HW + 0.001), Y0 - 0.004, (FLOOR + CANT) / 2), (0.004, 0.008, CANT - FLOOR), 'dark')
plate('seam', 0, 1.312, 3.12, 0.01, 0.004, 0.002, 'dark', 0.0)
# The unit number between the windscreens, under red bars.
for dz in (2.66, 2.56):
    plate('mark', 0, dz, 0.34, 0.035, 0.008, 0.004, 'red', 0.002)
bpy.ops.object.text_add(location=(0, YF - 0.008, 2.3), rotation=(math.pi / 2, 0, 0))
num = bpy.context.active_object; num.name = 'cab_number'
num.data.body = NUMBER[:-1]; num.data.size = 0.17; num.data.align_x = 'CENTER'; num.data.align_y = 'CENTER'
num.data.extrude = 0.003; num.data.materials.append(M['cab_black'])
if AC:
    # Under the left windscreen, as on the AC cab.
    bpy.ops.object.text_add(location=(-0.74, YF - 0.008, 1.84), rotation=(math.pi / 2, 0, 0))
    acl = bpy.context.active_object; acl.name = 'cab_ac_lettering'
    acl.data.body = 'AIR CONDITIONED'; acl.data.size = 0.06; acl.data.align_x = 'CENTER'; acl.data.align_y = 'CENTER'
    acl.data.extrude = 0.002; acl.data.materials.append(M['cab_black'])

# Horns on the roof corners, pointing ahead.
for sx in (1, -1):
    x = sx * 1.15; z = roof_z(1.15)
    tube('horn_mount', (x, STRAIGHT + 0.1, z), (x, STRAIGHT - 0.1, z + 0.06), 0.03, 'dark')
    bpy.ops.mesh.primitive_cone_add(vertices=20, radius1=0.07, radius2=0.025, depth=0.2,
                                    location=(x, STRAIGHT - 0.2, z + 0.07), rotation=(math.pi / 2, 0, 0))
    bpy.context.active_object.data.materials.append(M['lamp_ring'])
# Grab handles by the cab doors, on the nose's sides.
for sx in (1, -1):
    tube('cab_handle', (sx * (HW + 0.05), Y0 - 0.1, FLOOR + 0.3), (sx * (HW + 0.05), Y0 - 0.1, FLOOR + 1.5), 0.015, 'steel')

# --- The cab door's leaf: hinged at its back edge (toward the saloon), swung open into
# the cab. Rotate it about its hinge (Z) back to 0 to close it.
ey, ew = SINGLE_DOOR
zc = (FLOOR - 0.04 + DOOR_TOP - 0.02) / 2; eh = DOOR_TOP - 0.02 - (FLOOR - 0.04)
for sx in (1, -1):
    leaf = bevel(box('cab_door_leaf', (0, -ew / 2, 0), (0.04, ew - 0.01, eh - 0.01), 'cab_cream'), 0.008)
    parts = [leaf,
             box('cab_door_band', (sx * 0.021, -ew / 2, (BAND[0] + BAND[1]) / 2 - zc), (0.003, ew - 0.01, BAND[1] - BAND[0]), 'cab_line'),
             box('cab_door_window', (0, -ew / 2, 2.45 - zc), (0.05, ew - 0.2, 0.55), 'cab_glass'),
             box('cab_door_handle', (sx * 0.035, -ew + 0.1, 2.0 - zc), (0.02, 0.03, 0.25), 'steel')]
    for o in parts:
        o.location = (sx * (HW - T_WALL / 2), ey + ew / 2, zc)
        o.rotation_euler = (0, 0, -sx * math.radians(78))

# --- Inside the cab: the driver's desk (CAB_DESK, #131), after the cab-view clip: a white
# desk top across the cab, a blue fascia rising from its far edge and leaning back, a wing
# panel at each end turned toward the driver; on them the display, gauges, emergency stop and
# push-button racks, on the desk top the master controller, key switch and brake handle;
# the driver's blue suspension seat behind. Every piece is built at the origin in a panel's
# own frame (x along it, y up it, z out toward the driver) and then set into that frame.
D_ = CAB_DESK
for k_, h_ in D_['HEX'].items():
    M['cab_' + k_] = mat('cab_' + k_, srgb(h_), 0.25 if k_.startswith('btn') else 0.12 if k_ == 'screen' else 0.55)
M['cab_desk'] = weather(M['cab_desk'], 0.25, 14.0)
M['cab_wing'] = weather(M['cab_wing'], 0.25, 14.0)
box('cab_floor', (0, (YF + CAB[1]) / 2, FLOOR + 0.005), (2 * IW, CAB[1] - YF - 0.1, 0.01), 'tread')
Y_IN = YF + SHELL + 0.04                       # the desk's far edge, against the front
F_ = D_['FASCIA']; W_ = D_['WING']
FOOT_Y = Y_IN + F_['H'] * math.sin(math.radians(F_['TILT']))   # the fascia's foot on the desk top
NEAR_Y = FOOT_Y + D_['DEPTH']                  # the desk's near edge, at the driver's knees
TOP_Z = FLOOR + D_['TOP']
DX = D_['DRIVER_X']
DESK_Y = (Y_IN + NEAR_Y) / 2
BASE4 = Matrix(((-1, 0, 0, 0), (0, 0, 1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))   # x along -x, y up, z toward the driver
def frame(origin, tilt, turn=0.0):
    return Matrix.Translation(origin) @ Matrix.Rotation(math.radians(turn), 4, 'Z') @ Matrix.Rotation(math.radians(tilt), 4, 'X') @ BASE4
def put(o, F, x, y, z=0.0, spin=0.0):
    o.matrix_world = F @ Matrix.Translation((x, y, z)) @ Matrix.Rotation(spin, 4, 'Z')
    return o
def knob(name, F, x, y, r, depth, material, z=0.0, verts=16):
    return put(disc(r, depth, (0, 0, 0), material, (0, 0, 0), verts), F, x, y, z + depth / 2)
def slab(name, F, x, y, w, h, t, material, z=0.0):
    return put(box(name, (0, 0, 0), (w, h, t), material), F, x, y, z + t / 2)
def rack(name, F, x0, y0, spec, colours):
    """A grid of push buttons in black rings, its bottom row's middle at (x0, y0)."""
    p_, r_ = spec['PITCH'], spec['R']
    for i in range(spec['ROWS']):
        for j in range(spec['COLS']):
            x = x0 + (j - (spec['COLS'] - 1) / 2) * p_; y = y0 + i * p_
            knob(name + '_ring', F, x, y, r_ * 1.35, 0.008, 'cab_btn_grey', 0.0, 12)
            knob(name, F, x, y, r_, 0.016, colours[(i * spec['COLS'] + j) % len(colours)], 0.006, 12)

# The desk's body and top, the fascia between the wings, the wings.
wing_x = D_['WIDTH'] / 2 - W_['W'] * math.cos(math.radians(W_['TURN']))
bevel(box('cab_desk', (0, (Y_IN + NEAR_Y) / 2, FLOOR + D_['TOP'] / 2), (D_['WIDTH'], NEAR_Y - Y_IN, D_['TOP']), 'cab_desk'), 0.015)
bevel(box('cab_desk_edge', (0, NEAR_Y - 0.01, TOP_Z - 0.03), (D_['WIDTH'], 0.03, 0.05), 'cab_fascia'), 0.008)
FAS = frame((DX, FOOT_Y, TOP_Z), F_['TILT'])
fas_w = 2 * wing_x
bevel(slab('cab_fascia', FAS, DX, F_['H'] / 2, fas_w, F_['H'], 0.04, 'cab_fascia', -0.04), 0.008)
bevel(slab('cab_fascia_top', FAS, DX, F_['H'] + 0.02, fas_w, 0.04, 0.12, 'cab_desk', -0.12), 0.01)
WINGS = {}
for sx in (1, -1):                                     # +1 the driver's left
    Fw = frame((sx * wing_x, FOOT_Y, TOP_Z), W_['TILT'], sx * W_['TURN'])
    WINGS[sx] = Fw
    bevel(slab('cab_wing', Fw, -sx * W_['W'] / 2, W_['H'] / 2, W_['W'], W_['H'], 0.04, 'cab_wing', -0.04), 0.008)

# On the fascia (x from the driver, + to the left: the frame's x runs the other way).
fx = lambda ax: -ax
d_ = D_['DISPLAY']
slab('cab_display_bezel', FAS, fx(d_['AT'][0]), d_['AT'][1], d_['W'] + 0.04, d_['H'] + 0.04, 0.025, 'cab_btn_grey')
slab('cab_screen', FAS, fx(d_['AT'][0]), d_['AT'][1], d_['W'], d_['H'], 0.004, 'cab_screen', 0.025)
e_ = D_['ESTOP']
knob('cab_estop_collar', FAS, fx(e_['AT'][0]), e_['AT'][1], e_['R'] * 1.5, 0.012, 'cab_btn_yellow')
bevel(knob('cab_estop', FAS, fx(e_['AT'][0]), e_['AT'][1], e_['R'], 0.03, 'cab_btn_red', 0.012), 0.008)
g_ = D_['GAUGES']
LIVE_RAW = {}                                          # each live control's pivot and axis, before the lean
for k, (gx, gy) in enumerate(g_['AT']):
    knob('cab_gauge_bezel', FAS, fx(gx), gy, g_['R'] + 0.014, 0.03, 'cab_btn_grey', 0.0, 32)
    knob('cab_gauge_face', FAS, fx(gx), gy, g_['R'], 0.004, 'cab_gauge', 0.03, 32)
    for t in range(0, 271, 30):                        # the scale's ticks, from bottom left round to bottom right
        a = math.radians(225 - t)
        put(box('cab_gauge_tick', (0, 0, 0), (0.004, 0.014, 0.002), 'cab_btn_grey'), FAS,
            fx(gx) + math.cos(a) * g_['R'] * 0.82, gy + math.sin(a) * g_['R'] * 0.82, 0.035, a - math.pi / 2)
    needle = box('cab_needle_speed' if k == 1 else 'cab_needle_pressure', (0, g_['R'] * 0.35, 0), (0.006, g_['R'] * 0.85, 0.003), 'cab_btn_red')
    put(needle, FAS, fx(gx), gy, 0.037, math.radians(135))
    LIVE_RAW['cab_speed' if k == 1 else 'cab_pressure'] = ((FAS @ Matrix.Translation((fx(gx), gy, 0.037))).translation.copy(), FAS.col[2].xyz.normalized())
    knob('cab_gauge_hub', FAS, fx(gx), gy, 0.009, 0.006, 'cab_btn_grey', 0.036, 12)
rack('cab_button', FAS, fx(D_['BUTTONS']['AT'][0]), D_['BUTTONS']['AT'][1], D_['BUTTONS'],
     ['cab_btn_yellow', 'cab_btn_blue', 'cab_btn_red', 'cab_btn_red', 'cab_btn_yellow', 'cab_btn_blue', 'cab_btn_blue', 'cab_btn_red', 'cab_btn_yellow'])
rack('cab_button', FAS, fx(D_['SMALL']['AT'][0]), D_['SMALL']['AT'][1], D_['SMALL'], ['cab_btn_yellow', 'cab_btn_blue', 'cab_btn_grey', 'cab_btn_yellow'])
# The wings: a rack of switches and lamps on each, the right-hand one's small screen under it.
wb = D_['WING_BUTTONS']
rack('cab_button', WINGS[1], -W_['W'] / 2, 0.07, wb, ['cab_btn_grey', 'cab_btn_grey', 'cab_btn_green', 'cab_btn_yellow', 'cab_btn_grey', 'cab_btn_blue', 'cab_btn_red', 'cab_btn_grey', 'cab_btn_yellow'])
rack('cab_button', WINGS[-1], W_['W'] / 2, 0.14, wb, ['cab_btn_yellow', 'cab_btn_red', 'cab_btn_blue', 'cab_btn_red', 'cab_btn_yellow', 'cab_btn_red', 'cab_btn_blue', 'cab_btn_yellow', 'cab_btn_blue'])
ws = D_['WING_SCREEN']
slab('cab_display_bezel', WINGS[-1], W_['W'] / 2, 0.06, ws['W'] + 0.03, ws['H'] * 0.6, 0.02, 'cab_btn_grey')
# The fascia's right-hand end: speed recorder over its readout, a small gauge, a screen, lamps.
rt = D_['RIGHT']
dx_, dy_ = rt['DIAL']
knob('cab_gauge_bezel', FAS, fx(dx_), dy_, rt['DIAL_R'] + 0.012, 0.03, 'cab_btn_grey', 0.0, 32)
knob('cab_gauge_face', FAS, fx(dx_), dy_, rt['DIAL_R'], 0.004, 'cab_gauge', 0.03, 32)
put(box('cab_needle_recorder', (0, rt['DIAL_R'] * 0.35, 0), (0.005, rt['DIAL_R'] * 0.8, 0.003), 'cab_btn_red'), FAS, fx(dx_), dy_, 0.037, math.radians(135))
ox, oy, ow, oh = rt['READOUT']
slab('cab_display_bezel', FAS, fx(ox), oy, ow + 0.02, oh + 0.02, 0.02, 'cab_btn_grey')
slab('cab_readout', FAS, fx(ox), oy, ow, oh, 0.004, 'cab_btn_yellow', 0.02)
gx_, gy_, gr_ = rt['GAUGE']
knob('cab_gauge_bezel', FAS, fx(gx_), gy_, gr_ + 0.01, 0.025, 'cab_btn_grey', 0.0, 24)
knob('cab_gauge_face', FAS, fx(gx_), gy_, gr_, 0.004, 'cab_btn_green', 0.025, 24)
sx_, sy_, sw_, sh_ = rt['SCREEN']
slab('cab_display_bezel', FAS, fx(sx_), sy_, sw_ + 0.03, sh_ + 0.03, 0.022, 'cab_btn_grey')
slab('cab_screen', FAS, fx(sx_), sy_, sw_, sh_, 0.004, 'cab_screen', 0.022)
lx_, ly_, ln_, lp_, lr_ = rt['LAMPS']
rack('cab_button', FAS, fx(lx_), ly_, {'ROWS': 1, 'COLS': ln_, 'PITCH': lp_, 'R': lr_}, ['cab_btn_red', 'cab_btn_blue'])
# The desk's blue skirting, along its foot under the driver's knees.
box('cab_desk_skirt', (0, NEAR_Y + 0.004, FLOOR + D_['SKIRT'] / 2), (D_['WIDTH'], 0.01, D_['SKIRT']), 'cab_fascia')

# The gooseneck microphone, standing at the fascia's foot and curving back toward the driver.
mx = DX + D_['MIC']['AT']; mh = D_['MIC']['H']
pts = [(mx, FOOT_Y + 0.04, TOP_Z), (mx, FOOT_Y + 0.02, TOP_Z + mh * 0.45), (mx + 0.02, FOOT_Y + 0.07, TOP_Z + mh * 0.85), (mx + 0.04, FOOT_Y + 0.15, TOP_Z + mh)]
disc(0.03, 0.02, (mx, FOOT_Y + 0.04, TOP_Z + 0.01), 'cab_btn_grey')
for a_, b_ in zip(pts, pts[1:]):
    tube('cab_mic', a_, b_, 0.008, 'cab_btn_grey', 8)
tube('cab_mic_head', pts[-1], (mx + 0.05, FOOT_Y + 0.19, TOP_Z + mh - 0.02), 0.018, 'cab_btn_grey', 12)

# On the desk top, by the driver's hands: master controller, key switch, push button, brake.
def on_top(ax, ay):
    return (DX + ax, FOOT_Y + ay, TOP_Z)
c_ = D_['CONTROLLER']; cx, cy, cz = on_top(*c_['AT'])
bevel(box('cab_controller_plate', (cx, cy, cz + 0.005), (0.16, 0.16, 0.01), 'cab_fascia'), 0.004)
disc(0.045, 0.03, (cx, cy, cz + 0.025), 'steel', (0, 0, 0), 20)
LIVE_RAW['cab_controller'] = (Vector((cx, cy, cz + 0.03)), Vector((1, 0, 0)))
tube('cab_controller', (cx, cy, cz + 0.03), (cx, cy, cz + c_['H']), 0.018, 'steel', 12)
tube('cab_controller_handle', (cx - c_['T'] / 2, cy, cz + c_['H']), (cx + c_['T'] / 2, cy, cz + c_['H']), 0.014, 'steel', 12)
kx, ky, kz = on_top(*D_['KEY'])
bevel(box('cab_key_plate', (kx, ky, kz + 0.005), (0.09, 0.09, 0.01), 'cab_btn_grey'), 0.003)
tube('cab_key', (kx, ky, kz + 0.01), (kx, ky, kz + 0.05), 0.012, 'steel', 10)
bx_, by_, bz_ = on_top(*D_['PUSH'])
bevel(box('cab_push_plate', (bx_, by_, bz_ + 0.005), (0.11, 0.11, 0.01), 'cab_fascia'), 0.004)
disc(0.026, 0.03, (bx_, by_, bz_ + 0.02), 'cab_btn_yellow', (0, 0, 0), 16)
k_ = D_['BRAKE']; rx, ry, rz = on_top(*k_['AT'])
bevel(box('cab_brake_plate', (rx, ry, rz + 0.005), (0.22, 0.2, 0.01), 'cab_desk'), 0.004)
box('cab_brake_slot', (rx, ry, rz + 0.011), (0.03, 0.16, 0.002), 'cab_btn_grey')
LIVE_RAW['cab_brake'] = (Vector((rx, ry, rz + 0.01)), Vector((1, 0, 0)))
tube('cab_brake', (rx, ry, rz + 0.01), (rx, ry + 0.02, rz + k_['H']), 0.016, 'cab_btn_grey', 10)
bevel(box('cab_brake_handle', (rx - k_['L'] / 2 + 0.02, ry + 0.02, rz + k_['H']), (k_['L'], 0.04, 0.035), 'cab_btn_grey'), 0.01)

# Round the desk (CAB_DESK WALLS): the left wall's switch cabinet, the warning system's box
# on the right wall, the sun blinds, the assistant's folded seat, the fire extinguisher.
wl = D_['WALLS']
py_, pz_, pw_, ph_, pd_ = wl['PANEL']
cy0 = Y_IN + py_
bevel(box('cab_wall_panel', (IW - pd_ / 2, cy0, FLOOR + pz_), (pd_, pw_, ph_), 'cab_wing'), 0.01)
WALL_L = Matrix.Translation((IW - pd_, cy0, FLOOR + pz_ - ph_ / 2)) @ Matrix(((0, 0, -1, 0), (-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
rack('cab_button', WALL_L, 0.0, 0.08, {'ROWS': 5, 'COLS': 3, 'PITCH': 0.06, 'R': 0.017}, ['cab_btn_grey', 'cab_btn_grey', 'cab_btn_yellow', 'cab_btn_grey', 'cab_btn_green', 'cab_btn_grey'])
bevel(knob('cab_wall_mushroom', WALL_L, 0.0, ph_ - 0.1, 0.035, 0.035, 'cab_btn_red'), 0.008)
ay_, az_, aw_, ah_, ad_ = wl['AWS']
ay0 = NEAR_Y + ay_
bevel(box('cab_aws', (-IW + ad_ / 2, ay0, FLOOR + az_), (ad_, aw_, ah_), 'cab_wing'), 0.008)
WALL_R = Matrix.Translation((-IW + ad_, ay0, FLOOR + az_ - ah_ / 2)) @ Matrix(((0, 0, 1, 0), (1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
knob('cab_aws_lamp', WALL_R, -0.04, ah_ - 0.07, 0.022, 0.015, 'cab_btn_red')
knob('cab_aws_lamp', WALL_R, 0.04, ah_ - 0.07, 0.022, 0.015, 'cab_btn_green')
bevel(knob('cab_aws_button', WALL_R, 0.0, 0.08, 0.03, 0.03, 'cab_btn_red'), 0.006)
for sx in (1, -1):                                    # the blinds, inside the windscreens' tops
    top_ = 2.37 + 0.4
    tube('cab_blind_roller', (sx * 0.74 - 0.52, YF + SHELL + 0.05, top_ + 0.03), (sx * 0.74 + 0.52, YF + SHELL + 0.05, top_ + 0.03), 0.025, 'cab_btn_grey', 12)
    box('cab_blind', (sx * 0.74, YF + SHELL + 0.05, top_ - wl['BLIND'] / 2), (1.0, 0.006, wl['BLIND']), 'cab_fascia')
    box('cab_blind_bar', (sx * 0.74, YF + SHELL + 0.05, top_ - wl['BLIND']), (1.0, 0.02, 0.02), 'cab_btn_grey')
fy_, fz_ = wl['FOLD']                                 # the assistant's seat, folded down against the right wall
bevel(box('cab_fold_seat', (-IW + 0.22, NEAR_Y + fy_, FLOOR + fz_), (0.4, 0.38, 0.07), 'cab_seat'), 0.025)
bevel(box('cab_fold_back', (-IW + 0.04, NEAR_Y + fy_, FLOOR + fz_ + 0.32), (0.07, 0.38, 0.5), 'cab_seat'), 0.025)
tube('cab_fold_strut', (-IW + 0.02, NEAR_Y + fy_, FLOOR + fz_ - 0.25), (-IW + 0.36, NEAR_Y + fy_, FLOOR + fz_ - 0.03), 0.012, 'steel', 8)
er_, eh_ = wl['EXT']                                  # the extinguisher, in the corner by the back wall
ex_, ey_ = -IW + er_ + 0.04, CAB[1] - er_ - 0.06
tube('cab_extinguisher', (ex_, ey_, FLOOR + 0.25), (ex_, ey_, FLOOR + 0.25 + eh_), er_, 'red', 16)
tube('cab_extinguisher_head', (ex_, ey_, FLOOR + 0.25 + eh_), (ex_, ey_, FLOOR + 0.33 + eh_), 0.025, 'cab_btn_grey', 10)
box('cab_extinguisher_bracket', (ex_, ey_ + er_ + 0.01, FLOOR + 0.25 + eh_ * 0.6), (0.06, 0.02, 0.04), 'steel')

# The driver's seat: blue cushion and back on a black suspension pedestal.
st = D_['SEAT']; sy = NEAR_Y + st['BACK']
tube('cab_seat_post', (DX, sy, FLOOR + 0.06), (DX, sy, FLOOR + st['Z'] - 0.1), 0.04, 'cab_btn_grey', 12)
bevel(box('cab_seat_base', (DX, sy, FLOOR + 0.03), (0.42, 0.42, 0.06), 'cab_btn_grey'), 0.01)
bevel(box('cab_seat_frame', (DX, sy, FLOOR + st['Z'] - 0.08), (st['W'] - 0.06, st['D'] - 0.06, 0.06), 'cab_btn_grey'), 0.01)
bevel(box('cab_seat', (DX, sy, FLOOR + st['Z']), (st['W'], st['D'], 0.1), 'cab_seat'), 0.035)
back = bevel(box('cab_seat_back', (0, 0, st['H'] / 2), (st['W'] - 0.04, 0.1, st['H']), 'cab_seat'), 0.035)
back.location = (DX, sy + st['D'] / 2 - 0.02, FLOOR + st['Z'] + 0.04); back.rotation_euler = (math.radians(-10), 0, 0)
for sx in (1, -1):
    bevel(box('cab_seat_arm', (DX + sx * (st['W'] / 2 + 0.03), sy + 0.02, FLOOR + st['Z'] + 0.2), (0.05, st['D'] * 0.7, 0.05), 'cab_btn_grey'), 0.01)

# --- Below the front: buffer beam; buffers on cast brackets; the coupler in a dark recess
# with its hoses; a heavy cowcatcher.
bevel(box('buffer_beam', (0, YF + 0.15, 0.86), (2.7, 0.3, 0.28), 'cab_cream'), 0.015)
for sx in (1, -1):
    bevel(box('buffer_bracket', (sx * 0.95, YF - 0.1, 0.86), (0.38, 0.2, 0.36), 'surround'), 0.03)
    tube('buffer_stem', (sx * 0.95, YF - 0.2, 0.86), (sx * 0.95, YF - 0.36, 0.86), 0.085, 'steel', 16)
    bevel(disc(0.21, 0.05, (sx * 0.95, YF - 0.385, 0.86), 'steel', (math.pi / 2, 0, 0), 32), 0.012)
box('coupler_recess', (0, YF - 0.002, 0.88), (0.62, 0.01, 0.26), 'dark')
tube('coupler_shank', (0, YF + 0.05, 0.84), (0, YF - 0.42, 0.84), 0.07, 'dark', 12)
bevel(box('coupler_head', (0, YF - 0.48, 0.84), (0.28, 0.14, 0.24), 'dark'), 0.02)
for sx in (1, -1):                       # brake and air hoses, hanging in a loop
    pts = [(sx * 0.2, YF - 0.05, 0.8), (sx * 0.26, YF - 0.18, 0.58), (sx * 0.22, YF - 0.3, 0.52), (sx * 0.12, YF - 0.38, 0.66)]
    for a_, b_ in zip(pts, pts[1:]):
        tube('hose', a_, b_, 0.025, 'dark', 10)
for z, d in ((0.7, 0.1), (0.46, 0.16), (0.22, 0.22)):      # cowcatcher rails, raking forward
    bevel(box('cowcatcher_rail', (0, YF - d, z), (2.6 - (0.7 - z) * 0.4, 0.07, 0.07), 'steel'), 0.01)
for k in range(13):
    x = -1.15 + k * 2.3 / 12
    tube('cowcatcher_bar', (x, YF - 0.1, 0.72), (x, YF - 0.22, 0.2), 0.022, 'steel', 8)
for sx in (1, -1):
    bevel(box('cowcatcher_side', (sx * 1.3, YF - 0.12, 0.46), (0.06, 0.22, 0.55), 'steel'), 0.01)
# The moulded crease across the face below the windscreens.
plate('crease', 0, 1.93, 2.9, 0.025, 0.012, 0.006, 'cab_yellow')

# --- Lean the front back: everything made above, ahead of the body's end, is pulled back
# toward it in proportion to height above RAKE[0], like a lattice. Parts are built upright
# against a flat front first, so they follow the slope exactly.
Z_RAKE, K_RAKE = RAKE
def lean(y, z):
    t = min(1.0, max(0.0, (z - Z_RAKE) / (ROOF - Z_RAKE)))
    return Y0 + (y - Y0) * (1 - K_RAKE * t) if y < Y0 else y
for o in [o for o in bpy.data.objects if o not in CAB_START]:
    if o.type == 'FONT':
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True)
        bpy.ops.object.convert(target='MESH')
    if o.type != 'MESH' or o.name.startswith('cab_door'): continue
    if o.data.users > 1: o.data = o.data.copy()
    o.data.transform(o.matrix_world); o.matrix_world = Matrix.Identity(4)
    for v in o.data.vertices:
        v.co.y = lean(v.co.y, v.co.z)
    o.data.update()

# The live controls' pivots and axes, leaned as the parts were, for the sim (sim_export.py
# writes them beside the model as cab-live.json; CabControls.tsx turns the parts about them).
CAB_LIVE = {}
for name, (p_, ax_) in LIVE_RAW.items():
    q_ = p_ + ax_ * 0.05
    a_ = Vector((p_.x, lean(p_.y, p_.z), p_.z)); b_ = Vector((q_.x, lean(q_.y, q_.z), q_.z))
    CAB_LIVE[name] = (a_, (b_ - a_).normalized())

# --- The driver's eye: seated, on the left looking ahead, eyes level with the windscreens.
cam_data = bpy.data.cameras.new('cab_camera'); cam_data.lens = 18; cam_data.clip_start = 0.05
cab_cam = bpy.data.objects.new('cab_camera', cam_data); scene.collection.objects.link(cab_cam)
cab_cam.location = (DX, NEAR_Y + CAB_DESK['SEAT']['BACK'] - 0.04, FLOOR + 1.3)
cab_cam.rotation_euler = (math.radians(88), 0, math.pi)       # looking ahead (-y), a touch down
