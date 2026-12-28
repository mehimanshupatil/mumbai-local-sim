# Our own façade kit (#116), built in Blender: one bay of a building's wall per tile,
# modelled after the kinds of building along the line (old chawls with their common
# corridors, the low-rise blocks with box grilles and sunshades, the housing societies
# with sliding windows, balconies and AC units, glass towers, sheds) and the shop fronts
# under them. No photo or drawing is copied, and nothing carries a name.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir>
#
# Each tile in its own frame: x across the bay from 0 to BAY, z up the storey from 0 to
# STOREY, the wall's face at y 0, everything standing out of it toward -y, where an
# orthographic camera looks at it square on. Each is rendered three times: in colour, lit
# by the sky alone (no sun, so no shadow is painted in: the sim lights it from its own
# sun), flat as a mask (paint 1, glass 0.5, anything else 0), and as its relief: the
# surface's facing and how far it stands out of the wall. The atlas's colour is the colour
# render, its alpha the mask: the sim tints the paint with each building's own colour and
# lights the glass at night. The relief atlas is the facing across (R) and up (G), and
# the height out of the wall (B, RELIEF metres from 0 to 1): the sim marches into it
# (parallax occlusion), lights it by its facing and shades it by its own shadows.
#
# Writes <out>/atlas.png and kit.blend (every tile laid out), and <sim>/facades.png,
# relief.png and facades.json (the tile grid).
import bpy, bmesh, json, math, os, sys
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
W, H, PX, G, COLS = L['BAY'], L['STOREY'], L['PX'], L['GUTTER'], L['COLS']
WX0, WX1, WZ0, WZ1 = L['WINDOW']
TW, TH = round(W * PX), round(H * PX)
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

MATS, CLASS = {}, {}
def mat(name, hex_, cls=0.0, rough=0.8, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = srgb(hex_)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    MATS[name] = m
    CLASS[name] = cls

# Paint: near white, so the sim's tint is the building's colour; its trim a shade darker, tinted too.
mat('paint', 'ecebe6', 1.0, 0.9)
mat('paint_trim', 'c9c7c0', 1.0, 0.9)
mat('stain', '8f8a7e', 0.0, 0.95)        # monsoon streaks under the sills
mat('glass', '2a3842', 0.5, 0.15, 0.2)
mat('glass_tower', '587c93', 0.5, 0.1, 0.4)
mat('spandrel', '3e4952', 0.0, 0.4, 0.3)
mat('mullion', '9aa1a6', 0.0, 0.4, 0.7)
mat('room', '15161a', 0.5, 1.0)          # a room behind a window or an open door, dark by day
mat('frame_alu', 'b9bdbf', 0.0, 0.4, 0.7)
mat('frame_wood', '5b3a24', 0.0, 0.8)
mat('door_wood', '6e4526', 0.0, 0.8)
mat('door_green', '3f6b4d', 0.0, 0.7)
mat('grille', '2d3133', 0.0, 0.5, 0.6)
mat('rail_green', '3a5a48', 0.0, 0.6, 0.4)
mat('concrete', 'a19c92', 0.0, 0.95)
mat('ac', 'dedfd9', 0.0, 0.5)
mat('ac_fan', '3b3d3e', 0.0, 0.6)
mat('pipe', '77766f', 0.0, 0.6)
mat('tank_black', '1f2021', 0.0, 0.6)
mat('cloth_red', 'b3332d', 0.0, 0.9)
mat('cloth_blue', '3d63a8', 0.0, 0.9)
mat('cloth_yellow', 'd9ad2b', 0.0, 0.9)
mat('cloth_white', 'e6e2d8', 0.0, 0.9)
mat('cloth_green', '4d8a57', 0.0, 0.9)
mat('leaf', '4c7a35', 0.0, 0.9)
mat('pot', 'a5532e', 0.0, 0.9)
mat('shutter', '8d9192', 0.0, 0.5, 0.6)
mat('shutter_blue', '3e5d8f', 0.0, 0.5, 0.5)
mat('shutter_green', '4f7a5a', 0.0, 0.5, 0.5)
mat('shop_in', '2a2622', 0.5, 0.9)       # a shop's inside: lit at night
mat('shop_white', 'dad8d0', 0.5, 0.6)    # a chemist's white shelves
mat('goods_a', 'c7462f', 0.5, 0.8)
mat('goods_b', 'e0b13c', 0.5, 0.8)
mat('goods_c', '3f78b5', 0.5, 0.8)
mat('goods_d', '5d9a4c', 0.5, 0.8)
mat('goods_e', 'd9d4c4', 0.5, 0.8)
mat('awning', '2f6aa3', 0.0, 0.9)
mat('awning_red', 'a8322b', 0.0, 0.9)
mat('louvre', '6f7172', 0.0, 0.6, 0.5)
mat('sheet', 'a7aaa8', 0.0, 0.5, 0.6)

def box(x0, x1, y0, y1, z0, z1, m):
    me = bpy.data.meshes.new('b')
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co.x = x0 + (v.co.x + 0.5) * (x1 - x0)
        v.co.y = y0 + (v.co.y + 0.5) * (y1 - y0)
        v.co.z = z0 + (v.co.z + 0.5) * (z1 - z0)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new('b', me)
    o.data.materials.append(MATS[m])
    bpy.context.scene.collection.objects.link(o)
    return o

def cyl(x, y, z0, z1, r, m, axis='z'):
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=r, depth=abs(z1 - z0))
    o = bpy.context.object
    if axis == 'z':
        o.location = (x, y, (z0 + z1) / 2)
    else:  # along x, from z0 to z1 meaning x0..x1 at height y=y, z=x
        o.rotation_euler = (0, math.pi / 2, 0)
        o.location = ((z0 + z1) / 2, y, x)
    o.data.materials.append(MATS[m])
    return o

