# The motor coach's roof, after the square-on reference frames: a single-arm
# pantograph on dark shedded insulators above the equipment room, raised to the
# contact wire; beside it, toward the coach end, the circuit breaker (a black
# barrel on insulators) and a lightning arrester; toward the middle, a long
# louvred roof equipment box with handrails. The roof under it all is a dark
# plate (painted in the roof texture). Run by coach.py (exec), so it shares its
# names; uses tube() from interior.py and box() from coach.py.

M['insulator'] = mat('insulator', srgb('3a3b3d'), 0.55)
M['carbon'] = mat('carbon', srgb('1b1b1b'), 0.6)
M['panto'] = mat('panto', srgb('8d9196'), 0.35, 0.6)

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

def insulator(x, y, z0, z1, sheds=7):
    """A post insulator: a core with alternating large and small sheds, metal caps at both ends."""
    tube('insulator', (x, y, z0), (x, y, z1), 0.04, 'insulator', 12)
    disc(0.055, 0.03, (x, y, z0 + 0.015), 'panto')
    disc(0.055, 0.03, (x, y, z1 - 0.015), 'panto')
    for k in range(sheds):
        z = z0 + 0.05 + (k + 0.5) * (z1 - z0 - 0.1) / sheds
        disc(0.085 if k % 2 == 0 else 0.065, 0.014, (x, y, z), 'insulator')

PY = PANTOGRAPH
BASE_Z = ROOF + 0.36           # top of the pantograph's insulators
WIRE_Z = 5.3                   # contact wire height above rail, pan raised

# Base frame on four insulators.
for sx in (1, -1):
    for dy in (-0.65, 0.65):
        insulator(sx * 0.48, PY + dy, roof_z(0.48) - 0.02, BASE_Z)
for sx in (1, -1):
    box('panto_base', (sx * 0.48, PY, BASE_Z + 0.035), (0.08, 1.55, 0.07), 'panto')
for dy in (-0.65, 0.65):
    box('panto_base', (0, PY + dy, BASE_Z + 0.035), (1.0, 0.07, 0.07), 'panto')
# Drive: an air cylinder on the frame pushing the lower arm up.
tube('panto_drive', (0.2, PY - 0.45, BASE_Z + 0.09), (0.2, PY + 0.35, BASE_Z + 0.12), 0.05, 'dark', 12)

# Single arm. The lower arm is a heavy frame, wide at its pivot, narrowing to
# the knee, which points toward the coach end; the upper arm is a slim frame
# from the knee to the head; thin rods guide the head level.
pivot = Vector((0, PY + 0.55, BASE_Z + 0.12))
knee = Vector((0, PY - 1.1, BASE_Z + 0.66))
head = Vector((0, PY + 0.1, WIRE_Z - 0.09))
tube('panto_pivot', (-0.36, pivot.y, pivot.z), (0.36, pivot.y, pivot.z), 0.045, 'panto', 12)
for sx in (1, -1):
    tube('panto_lower', (sx * 0.33, pivot.y, pivot.z), (sx * 0.07, knee.y, knee.z), 0.042, 'panto', 10)
    tube('panto_upper', (sx * 0.05, knee.y, knee.z), (sx * 0.2, head.y, head.z - 0.04), 0.022, 'panto', 8)
for t in (0.3, 0.65):           # cross ties in the lower arm
    a = pivot.lerp(knee, t); w = 0.33 + (0.07 - 0.33) * t
    tube('panto_tie', (-w, a.y, a.z), (w, a.y, a.z), 0.02, 'panto')
tube('panto_knee', (-0.09, knee.y, knee.z), (0.09, knee.y, knee.z), 0.04, 'panto', 10)
tube('panto_guide', (0.12, pivot.y - 0.3, pivot.z - 0.02), (0.06, knee.y + 0.12, knee.z - 0.06), 0.012, 'panto')
tube('panto_guide', (0.04, knee.y + 0.1, knee.z + 0.03), (0.04, head.y - 0.1, head.z - 0.07), 0.01, 'panto')

