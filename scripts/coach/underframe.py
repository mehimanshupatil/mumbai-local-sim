# Under the floor: solebars, equipment boxes, two bogies; at each coupled end the
# jumper cables (clip 20), and a small ladder under every doorway. The underside is in deep shadow in every
# reference, so the bogie follows the ICF-type EMU bogie these coaches run on: outside
# axle boxes on pairs of coil springs (primary), a side frame and transoms, a bolster on
# big coil springs (secondary) with dampers, tread brake blocks with their cylinders;
# a motor coach adds a traction motor and gear case on every axle and heavier boxes.
# Broad gauge (1.676 m). Run by coach.py (exec), after roof.py (uses tube and disc).

GAUGE = 1.676
WX = GAUGE / 2 + 0.035          # wheel tread centre, over the rail head
M['bogie'] = mat('bogie', srgb('272624'), 0.8)
M['wheel'] = mat('wheel', srgb('4d4541'), 0.55, 0.55)   # rust-brown, as wheels run
M['spring'] = mat('spring', srgb('3c3b39'), 0.55, 0.4)
M['brake'] = mat('brake', srgb('3d3029'), 0.9)
MOTOR = TYPE == 'B'

def cyl_x(name, r, length, loc, material, verts=24):
    """A cylinder lying across the coach (axis X)."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=length, location=loc, rotation=(0, math.pi / 2, 0))
    o = bpy.context.active_object; o.name = name; o.data.materials.append(M[material]); return o

def coil(x, y, z0, z1, r, wire, turns=5):
    """A coil spring as stacked rings, standing from z0 to z1."""
    for k in range(turns):
        z = z0 + (k + 0.5) * (z1 - z0) / turns
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=wire, major_segments=14, minor_segments=6, location=(x, y, z))
        o = bpy.context.active_object; o.name = 'spring'; o.data.materials.append(M['spring'])
    disc(r + wire, 0.02, (x, y, z0), 'bogie', verts=14)
    disc(r + wire, 0.02, (x, y, z1), 'bogie', verts=14)

# --- Solebars and the boxes between the bogies.
for sx in (1, -1):
    box('solebar', (sx * (HW - 0.12), 0, FLOOR - 0.12), (0.18, L - 0.2, 0.2), 'under')
# A motor coach carries the heavy traction gear (transformer, converter) between its bogies.
UNDER = ([(-4.4, 2.6, 0.78), (-1.2, 2.2, 0.7), (1.6, 2.6, 0.74), (4.6, 2.2, 0.62)] if MOTOR
         else [(-4.6, 2.2, 0.55), (-1.6, 2.6, 0.62), (1.7, 2.4, 0.5), (4.7, 2.0, 0.6)])
SH_ = globals().get('SHIFT', 0.0)
for y, w, h in UNDER:
    y += SH_
    zc = FLOOR - 0.15 - h / 2
    bevel_box = box('equipment', (0, y, zc), (2.3, w, h), 'under')
    m = bevel_box.modifiers.new('bevel', 'BEVEL'); m.width = 0.02; m.segments = 2
    for sx in (1, -1):
        # Doors on the box's sides: seams, hinges and a latch each.
        for k in range(2):
            dy = (k - 0.5) * w / 2
            box('equipment_seam', (sx * 1.152, y + dy + w / 4 - 0.01, zc), (0.006, 0.012, h - 0.08), 'dark')
            box('equipment_latch', (sx * 1.158, y + dy, zc + h * 0.2), (0.02, 0.08, 0.04), 'steel')
        if MOTOR:     # converter boxes breathe through louvres
            for k in range(int(w / 0.12) - 2):
                box('equipment_louvre', (sx * 1.156, y - w / 2 + 0.2 + k * 0.12, zc - h * 0.15), (0.01, 0.06, h * 0.35), 'dark')
    box('equipment_hanger', (0, y, FLOOR - 0.17), (2.0, w + 0.2, 0.06), 'under')

# --- Bogies.
# Heights, stacked to fit under the floor: axle, axle box, primary springs, side frame;
# the bolster rides lower, between the side frames, on springs standing on a spring plank.
AXLE_Z = WHEEL_R
PRIM = (0.58, 0.72)             # primary springs, axle box wing to side frame
FRAME_Z = 0.82                  # side frame centre (0.72 to 0.92)
PLANK_Z = 0.4                   # spring plank, slung under the bolster
BOLSTER_Z = 0.78
for by in BOGIES:
    for ay in (-AXLE, AXLE):
        y = by + ay
        # Wheelset: two wheels with their flanges on the inside, the axle, hubs.
        for sx in (1, -1):
            cyl_x('wheel', WHEEL_R, 0.13, (sx * WX, y, AXLE_Z), 'wheel', 32)
            cyl_x('wheel_flange', WHEEL_R + 0.028, 0.025, (sx * (WX - 0.06), y, AXLE_Z), 'wheel', 32)
            cyl_x('wheel_hub', 0.16, 0.18, (sx * (WX - 0.02), y, AXLE_Z), 'bogie', 16)
            # Axle box outside the wheel, on two coil springs, under the side frame.
            bx = sx * (WX + 0.22)
            cyl_x('axlebox', 0.13, 0.22, (bx, y, AXLE_Z), 'bogie', 16)
            box('axlebox_wing', (bx, y, PRIM[0] - 0.03), (0.2, 0.62, 0.06), 'bogie')
            for dy in (-0.22, 0.22):
                coil(bx, y + dy, PRIM[0], PRIM[1], 0.075, 0.016, 4)
            # Tread brake: a block on the wheel's inner side (toward the bogie's centre),
            # its cylinder on the frame.
            inward = -1 if ay > 0 else 1
            blk = box('brake_block', (0, 0, 0), (0.1, 0.08, 0.36), 'brake')
            blk.location = (sx * WX, y + inward * (WHEEL_R + 0.045), AXLE_Z)
            tube('brake_hanger', (sx * WX, y + inward * (WHEEL_R + 0.06), AXLE_Z + 0.16), (sx * WX, y + inward * (WHEEL_R + 0.1), FRAME_Z - 0.05), 0.02, 'bogie')
            cyl_x('brake_cylinder', 0.09, 0.22, (sx * (WX - 0.25), y + inward * (WHEEL_R + 0.2), AXLE_Z + 0.12), 'bogie', 14)
        cyl_x('axle', 0.085, 2 * WX + 0.3, (0, y, AXLE_Z), 'bogie', 14)
        if MOTOR:
            # Traction motor hung on the axle, toward the bogie centre, and the gear case.
            inward = -1 if ay > 0 else 1
            cyl_x('traction_motor', 0.29, 0.95, (-0.1, y + inward * 0.5, AXLE_Z + 0.02), 'bogie', 24)
            box('gear_case', (WX - 0.32, y + inward * 0.22, AXLE_Z), (0.16, 0.7, 0.6), 'bogie')
    # Frame: side frames dipping at the ends, two transoms, end beams.
    for sx in (1, -1):
        x = sx * (WX + 0.22)
        box('side_frame', (x, by, FRAME_Z), (0.18, 2 * AXLE + 0.9, 0.2), 'bogie')
        for ey in (-1, 1):
            box('side_frame_end', (x, by + ey * (AXLE + 0.5), FRAME_Z - 0.06), (0.16, 0.25, 0.2), 'bogie')
        # Secondary suspension: two big coils under each end of the bolster, a damper beside.
        for dy in (-0.26, 0.26):
            coil(sx * 0.86, by + dy, PLANK_Z + 0.04, BOLSTER_Z - 0.08, 0.11, 0.022, 6)
        tube('damper', (sx * 0.62, by, PLANK_Z + 0.04), (sx * 0.62, by + 0.12, BOLSTER_Z - 0.08), 0.035, 'dark', 10)
        tube('plank_hanger', (sx * 1.0, by, PLANK_Z), (sx * (WX + 0.15), by, FRAME_Z), 0.03, 'bogie', 10)
    for dy in (-0.55, 0.55):
        box('transom', (0, by + dy, FRAME_Z), (2 * WX + 0.3, 0.18, 0.16), 'bogie')
    box('spring_plank', (0, by, PLANK_Z), (2.1, 0.7, 0.06), 'bogie')
    for ey in (-1, 1):
        box('end_beam', (0, by + ey * (AXLE + 0.55), FRAME_Z), (2 * WX + 0.2, 0.12, 0.14), 'bogie')
    box('bolster', (0, by, BOLSTER_Z), (2.0, 0.75, 0.16), 'bogie')
    disc(0.22, FLOOR - 0.05 - BOLSTER_Z - 0.08, (0, by, (BOLSTER_Z + 0.08 + FLOOR - 0.05) / 2), 'bogie', verts=20)   # centre pivot up to the body

# --- At each coupled end (the maintainer's shot from between two coaches): the coupler, a
# round bar out to where it meets the next coach's (GAP, coach.py), clamped there. The AC
# coach's jumper cables hang under its bellows: a socket box each side, on the headstock's
# face, its cables side by side in a U to the next coach's (the non-AC coach's are high on
# its end wall, coach.py).
for sy in ((1,) if CAB else (1, -1)):
    ye = sy * (L / 2)
    box('coupler', (0, ye + sy * 0.06, FLOOR - 0.3), (0.3, 0.12, 0.22), 'dark')          # the draft gear's housing
    tube('coupler', (0, ye + sy * 0.1, FLOOR - 0.3), (0, ye + sy * GAP, FLOOR - 0.3), 0.06, 'dark', 12)
    box('coupler_clamp', (0, ye + sy * (GAP - 0.05), FLOOR - 0.3), (0.17, 0.1, 0.17), 'dark')
    for sx in ((1, -1) if AC else ()):
        x0 = sx * 0.62
        box('jumper_socket', (x0, ye + sy * 0.11, FLOOR - 0.17), (0.24, 0.1, 0.15), 'dark')   # on the headstock's face
        for k in range(3):
            x = x0 + (k - 1) * 0.055
            drop = 0.44 + 0.04 * k
            pts = [(x, ye + sy * 0.12, FLOOR - 0.24), (x, ye + sy * 0.13, FLOOR - 0.24 - drop * 0.55),
                   (x, ye + sy * 0.2, FLOOR - 0.24 - drop * 0.92), (x, ye + sy * GAP, FLOOR - 0.24 - drop)]
            for a, b in zip(pts, pts[1:]):
                tube('jumper_cable', a, b, 0.02, 'dark', 8)

# --- A small ladder under every doorway, both sides: the passenger doors, a single door
# (motor coach's equipment room, cab door), for climbing up from track level.
STEP_AT = list(DOORS) + ([SINGLE_DOOR[0]] if SINGLE_DOOR else [])
for y0 in STEP_AT:
    for sx in (1, -1):
        for dy in (-0.2, 0.2):
            tube('step_rail', (sx * (HW - 0.06), y0 + dy, FLOOR - 0.08), (sx * (HW - 0.06), y0 + dy, 0.42), 0.016, 'steel')
        for z in (0.48, 0.74):
            box('step_rung', (sx * (HW - 0.06), y0, z), (0.12, 0.42, 0.025), 'steel')