def blob(x, y, z, r, m):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=r, location=(x, y, z))
    bpy.context.object.data.materials.append(MATS[bpy.context.object and m])
    return bpy.context.object

T = L['WALL_T']
def wall(holes=(), m='paint', behind=True):
    """The bay's wall, its face at y 0, cut through where each hole (x0, x1, z0, z1) is; a dark room behind each, unless `behind` is off."""
    xs = sorted({0.0, W, *[h[0] for h in holes], *[h[1] for h in holes]})
    zs = sorted({0.0, H, *[h[2] for h in holes], *[h[3] for h in holes]})
    for i in range(len(xs) - 1):
        for k in range(len(zs) - 1):
            cx, cz = (xs[i] + xs[i + 1]) / 2, (zs[k] + zs[k + 1]) / 2
            if any(h[0] < cx < h[1] and h[2] < cz < h[3] for h in holes):
                continue
            box(xs[i], xs[i + 1], 0, T, zs[k], zs[k + 1], m)
    for h in holes if behind else ():  # what lies behind each opening
        box(h[0], h[1], T, T + 0.05, h[2], h[3], 'room')

def window(x0, x1, z0, z1, frame='frame_alu', panes=2, glass='glass', sill=True):
    """A window in a hole of the wall: glass set back, a frame and its sashes, a sill."""
    box(x0, x1, 0.1, 0.12, z0, z1, glass)
    f = 0.05
    for (a, b, c, d) in ((x0, x1, z0, z0 + f), (x0, x1, z1 - f, z1), (x0, x0 + f, z0, z1), (x1 - f, x1, z0, z1)):
        box(a, b, 0.06, 0.1, c, d, frame)
    for k in range(1, panes):
        x = x0 + (x1 - x0) * k / panes
        box(x - f / 2, x + f / 2, 0.06, 0.1, z0, z1, frame)
    if sill:
        box(x0 - 0.08, x1 + 0.08, -0.08, 0.02, z0 - 0.06, z0, 'paint_trim')
        box(x0 + 0.1, x0 + 0.35, -0.001, 0.0, z0 - 0.6, z0 - 0.06, 'stain')

def chajja(x0, x1, z, depth=0.5):
    """The concrete sunshade over a window."""
    box(x0 - 0.15, x1 + 0.15, -depth, 0.0, z, z + 0.08, 'paint_trim')