# Pan head: a cross frame on springs carrying two carbon strips, each ending in
# horns that curl down and inward in a smooth hook.
tube('panto_headbar', (-0.24, head.y, head.z - 0.04), (0.24, head.y, head.z - 0.04), 0.025, 'panto')
for dy in (-0.16, 0.16):
    for sx in (1, -1):
        box('panto_spring', (sx * 0.22, head.y + dy / 2, head.z), (0.05, 0.05, 0.08), 'dark')
    box('panto_carrier', (0, head.y + dy, head.z + 0.04), (1.2, 0.05, 0.03), 'panto')
    box('panto_carbon', (0, head.y + dy, head.z + 0.065), (1.15, 0.035, 0.02), 'carbon')
    for sx in (1, -1):
        pts = [(0.6, 0.04), (0.72, 0.06), (0.82, 0.04), (0.88, -0.02), (0.9, -0.1), (0.86, -0.17)]
        for (x1, z1), (x2, z2) in zip(pts, pts[1:]):
            tube('panto_horn', (sx * x1, head.y + dy, head.z + z1), (sx * x2, head.y + dy, head.z + z2), 0.016, 'panto')
    tube('panto_headlink', (0, head.y, head.z - 0.04), (0, head.y + dy, head.z + 0.03), 0.012, 'panto')

# Toward the coach end: the circuit breaker, a black barrel lying along the
# coach on two insulators, and a lightning arrester beside it.
cb_y = PY - 1.95
for dy in (-0.35, 0.35):
    insulator(-0.25, cb_y + dy, roof_z(0.25) - 0.02, ROOF + 0.3, 5)
tube('circuit_breaker', (-0.25, cb_y - 0.55, ROOF + 0.44), (-0.25, cb_y + 0.55, ROOF + 0.44), 0.15, 'dark', 20)
for dy in (-0.55, 0.55):
    disc(0.17, 0.04, (-0.25, cb_y + dy, ROOF + 0.44), 'insulator', (math.pi / 2, 0, 0), 20)
insulator(0.45, cb_y + 0.1, roof_z(0.45) - 0.02, ROOF + 0.58, 9)       # lightning arrester
# Busbars: pantograph to breaker, breaker down through the roof.
tube('busbar', (-0.25, PY - 0.7, BASE_Z + 0.04), (-0.25, cb_y + 0.55, ROOF + 0.5), 0.016, 'panto')
tube('busbar', (-0.25, cb_y - 0.55, ROOF + 0.44), (-0.25, cb_y - 0.8, roof_z(0.25)), 0.016, 'panto')
tube('busbar', (0.45, cb_y + 0.1, ROOF + 0.58), (-0.25, cb_y + 0.3, ROOF + 0.5), 0.01, 'panto')

# Toward the middle: the long louvred roof equipment box, with handrails.
eq_y0, eq_y1 = EQUIP[1] - 0.35, EQUIP[1] + 2.6
eq_c, eq_l, eq_h = (eq_y0 + eq_y1) / 2, eq_y1 - eq_y0, 0.32
box('roof_equipment', (0, eq_c, ROOF + eq_h / 2 - 0.02), (1.3, eq_l, eq_h), 'roof')
box('roof_equipment_lid', (0, eq_c, ROOF + eq_h - 0.01), (1.36, eq_l + 0.06, 0.03), 'roof')
for sx in (1, -1):
    n = int(eq_l / 0.09)
    for k in range(n):        # louvres along both sides
        box('roof_louvre', (sx * 0.655, eq_y0 + 0.12 + k * (eq_l - 0.24) / (n - 1), ROOF + 0.15), (0.012, 0.035, 0.18), 'dark')
    for y in (eq_y0 + 0.2, eq_y1 - 0.2):
        tube('roof_handrail', (sx * 0.72, y, ROOF + 0.02), (sx * 0.72, y, ROOF + eq_h + 0.06), 0.012, 'steel')
    tube('roof_handrail', (sx * 0.72, eq_y0 + 0.2, ROOF + eq_h + 0.06), (sx * 0.72, eq_y1 - 0.2, ROOF + eq_h + 0.06), 0.012, 'steel')