def grille_box(x0, x1, z0, z1, depth=0.35, m='grille'):
    """The steel box grille a Mumbai window wears, standing out of the wall."""
    y = -depth
    for k in range(int((x1 - x0) / 0.13) + 1):
        x = x0 + k * (x1 - x0) / int((x1 - x0) / 0.13)
        box(x - 0.012, x + 0.012, y - 0.012, y + 0.012, z0, z1, m)
    for z in (z0, (z0 + z1) / 2, z1):
        box(x0, x1, y - 0.015, y + 0.015, z - 0.015, z + 0.015, m)
    for x in (x0, x1):
        box(x - 0.015, x + 0.015, y, 0.0, z0 - 0.015, z0 + 0.015, m)
        box(x - 0.015, x + 0.015, y, 0.0, z1 - 0.015, z1 + 0.015, m)
    box(x0, x1, y, 0.0, z0 - 0.03, z0, m)          # its floor, a steel plate
    box(x0 - 0.02, x1 + 0.02, y - 0.02, 0.0, z1, z1 + 0.04, 'sheet')  # a sheet roof

def ac(x, z, side=1):
    """An outdoor AC unit on its bracket."""
    box(x, x + 0.8, -0.45, -0.1, z, z + 0.55, 'ac')
    cyl(x + (0.52 if side > 0 else 0.28), -0.451, z + 0.08, z + 0.47, 0.18, 'ac_fan')
    bpy.context.object.rotation_euler = (math.pi / 2, 0, 0)
    bpy.context.object.location = (x + (0.52 if side > 0 else 0.28), -0.455, z + 0.275)
    box(x + 0.05, x + 0.1, -0.45, 0.0, z - 0.06, z, 'grille')
    box(x + 0.7, x + 0.75, -0.45, 0.0, z - 0.06, z, 'grille')

def railing(x0, x1, y, z0, h=1.0, m='grille', bars=0.12):
    box(x0, x1, y - 0.03, y + 0.03, z0 + h - 0.04, z0 + h, m)
    box(x0, x1, y - 0.015, y + 0.015, z0 + 0.1, z0 + 0.13, m)
    n = max(1, int((x1 - x0) / bars))
    for k in range(n + 1):
        x = x0 + k * (x1 - x0) / n
        box(x - 0.012, x + 0.012, y - 0.012, y + 0.012, z0, z0 + h, m)

def clothes(x0, x1, y, z):
    """A line of washing."""
    box(x0, x1, y - 0.004, y + 0.004, z, z + 0.008, 'grille')
    cols = ['cloth_red', 'cloth_blue', 'cloth_yellow', 'cloth_white', 'cloth_green']
    x = x0 + 0.05
    k = int(x0 * 7) % 5
    while x < x1 - 0.25:
        w = 0.22 + 0.12 * ((k * 3) % 3)
        box(x, x + w, y - 0.01, y + 0.01, z - 0.45 - 0.1 * (k % 3), z, cols[k % 5])
        x += w + 0.06
        k += 1

def plants(x0, x1, y, z):
    x = x0 + 0.15
    while x < x1 - 0.1:
        box(x - 0.08, x + 0.08, y - 0.08, y + 0.08, z, z + 0.16, 'pot')
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.17, location=(x, y, z + 0.3))
        bpy.context.object.data.materials.append(MATS['leaf'])
        x += 0.42

def pipe(x, z0=0.0, z1=H):
    cyl(x, -0.08, z0, z1, 0.05, 'pipe')

def balcony(x0, x1, depth=1.0, m='grille', enclosed=False):
    """A slab out of the wall with a railing round it; behind it a door and a window."""
    box(x0, x1, -depth, 0.0, 0.0, 0.15, 'paint_trim')
    railing(x0, x1, -depth + 0.03, 0.15, 0.95, m)
    for x in (x0, x1):
        box(x - 0.03, x + 0.03, -depth, 0.0, 0.15, 1.1, m)
    if enclosed:
        grille_box(x0 + 0.02, x1 - 0.02, 1.1, H - 0.25, depth - 0.03)

# --- Upper-storey bays, per family -------------------------------------------------

def win_rect():
    return (W * WX0, W * WX1, H * WZ0, H * WZ1)

def chawl(v):
    # The common corridor along the front: a slab, a railing, behind it doors and small windows.
    d = 1.3
    if v < 6:
        dx0, dx1 = (0.35, 1.25) if v % 2 == 0 else (1.75, 2.65)
        wx0, wx1 = (1.75, 2.6) if v % 2 == 0 else (0.4, 1.25)
        wall([(dx0, dx1, 0.15, 2.3), (wx0, wx1, 1.0, 2.1)])
        box(dx0, dx1, 0.08, 0.12, 0.15, 2.3, 'door_wood' if v != 3 else 'door_green')
        if v in (1, 4):  # an open door, the room dark behind it
            bpy.data.objects[-1].hide_render = True if False else False
            box(dx0, dx0 + 0.12, -0.6, 0.1, 0.15, 2.3, 'door_wood')
            box(dx0 + 0.12, dx1, 0.1, 0.13, 0.15, 2.3, 'room')
        window(wx0, wx1, 1.0, 2.1, 'frame_wood', 2, sill=False)
        grille_box(wx0, wx1, 1.0, 2.1, 0.12)
        box(0, W, -d, 0.0, 0.0, 0.14, 'concrete')                      # the corridor's slab
        box(0, W, -d, -d + 0.12, 0.14, 0.95, 'paint_trim') if v == 5 else railing(0, W, -d + 0.03, 0.14, 0.95, 'rail_green' if v % 3 == 0 else 'grille')
        box(0, W, -d - 0.05, 0.0, H - 0.12, H, 'paint_trim')            # the slab of the corridor above
        if v in (0, 2, 4):
            clothes(0.2, W - 0.2, -d + 0.15, 2.4)
        if v == 3:
            plants(0.2, 1.4, -d + 0.25, 0.14)
        pipe(2.95)
    else:  # ground storey off the road: a passage in, or a plain wall with a door
        if v == 6:
            wall([(0.6, 2.4, 0.0, 2.6)])
            box(0.6, 2.4, 0.2, 0.25, 0.0, 2.6, 'room')
            box(0.45, 2.55, -0.25, 0.0, 2.6, 2.8, 'paint_trim')
        else:
            wall([(1.0, 1.9, 0.0, 2.2), (2.2, 2.8, 1.1, 1.9)])
            box(1.0, 1.9, 0.08, 0.12, 0.0, 2.2, 'door_wood')
            window(2.2, 2.8, 1.1, 1.9, 'frame_wood', 1, sill=False)
            grille_box(2.2, 2.8, 1.1, 1.9, 0.1)
        box(0, W, -0.02, 0.0, 0.0, 0.5, 'stain')

def lowrise(v):
    x0, x1, z0, z1 = win_rect()
    if v == 0:  # box grille and sunshade
        wall([(x0, x1, z0, z1)]); window(x0, x1, z0, z1); grille_box(x0 - 0.05, x1 + 0.05, z0, z1); chajja(x0, x1, z1 + 0.25)
    elif v == 1:  # plain window under a sunshade, a pipe down the wall
        wall([(x0, x1, z0, z1)]); window(x0, x1, z0, z1, 'frame_wood', 3); chajja(x0, x1, z1 + 0.05, 0.6); pipe(0.25)
    elif v == 2:  # a small bathroom window, the soil pipe beside it, an AC unit
        wall([(1.9, 2.5, 1.8, 2.4), (0.3, 1.5, z0, z1)]); window(1.9, 2.5, 1.8, 2.4, panes=1); window(0.3, 1.5, z0, z1, panes=2); pipe(2.75); ac(1.75, 0.55)
    elif v == 3:  # a balcony closed in with grille, washing inside
        wall([(0.4, 2.6, 0.15, 2.5)]); window(0.4, 2.6, 0.15, 2.5, 'frame_wood', 3, sill=False); balcony(0.1, 2.9, 0.9, enclosed=True); clothes(0.3, 2.7, -0.6, 2.6)
    elif v == 4:  # window with an AC unit under it
        wall([(x0, x1, z0, z1)]); window(x0, x1, z0, z1); chajja(x0, x1, z1 + 0.1); ac(x0 + 0.2, 0.25)
    else:  # plants in the grille
        wall([(x0, x1, z0, z1)]); window(x0, x1, z0, z1); grille_box(x0 - 0.05, x1 + 0.05, z0, z1, 0.4); plants(x0 + 0.05, x1 - 0.05, -0.2, z0); chajja(x0, x1, z1 + 0.25)
    if v == 6:
        pass

def lowrise_ground(v):
    if v == 6:  # a building's entrance: a gate and a step
        wall([(0.7, 2.3, 0.0, 2.5)]); box(0.7, 2.3, 0.2, 0.25, 0, 2.5, 'room'); railing(0.7, 2.3, 0.05, 0.0, 2.2, 'grille', 0.15); box(0.5, 2.5, -0.5, 0.0, 2.5, 2.62, 'paint_trim')
    else:  # a parking stilt: an open bay between columns
        box(0, 0.3, -0.1, T, 0, H, 'paint'); box(W - 0.3, W, -0.1, T, 0, H, 'paint'); box(0.3, W - 0.3, 0, T, H - 0.5, H, 'paint')
        box(0.3, W - 0.3, T, T + 0.05, 0, H - 0.5, 'room')
    box(0, W, -0.02, 0.0, 0.0, 0.4, 'stain')

def society(v):
    if v == 0:  # sliding window, its frame proud, a flower-bed ledge
        wall([(0.35, 2.65, 0.9, 2.4)]); window(0.35, 2.65, 0.9, 2.4, panes=3); box(0.2, 2.8, -0.5, 0.0, 0.75, 0.9, 'paint_trim'); plants(0.4, 2.6, -0.3, 0.9)
    elif v == 1:  # open balcony with a steel railing
        wall([(0.5, 1.5, 0.15, 2.4), (1.8, 2.7, 0.9, 2.3)]); window(0.5, 1.5, 0.15, 2.4, panes=2, sill=False); window(1.8, 2.7, 0.9, 2.3, panes=2); balcony(0.0, W, 1.1, 'frame_alu')
    elif v == 2:  # balcony with washing and an AC unit
        wall([(0.3, 2.7, 0.15, 2.4)]); window(0.3, 2.7, 0.15, 2.4, panes=4, sill=False); balcony(0.0, W, 1.0); clothes(0.2, 2.2, -0.75, 2.55); ac(2.05, 1.6)
    elif v == 3:  # two windows, an AC unit, a pipe
        wall([(0.3, 1.3, 0.9, 2.3), (1.7, 2.7, 0.9, 2.3)]); window(0.3, 1.3, 0.9, 2.3); window(1.7, 2.7, 0.9, 2.3); ac(1.1, 0.25); pipe(1.5)
    elif v == 4:  # a balcony enclosed in glass, as many are now
        wall([(0.15, 2.85, 0.15, 2.9)]); box(0.0, W, -0.8, 0.0, 0.0, 0.15, 'paint_trim'); box(0.0, W, -0.8, 0.0, 0.15, 0.95, 'paint_trim')
        box(0.05, W - 0.05, -0.76, -0.74, 0.95, 2.95, 'glass')
        for k in range(5):
            x = 0.05 + k * (W - 0.1) / 4
            box(x - 0.03, x + 0.03, -0.8, -0.7, 0.95, 2.95, 'frame_alu')
    else:  # a staircase's window: tall and narrow
        wall([(1.2, 1.8, 0.4, 2.9)]); window(1.2, 1.8, 0.4, 2.9, panes=1); grille_box(1.2, 1.8, 0.4, 2.9, 0.08); box(0.0, W, -0.05, 0.0, 0.0, 0.12, 'paint_trim')

def tower(v):
    # Curtain wall: glass between mullions, a spandrel band at each floor.
    g = 'glass_tower' if v not in (2, 5) else 'glass'
    box(0, W, 0.0, 0.05, 0, H, 'spandrel')
    box(0, W, -0.02, 0.0, 0.0, 0.7 if v != 4 else 0.3, 'spandrel')
    box(0, W, -0.01, 0.0, 0.7 if v != 4 else 0.3, H, g)
    n = 2 if v in (0, 2, 4) else 3
    for k in range(n + 1):
        x = W * k / n
        box(x - 0.04, x + 0.04, -0.12, 0.0, 0, H, 'mullion')
    box(0, W, -0.1, 0.0, 0.66 if v != 4 else 0.26, 0.72 if v != 4 else 0.32, 'mullion')
    if v == 3:  # a fin, a few floors of it
        box(W / 2 - 0.05, W / 2 + 0.05, -0.6, 0.0, 0, H, 'paint')
    if v == 5:  # a vertical strip of paint between glass
        box(0.0, 0.5, -0.03, 0.0, 0, H, 'paint')

def tower_ground(v):
    box(0, W, 0.0, 0.05, 0, H, 'spandrel')
    box(0.1, W - 0.1, -0.01, 0.0, 0.05, H - 0.4, 'glass_tower')
    for k in range(4):
        box(0.1 + k * (W - 0.2) / 3 - 0.04, 0.1 + k * (W - 0.2) / 3 + 0.04, -0.1, 0.0, 0, H - 0.4, 'mullion')
    box(0, W, -0.6, 0.0, H - 0.4, H, 'paint' if v == 6 else 'mullion')

def industrial(v):
    if v < 6:
        wall(m='paint')
        if v % 2 == 0:  # a band of louvres high up
            for k in range(5):
                box(0.3, W - 0.3, -0.06 - 0.02 * k, 0.0, 2.2 + k * 0.14, 2.28 + k * 0.14, 'louvre')
        if v in (1, 3):  # a steel sheet wall in place of paint
            for k in range(16):
                box(k * W / 16, k * W / 16 + W / 32, -0.03, 0.0, 0, H, 'sheet')
        if v == 4:
            pipe(0.3)
        box(0, W, -0.02, 0.0, 0, 0.35, 'stain')
    else:  # its ground storey: a roller shutter, or a plain wall
        if v == 6:
            wall([(0.3, 2.7, 0.0, 2.8)])
            for k in range(28):
                box(0.3, 2.7, 0.08 - (k % 2) * 0.02, 0.12, k * 0.1, k * 0.1 + 0.1, 'shutter')
        else:
            wall(m='paint')
        box(0, W, -0.02, 0.0, 0, 0.35, 'stain')

# --- Shop fronts --------------------------------------------------------------------

SIGN0 = L['SIGN_BAND'][0] * H
def shop(v):
    top = SIGN0 - 0.05
    wall([(0.12, W - 0.12, 0.0, top)], behind=False)
    box(0, W, -0.05, 0.0, SIGN0 - 0.05, H, 'paint')  # left plain: the sim's signboard goes here
    open_ = v in (0, 1, 3, 4, 6)
    if open_:
        inside = 'shop_white' if v == 4 else 'shop_in'
        box(0.12, W - 0.12, 0.9, 0.95, 0, top, inside)
        box(0.12, 0.17, T, 0.95, 0, top, inside)
        box(W - 0.17, W - 0.12, T, 0.95, 0, top, inside)
        # Shelves of goods on the back wall, a counter at the front.
        goods = ['goods_a', 'goods_b', 'goods_c', 'goods_d', 'goods_e']
        for s in range(4):
            z = 0.5 + s * 0.55
            box(0.2, W - 0.2, 0.6, 0.9, z, z + 0.04, 'shop_white' if v == 4 else 'frame_wood')
            x = 0.25
            k = s + v
            while x < W - 0.4:
                w = 0.15 + 0.1 * ((k * 7) % 3)
                box(x, x + w, 0.65, 0.88, z + 0.04, z + 0.04 + 0.2 + 0.1 * (k % 2), goods[k % 5])
                x += w + 0.04
                k += 1
        box(0.25, W - 0.25, 0.0, 0.45, 0, 0.9, 'frame_wood' if v != 4 else 'shop_white')
        # The shutter rolled up under the sign.
        box(0.12, W - 0.12, 0.02, 0.3, top - 0.3, top, 'shutter' if v != 3 else 'shutter_blue')
        if v in (1, 6):  # an awning out over the footpath, its flap hanging at the front
            a = 'awning' if v == 1 else 'awning_red'
            box(0.0, W, -1.2, 0.0, top - 0.05, top, a)
            box(0.0, W, -1.22, -1.18, top - 0.4, top, a)
        if v == 3:  # goods hung out front
            clothes(0.2, W - 0.2, -0.3, top - 0.2)
    elif v == 2 or v == 7:  # shutter down, closed
        m = 'shutter' if v == 2 else 'shutter_green'
        for k in range(int(top / 0.1)):
            box(0.12, W - 0.12, 0.05 - (k % 2) * 0.02, 0.1, k * 0.1, k * 0.1 + 0.1, m)
        box(1.4, 1.6, -0.02, 0.05, 0.05, 0.2, 'grille')
    else:  # v == 5: a glass shop front, as a newer shop has
        box(0.12, W - 0.12, 0.08, 0.1, 0.4, top, 'glass')
        box(0.12, W - 0.12, 0.9, 0.95, 0, top, 'shop_white')
        box(0.12, W - 0.12, 0.0, 0.1, 0.0, 0.4, 'paint_trim')
        for x in (0.12, 1.5, W - 0.12):
            box(x - 0.04, x + 0.04, 0.0, 0.1, 0.4, top, 'frame_alu')
    box(0, W, -0.02, 0.0, 0.0, 0.3, 'stain')

ROWS = {
    'chawl': [lambda v=v: chawl(v) for v in range(8)],
    'lowrise': [lambda v=v: lowrise(v) for v in range(6)] + [lambda: lowrise_ground(6), lambda: lowrise_ground(7)],
    'society': [lambda v=v: society(v) for v in range(6)] + [lambda: lowrise_ground(6), lambda: lowrise_ground(7)],
    'tower': [lambda v=v: tower(v) for v in range(6)] + [lambda: tower_ground(6), lambda: tower_ground(7)],
    'industrial': [lambda v=v: industrial(v) for v in range(8)],
    'shop': [lambda v=v: shop(v) for v in range(8)],
}

# --- Render each tile, in colour and as its mask, into the atlas ---------------------

scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 48
scene.cycles.use_denoising = False
scene.render.resolution_x, scene.render.resolution_y = TW, TH
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
try:
    scene.view_settings.view_transform = 'Standard'
except TypeError:
    pass
scene.world = bpy.data.worlds.new('sky')
scene.world.use_nodes = True
bg = next(n for n in scene.world.node_tree.nodes if n.type == 'BACKGROUND')
bg.inputs['Color'].default_value = (0.75, 0.78, 0.82, 1)
bg.inputs['Strength'].default_value = 1.25
VIEW = {}
for v in ('Standard', 'Raw'):
    try:
        scene.view_settings.view_transform = v
        VIEW[v] = v
    except TypeError:
        pass
def view(v):
    if v in VIEW:
        scene.view_settings.view_transform = v

cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
cam.data.type = 'ORTHO'
cam.data.sensor_fit = 'VERTICAL'
cam.data.ortho_scale = H
cam.location = (W / 2, -30, H / 2)
cam.rotation_euler = (math.pi / 2, 0, 0)
scene.collection.objects.link(cam)
scene.camera = cam

MASK = {}
for c in (0.0, 0.5, 1.0):
    m = bpy.data.materials.new(f'mask{c}')
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    e = nt.nodes.new('ShaderNodeEmission')
    e.inputs['Color'].default_value = (c, c, c, 1)
    o = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(e.outputs[0], o.inputs[0])
    MASK[c] = m

# The relief: the facing across and up (0.5 is square on), and the height out of the wall.
R0, R1 = L['RELIEF']
RELIEF = bpy.data.materials.new('relief')
RELIEF.use_nodes = True
nt = RELIEF.node_tree
for n in list(nt.nodes):
    nt.nodes.remove(n)
geo = nt.nodes.new('ShaderNodeNewGeometry')
sep_n = nt.nodes.new('ShaderNodeSeparateXYZ')
sep_p = nt.nodes.new('ShaderNodeSeparateXYZ')
nt.links.new(geo.outputs['Normal'], sep_n.inputs[0])
nt.links.new(geo.outputs['Position'], sep_p.inputs[0])
def lin(src, mul, add):
    m = nt.nodes.new('ShaderNodeMath')
    m.operation = 'MULTIPLY_ADD'
    m.use_clamp = True
    nt.links.new(src, m.inputs[0])
    m.inputs[1].default_value = mul
    m.inputs[2].default_value = add
    return m.outputs[0]
comb = nt.nodes.new('ShaderNodeCombineXYZ')
nt.links.new(lin(sep_n.outputs['X'], 0.5, 0.5), comb.inputs['X'])
nt.links.new(lin(sep_n.outputs['Z'], 0.5, 0.5), comb.inputs['Y'])
# Height out of the wall is -y.
nt.links.new(lin(sep_p.outputs['Y'], -1 / (R1 - R0), -R0 / (R1 - R0)), comb.inputs['Z'])
em = nt.nodes.new('ShaderNodeEmission')
nt.links.new(comb.outputs[0], em.inputs['Color'])
out_ = nt.nodes.new('ShaderNodeOutputMaterial')
nt.links.new(em.outputs[0], out_.inputs[0])

def render(path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = 'Non-Color'
    a = np.array(img.pixels[:], dtype=np.float32).reshape(TH, TW, 4)[::-1]  # top row first
    bpy.data.images.remove(img)
    return a

FLOOR = L['MASK_FLOOR']
ATLAS_W = COLS * (TW + 2 * G)
ATLAS_H = len(L['FAMILIES']) * (TH + 2 * G)
atlas = np.zeros((ATLAS_H, ATLAS_W, 4), dtype=np.float32)
relief = np.zeros((ATLAS_H, ATLAS_W, 4), dtype=np.float32)
tmp = os.path.join(OUT, '_tile.png')
laid = bpy.data.collections.new('tiles')
scene.collection.children.link(laid)
for r, fam in enumerate(L['FAMILIES']):
    for c, build in enumerate(ROWS[fam]):
        before = set(bpy.data.objects)
        build()
        objs = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
        view('Standard')
        colour = render(tmp)
        saved = [[s.material for s in o.material_slots] for o in objs]
        # Data, not a picture: no sky behind and no filter reaching past a pixel, so no tile's edge reads the sky's colour as a height.
        view('Raw')
        bg.inputs['Strength'].default_value = 0
        scene.cycles.filter_width = 0.01
        scene.cycles.samples = 4
        for o in objs:
            for s in o.material_slots:
                s.material = MASK[CLASS.get(s.material.name, 0.0)]
        mask = render(tmp)
        for o in objs:
            for s in o.material_slots:
                s.material = RELIEF
        rel = render(tmp)
        scene.cycles.samples = 48
        scene.cycles.filter_width = 1.5
        bg.inputs['Strength'].default_value = 1.25
        for o, ms in zip(objs, saved):
            for s, m in zip(o.material_slots, ms):
                s.material = m
        # Never quite clear: a browser may drop the colour under a clear pixel.
        tile = np.dstack([colour[:, :, :3], FLOOR + (1 - FLOOR) * mask[:, :, 0]])
        tile = np.pad(tile, ((G, G), (G, G), (0, 0)), mode='edge')
        y0, x0 = r * (TH + 2 * G), c * (TW + 2 * G)
        atlas[y0:y0 + TH + 2 * G, x0:x0 + TW + 2 * G] = tile
        rel[:, :, 3] = 1
        relief[y0:y0 + TH + 2 * G, x0:x0 + TW + 2 * G] = np.pad(rel, ((G, G), (G, G), (0, 0)), mode='edge')
        # Lay the tile out in kit.blend, out of the way of the next one's render.
        for o in objs:
            for col in o.users_collection:
                col.objects.unlink(o)
            laid.objects.link(o)
            o.location.x += c * (W + 0.6)
            o.location.z -= r * (H + 0.8)
            o.hide_render = True
        print('TILE', fam, c)
os.remove(tmp)

def save(arr, path):
    img = bpy.data.images.new('atlas', ATLAS_W, ATLAS_H, alpha=True)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels[:] = arr[::-1].ravel()
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)

save(atlas, os.path.join(SIM, 'facades.png'))
save(relief, os.path.join(SIM, 'relief.png'))
preview = atlas.copy()
preview[:, :, 3] = 1
save(preview, os.path.join(OUT, 'atlas.png'))
json.dump({
    '_': 'Written by pnpm bake:facades (scripts/facades/kit.py). The façade atlas: a row per family, COLS tiles each, every tile TW x TH px inside a GUTTER of its own edge; tile (row r, col c) starts at x c*(TW+2G)+G, y r*(TH+2G)+G from the top left. relief.png: the same grid, R and G the surface facing across and up (0.5 square on), B its height out of the wall, relief[0] to relief[1] metres. the alpha of facades.png: MASK_FLOOR + (1 - MASK_FLOOR) * mask, the mask paint 1 (tinted by the building), glass 0.5 (lit at night), anything else 0.',
    'families': L['FAMILIES'], 'cols': COLS, 'tileW': TW, 'tileH': TH, 'gutter': G, 'width': ATLAS_W, 'height': ATLAS_H,
    'bay': W, 'storey': H, 'maskFloor': FLOOR, 'relief': [R0, R1], 'upper': 6, 'signBand': L['SIGN_BAND'], 'window': L['WINDOW'],
}, open(os.path.join(SIM, 'facades.json'), 'w'), indent=1)
for o in bpy.data.objects:
    o.hide_render = False
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
print('ATLAS', ATLAS_W, ATLAS_H)
