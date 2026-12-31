# Our own station equipment kit (#129), built in Blender from the measurements
# in layout.json: what stands at a Western line Station's entrances and on its
# platforms, read off reference footage. No drawing or model is copied; every
# name on a stall is made up (faces.ts).
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir> [piece ...]
#
# Every piece is built in its own frame: Blender x across (the side it faces is
# +x), y along, z up from the floor it stands on. glTF turns it Y-up: three.js
# (x, y, z) = Blender (x, z, -y).
#
# Pieces (one .glb each, one object per material):
#   handcart-banana, handcart-fruit, handcart-snack
#                      a hawker's handcart, its front (+x) to the customers: a
#                      tray on four spoked wheels under a cloth (hk_cloth),
#                      heaped with bananas or fruit, or a snack box under an
#                      umbrella (hk_tarp); the sim paints both per cart
#   hawker-spread      baskets of fruit and a crate on a cloth on the pavement
#   hawker-stall       a table under a tarp (hk_tarp) on bamboo poles
#   booking-office     the room at an entrance, its ticket windows facing +x under
#                      a canopy slab, its board along the top (office_face)
#   atvm               a ticket vending machine facing +x
#   entrance-indicator the train indicator on two posts, both ways (entrance_face)
#   stall-snack, stall-chai, stall-juice, stall-book  a platform stall open to +x,
#                      its board on top both ways (stall_face: the sim picks a name
#                      of the stall's kind, faces.ts, and paints its body st_stall)
#   osop               a One Station One Product kiosk open to +x, its banner a
#                      product per Station (osop_face), its sides osop_side
#   stall-canteen      a big canteen stall open to +x behind its counter, its
#                      signboard a made-up contractor (canteen_face), its price list (canteen_price)
#   water-cooler       a drinking water cooler, its taps on +x
#   dustbin            a pair of bins on a post
#   shelter            a short roof on a row of posts over a bench, beyond a platform's roof
import bpy, bmesh, json, math, os, sys
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)

# ---------------------------------------------------------------- materials

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

MATS = {}
def mat(name, hex_, rough=0.7, metal=0.0, emit=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
        m.surface_render_method = 'BLENDED'
    b.inputs['Base Color'].default_value = srgb(hex_)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = srgb(hex_)
        b.inputs['Emission Strength'].default_value = emit
    MATS[name] = m
    return m

O, A, E, S, C, B, H = L['OFFICE'], L['ATVM'], L['ENTRANCE'], L['STALL'], L['COOLER'], L['DUSTBIN'], L['SHELTER']
mat('st_wall', O['WALL'], 0.85)
mat('st_dado', O['DADO_COLOUR'], 0.8)
mat('st_slab', 'b9b5ad', 0.9)
mat('st_grille', '2a2d30', 0.5, 0.5)
mat('st_dark', '17191b', 0.8)
mat('st_glass', '3a4a52', 0.15, 0.2)
mat('st_grime', '5a3a32', 0.95)
mat('st_plate', 'f2efe6', 0.6)
mat('st_door', '5c6a72', 0.5, 0.3)
mat('tube', 'f4f6f8', 0.3)              # the stalls' tube lights: the platform kit's material, lit after dark
mat('st_tray', 'c9ccce', 0.3, 0.6)
mat('st_food', 'd99a2b', 0.8)           # fried snacks, golden
mat('st_fridge', 'e8e6e1', 0.4)
mat('st_jar', 'c4d2d4', 0.15)
mat('st_crate', '4a7fbf', 0.7)          # plastic fruit crates
mat('st_orange', 'f08a1c', 0.6)
mat('st_lime', '7cb83a', 0.6)
mat('st_banana', 'e6c22e', 0.6)
mat('st_juice', 'f2a030', 0.3)
mat('st_lime_juice', 'c9d84a', 0.3)
mat('st_mag', 'e4e0d4', 0.6)
mat('st_paper', 'cfcac0', 0.8)
mat('st_walnut', '5e3a24', 0.55)        # the kiosk's walnut laminate
mat('st_walnut_light', '8a5a36', 0.55)
mat('st_acp', 'dedcd6', 0.5, 0.3)       # aluminium composite panel
mat('st_brass', 'b08d3c', 0.35, 0.8)
mat('st_led', 'ffd9a0', 0.5, 0.0, 2.0)  # the showcase's warm LED strip
mat('st_case', 'd6e6ea', 0.05, 0.0, 0.0, 0.28)   # clear polycarbonate
mat('st_blind', '4a4c50', 0.8)
mat('st_craft_pink', 'd63a78', 0.7)
mat('st_craft_teal', '1f8a86', 0.7)
mat('st_craft_ochre', 'c98a24', 0.7)
mat('st_slat_a', '7a4630', 0.6)        # fluted laminate: two tones in strips
mat('st_slat_b', '5c3322', 0.6)
mat('st_shelf_white', 'eceae4', 0.5)
mat('st_fridge_red', 'b8201e', 0.45)
mat('st_dispense', 'f07a1c', 0.2, 0.0, 0.0, 0.75)   # juice in the dispensers' tanks
mat('st_jar_green', '2e8a5e', 0.3)
mat('canteen_face', 'ecebe6', 0.6)      # canteen.png, a contractor per stall
mat('canteen_price', 'f2d21c', 0.6)     # canteen-price.png
mat('osop_face', 'efe6da', 0.6)         # osop.png, a product per Station
mat('osop_side', '7a3b22', 0.6)         # osop-side.png: the banner over the Warli panel
mat('st_steel', 'b8bcc0', 0.3, 0.8)
mat('st_frame', '2b2d30', 0.5, 0.4)
mat('st_atvm', 'eef0f2', 0.4)
mat('st_atvm_blue', '1f4fa0', 0.45)
mat('st_screen', '0e2a4a', 0.2, 0.0, 0.6)
mat('st_stall', S['BODY'], 0.6, 0.3)
mat('st_awning', 'c8261e', 0.7)
mat('st_pack_a', 'e8b020', 0.6)
mat('st_pack_b', 'd2402a', 0.6)
mat('st_pack_c', '2f78c4', 0.6)
mat('st_tile', 'c9c2b4', 0.6)
mat('st_tile_blue', '9ab8cc', 0.4)
mat('st_bin_wet', '2e8a3e', 0.6)
mat('st_bin_dry', '2a62b8', 0.6)
mat('st_roof', '8f969a', 0.55, 0.3)
mat('office_face', '1f4fa0', 0.5)       # painted by the sim from office.png
mat('entrance_face', '0b0c0d', 0.5)     # entrance.png, idle
mat('stall_face', 'c8261e', 0.5)        # a tile of stalls.png per stall
K = L['BACK']
HK = L['HAWKER']
mat('bk_steel', K['RAILING']['STEEL'], 0.55, 0.4)
mat('bk_kerb', 'a8a39a', 0.9)
mat('bk_panel', K['RAILING']['COLOURS'][0], 0.6, 0.2)
mat('bk_panel_blue', K['RAILING']['COLOURS'][1], 0.6, 0.2)
mat('bk_tin', K['SHEET']['COLOUR'], 0.5, 0.5)
mat('bk_rust', K['SHEET']['RUST'], 0.85, 0.2)
mat('hk_tarp', HK['COLOURS']['TARP'], 0.55)
mat('hk_cloth', HK['COLOURS']['CLOTH'], 0.85)
mat('hk_bamboo', HK['COLOURS']['BAMBOO'], 0.7)
mat('hk_wood', HK['COLOURS']['WOOD'], 0.8)
mat('hk_steel', HK['COLOURS']['STEEL'], 0.5, 0.5)
mat('hk_basket', HK['COLOURS']['BASKET'], 0.9)
mat('hk_apple', HK['COLOURS']['APPLE'], 0.5)
FACES = ('office_face', 'entrance_face', 'stall_face', 'st_roof', 'st_awning', 'osop_face', 'osop_side', 'canteen_face', 'canteen_price', 'bk_tin', 'bk_rust', 'hk_tarp')

# ---------------------------------------------------------------- geometry

class Build:
    """Geometry of one piece, one bmesh per material."""
    def __init__(self):
        self.bm = {}

    def get(self, m):
        if m not in self.bm:
            self.bm[m] = bmesh.new()
        return self.bm[m]

    def box(self, m, lo, hi):
        bm = self.get(m)
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        v = [bm.verts.new(p) for p in [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                                        (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]]
        for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
            bm.faces.new([v[i] for i in f])

    def cylinder(self, m, x, y, z0, z1, r, seg=14):
        bm = self.get(m)
        ring = lambda z: [bm.verts.new((x + r * math.cos(t), y + r * math.sin(t), z)) for t in (2 * math.pi * k / seg for k in range(seg))]
        r0, r1 = ring(z0), ring(z1)
        bm.faces.new(r0[::-1]); bm.faces.new(r1)
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def cylinder_x(self, m, x, y, z, r, depth=0.004, seg=12):
        bm = self.get(m)
        ring = lambda xx: [bm.verts.new((xx, y + r * math.cos(t), z + r * math.sin(t))) for t in (2 * math.pi * k / seg for k in range(seg))]
        r0, r1 = ring(x), ring(x + depth)
        bm.faces.new(r0[::-1]); bm.faces.new(r1)
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    def sphere(self, m, c, r, seg=6, rings=4):
        bmesh.ops.create_uvsphere(self.get(m), u_segments=seg, v_segments=rings, radius=r, matrix=Matrix.Translation(c))

    def cylinder_y(self, m, x, y0, y1, z, r, seg=10):
        bm = self.get(m)
        ring = lambda y: [bm.verts.new((x + r * math.cos(t), y, z + r * math.sin(t))) for t in (2 * math.pi * k / seg for k in range(seg))]
        r0, r1 = ring(y0), ring(y1)
        bm.faces.new(r0); bm.faces.new(r1[::-1])
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((r0[j], r0[i], r1[i], r1[j]))

    def quad(self, m, corners, uvs=None):
        bm = self.get(m)
        f = bm.faces.new([bm.verts.new(c) for c in corners])
        if uvs:
            uv = bm.loops.layers.uv.verify()
            for loop, t in zip(f.loops, uvs):
                loop[uv].uv = t

    def sign(self, m, x, y0, y1, z0, z1):
        """A face both ways at x, each read the right way round."""
        self.quad(m, [(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)], [(0, 0), (1, 0), (1, 1), (0, 1)])
        self.quad(m, [(-x, y1, z0), (-x, y0, z0), (-x, y0, z1), (-x, y1, z1)], [(0, 0), (1, 0), (1, 1), (0, 1)])

    def write(self, name):
        objs = []
        for m, bm in self.bm.items():
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            if m not in FACES:
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            me = bpy.data.meshes.new(f'{name}:{m}')
            bm.to_mesh(me)
            bm.free()
            me.materials.append(MATS[m])
            o = bpy.data.objects.new(f'{name}:{m}', me)
            bpy.context.scene.collection.objects.link(o)
            objs.append(o)
        return objs

# ---------------------------------------------------------------- pieces

def booking_office():
    b = Build()
    l, d, h = O['L'] / 2, O['D'] / 2, O['H']
    b.box('st_dado', (-d, -l, -O['BURY']), (d, l, O['DADO']))
    b.box('st_wall', (-d, -l, O['DADO']), (d, l, h))
    # The dirt splashed up the dado's foot, all round.
    g = O['GRIME']
    b.box('st_grime', (-d - 0.004, -l - 0.004, 0), (d + 0.004, l + 0.004, g))
    # The ticket windows along its front: glazed in a steel frame, a round hole to
    # speak through, a steel counter under each and its number on a plate above.
    n, ww, wh, sill = O['WINDOWS'], O['WINDOW_W'], O['WINDOW_H'], O['SILL']
    f = 0.04
    for k in range(n):
        y = -l + (k + 0.5) * 2 * l / n
        b.box('st_frame', (d - 0.005, y - ww / 2 - f, sill - f), (d + 0.03, y + ww / 2 + f, sill + wh + f))
        b.box('st_glass', (d + 0.02, y - ww / 2, sill), (d + 0.035, y + ww / 2, sill + wh))
        b.box('st_frame', (d + 0.02, y - 0.012, sill), (d + 0.04, y + 0.012, sill + wh))
        b.cylinder_x('st_dark', d + 0.036, y + ww / 4, sill + 0.28, 0.055)
        b.box('st_steel', (d, y - ww / 2 - 0.06, sill - 0.06), (d + 0.32, y + ww / 2 + 0.06, sill - 0.02))
        b.box('st_dark', (d + 0.03, y - 0.12, sill - 0.025), (d + 0.18, y + 0.12, sill - 0.015))   # the money tray
        b.box('st_plate', (d, y - 0.13, sill + wh + 0.1), (d + 0.02, y + 0.13, sill + wh + 0.3))
        b.box('st_dark', (d + 0.02, y - 0.03, sill + wh + 0.14), (d + 0.025, y + 0.03, sill + wh + 0.26))
    # Steel queue rails out from the wall between the windows, under the canopy.
    q = O['QUEUE']
    for k in range(n + 1):
        y = -l + k * 2 * l / n
        if k in (0, n):
            y += 0.15 if k == 0 else -0.15
        for x in (d + 0.1, d + q):
            b.cylinder('st_steel', x, y, 0, 1.0, 0.025, 8)
        for z in (0.5, 0.98):
            b.box('st_steel', (d, y - 0.02, z - 0.02), (d + q, y + 0.02, z + 0.02))
    # A steel door in its frame at one end.
    b.box('st_frame', (-0.55, -l - 0.03, 0), (0.55, -l + 0.005, 2.2))
    b.box('st_door', (-0.48, -l - 0.04, 0), (0.48, -l - 0.02, 2.13))
    b.box('st_steel', (0.3, -l - 0.07, 1.0), (0.4, -l - 0.04, 1.04))
    # The roof slab, on over the windows as a canopy, a parapet round its top; the
    # board on the canopy's front edge, where the queue sees it.
    t = 0.15
    b.box('st_slab', (-d - t, -l - t, h), (d + O['OVER'], l + t, h + t))
    p = O['PARAPET']
    for lo, hi in (((-d - t, -l - t), (-d, l + t)), ((d - t, -l - t), (d, l + t)),
                   ((-d - t, -l - t), (d, -l)), ((-d - t, l), (d, l + t))):
        b.box('st_slab', (lo[0], lo[1], h + t), (hi[0], hi[1], h + t + p))
    x, sh = d + O['OVER'], O['SIGN_H']
    b.box('st_frame', (x - 0.06, -l - t, h - sh - 0.04), (x, l + t, h))
    b.quad('office_face', [(x + 0.002, -l + 0.05, h - sh), (x + 0.002, l - 0.05, h - sh), (x + 0.002, l - 0.05, h - 0.02), (x + 0.002, -l + 0.05, h - 0.02)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    return b

def atvm():
    """A ticket vending machine facing +x: a white cabinet on a dark plinth, a blue
    front, a lit header band, the touch screen tilted back in its hood, a card
    reader, a coin slot, the smart-card pad, a QR plate, the ticket tray."""
    b = Build()
    w, d, h = A['W'] / 2, A['D'] / 2, A['H']
    b.box('st_frame', (-d + 0.02, -w + 0.02, 0), (d - 0.02, w - 0.02, 0.08))
    b.box('st_atvm', (-d, -w, 0.08), (d, w, h))
    b.box('st_atvm_blue', (d, -w + 0.03, 0.12), (d + 0.02, w - 0.03, h - 0.24))
    # The header band over the front, lit, a white stripe through it.
    b.box('st_atvm_blue', (d - 0.02, -w, h - 0.22), (d + 0.05, w, h))
    b.box('st_screen', (d + 0.05, -w + 0.04, h - 0.16), (d + 0.052, w - 0.04, h - 0.06))
    b.box('st_atvm', (-d - 0.01, -w - 0.01, h), (d + 0.05, w + 0.01, h + 0.03))
    # The screen in its hood, tilted back.
    s = A['SCREEN'] / 2
    z0, z1 = 1.05, 1.05 + A['SCREEN'] * 0.85
    b.box('st_atvm', (d, -s - 0.05, z1), (d + 0.18, s + 0.05, z1 + 0.04))
    for y in (-s - 0.05, s + 0.02):
        b.box('st_atvm', (d, y, z0), (d + 0.18, y + 0.03, z1 + 0.04))
    b.quad('st_screen', [(d + 0.15, -s, z0), (d + 0.15, s, z0), (d + 0.03, s, z1), (d + 0.03, -s, z1)])
    # A shelf under the screen: the smart-card pad, the card reader, the coin slot, a QR plate.
    b.box('st_atvm', (d, -w + 0.04, 0.96), (d + 0.2, w - 0.04, 1.0))
    b.box('st_screen', (d + 0.06, -0.24, 1.0), (d + 0.16, -0.12, 1.006))
    b.box('st_dark', (d + 0.02, 0.1, 0.86), (d + 0.06, 0.24, 0.94))
    b.box('st_lime', (d + 0.06, 0.12, 0.92), (d + 0.062, 0.14, 0.93))
    b.box('st_dark', (d + 0.02, -0.05, 0.88), (d + 0.03, 0.03, 0.9))
    b.box('st_plate', (d + 0.02, -0.28, 0.6), (d + 0.025, -0.1, 0.78))
    b.box('st_dark', (d + 0.025, -0.26, 0.62), (d + 0.027, -0.12, 0.76))
    # The ticket tray, a dark mouth with a lip.
    b.box('st_dark', (d + 0.02, -0.15, 0.42), (d + 0.12, 0.15, 0.52))
    b.box('st_atvm', (d + 0.02, -0.17, 0.4), (d + 0.14, 0.17, 0.42))
    return b

def entrance_indicator():
    b = Build()
    w, h, z0, po = E['W'] / 2, E['H'], E['BOTTOM'], E['POST']
    for y in (-w + 0.25, w - 0.25):
        b.box('st_frame', (-po / 2, y - po / 2, 0), (po / 2, y + po / 2, z0 + h + 0.05))
    b.box('st_frame', (-0.08, -w - 0.06, z0 - 0.06), (0.08, w + 0.06, z0 + h + 0.06))
    b.sign('entrance_face', 0.086, -w, w, z0, z0 + h)
    return b

def stall(kind):
    """A platform stall open to +x: a steel frame with painted panels (st_stall, which
    the sim paints per stall), its counter across the front, the shutter rolled up in
    its box between guides, a tube light inside, an awning on rods; what it sells
    inside and on the counter; its board on top, both ways."""
    b = Build()
    l, d, h, c = S['L'] / 2, S['D'] / 2, S['H'], S['COUNTER']
    t, post, kick = 0.03, 0.05, 0.22
    # The frame: corner posts and a top rail all round.
    for x in (-d, d - post):
        for y in (-l, l - post):
            b.box('st_frame', (x, y, 0), (x + post, y + post, h))
    b.box('st_frame', (-d, -l, h - 0.08), (d, l, h))
    # Panels between the posts: back, ends, under the counter; a dark kick plate at
    # their foot and a steel rail at mid height on the ends and back.
    b.box('st_stall', (-d + 0.005, -l + post, kick), (-d + t, l - post, h - 0.08))
    for y in (-l + 0.005, l - t):
        b.box('st_stall', (-d + post, y, kick), (d - post, y + t - 0.005, h - 0.08))
    b.box('st_stall', (d - t, -l + post, kick), (d - 0.005, l - post, c - 0.05))
    b.box('st_frame', (-d, -l, 0), (d, l, kick))
    b.box('st_steel', (-d - 0.006, -l + post, 1.15), (-d + 0.002, l - post, 1.19))
    for y in (-l - 0.006, l - 0.002):
        b.box('st_steel', (-d + post, y, 1.15), (d - post, y + 0.008, 1.19))
    b.box('st_stall', (-d, -l, h - t), (d, l, h - 0.08 + t))   # the ceiling
    # The roof, a little over all round.
    b.box('st_frame', (-d - 0.06, -l - 0.06, h), (d + 0.08, l + 0.06, h + 0.04))
    # The counter: a steel top out past the front, its edge turned down.
    b.box('st_steel', (d - 0.35, -l, c - 0.05), (d + 0.12, l, c))
    b.box('st_steel', (d + 0.1, -l, c - 0.09), (d + 0.12, l, c - 0.05))
    # The shutter rolled up in its box, down guides on the front posts.
    b.box('st_frame', (d - 0.22, -l + post, h - 0.32), (d, l - post, h - 0.08))
    for k in range(5):
        z = h - 0.3 + k * 0.045
        b.box('st_steel', (d + 0.001, -l + post, z), (d + 0.004, l - post, z + 0.012))
    for y in (-l + post, l - post - 0.03):
        b.box('st_steel', (d - 0.04, y, c), (d - 0.005, y + 0.03, h - 0.32))
    # A tube light under the ceiling at the front (the sim lights the tube material after dark).
    b.box('tube', (d - 0.45, -l + 0.3, h - 0.13), (d - 0.41, l - 0.3, h - 0.1))
    # The awning, sloping out over the counter on two rods, a valance along its edge.
    aw = S['AWNING']
    q = [(d, -l - 0.05, h - 0.06), (d, l + 0.05, h - 0.06), (d + aw, l + 0.05, h - 0.38), (d + aw, -l - 0.05, h - 0.38)]
    b.quad('st_awning', q)
    b.quad('st_awning', q[::-1])
    b.box('st_awning', (d + aw - 0.005, -l - 0.05, h - 0.52), (d + aw + 0.005, l + 0.05, h - 0.38))
    for y in (-l + 0.1, l - 0.1):
        b.box('st_frame', (d, y - 0.01, h - 0.62), (d + aw, y + 0.01, h - 0.6))
    # Inside: shelves along the back.
    shelf = lambda z, depth: b.box('st_steel', (-d + t, -l + post, z - 0.02), (-d + depth, l - post, z))
    if kind == 'snack':
        # An open display case on the counter: steel edges round trays of food.
        x0, x1, y0, y1, zt = d - 0.33, d - 0.03, -l + 0.15, 0.25, c + 0.32
        for x in (x0, x1 - 0.02):
            for y in (y0, y1 - 0.02):
                b.box('st_steel', (x, y, c), (x + 0.02, y + 0.02, zt))
        b.box('st_steel', (x0, y0, zt - 0.01), (x1, y1, zt))
        for z in (c + 0.02, c + 0.17):
            b.box('st_tray', (x0 + 0.02, y0 + 0.02, z), (x1 - 0.02, y1 - 0.02, z + 0.015))
            for j in range(6):
                for i in range(2):
                    b.sphere('st_food', (x0 + 0.08 + i * 0.14, y0 + 0.08 + j * 0.13, z + 0.04), 0.045)
        # The fryer's kadai on a stove at the back, at one end.
        b.box('st_frame', (-d + t, l - 0.75, 0.75), (-d + 0.55, l - post, 0.85))
        b.cylinder('st_dark', -d + 0.3, l - 0.4, 0.85, 0.95, 0.24, 12)
        # A drinks fridge in the other back corner: glass door, bottles behind it.
        fx, fy = -d + t, -l + post
        b.box('st_fridge', (fx, fy, 0), (fx + 0.6, fy + 0.6, 1.75))
        b.box('st_glass', (fx + 0.6, fy + 0.05, 0.15), (fx + 0.61, fy + 0.55, 1.55))
        for z in (0.3, 0.65, 1.0, 1.35):
            for j in range(4):
                b.box(('st_pack_b', 'st_pack_c', 'st_pack_a')[j % 3], (fx + 0.5, fy + 0.08 + j * 0.12, z), (fx + 0.6, fy + 0.15 + j * 0.12, z + 0.22))
        b.box('st_fridge', (fx + 0.62, fy + 0.5, 0.7), (fx + 0.64, fy + 0.53, 1.1))   # the handle
        # Packets on the shelves between, and strips of them hung along the front.
        for k, z in enumerate((1.25, 1.65)):
            shelf(z, 0.38)
            for j in range(5):
                y = -l + 0.75 + j * 0.2
                b.box(('st_pack_a', 'st_pack_b', 'st_pack_c')[(j + k) % 3], (-d + t + 0.04, y, z), (-d + 0.34, y + 0.16, z + 0.24 - 0.04 * ((j + k) % 3)))
        for j in range(8):
            y = -l + 0.2 + j * (2 * l - 0.4) / 7
            b.box(('st_pack_b', 'st_pack_a')[j % 2], (d - 0.27, y - 0.06, h - 0.8), (d - 0.25, y + 0.06, h - 0.36))
    elif kind == 'chai':
        # Two urns on the counter, glasses in a tray beside them, jars of biscuits.
        for y in (-l + 0.3, -l + 0.72):
            b.cylinder('st_steel', d - 0.17, y, c, c + 0.5, 0.15)
            b.cylinder('st_steel', d - 0.17, y, c + 0.5, c + 0.56, 0.07)
            b.box('st_frame', (d - 0.03, y - 0.015, c + 0.1), (d + 0.03, y + 0.015, c + 0.13))   # the tap
        b.box('st_steel', (d - 0.3, 0.0, c), (d - 0.04, 0.4, c + 0.02))
        for i in range(2):
            for j in range(4):
                b.cylinder('st_tile', d - 0.24 + i * 0.12, 0.06 + j * 0.095, c + 0.02, c + 0.11, 0.035, 8)
        for j, m in enumerate(('st_pack_a', 'st_pack_b', 'st_pack_a', 'st_pack_c')):
            y = 0.55 + j * 0.15
            b.cylinder('st_jar', d - 0.17, y, c, c + 0.24, 0.065, 10)
            b.cylinder(m, d - 0.17, y, c + 0.24, c + 0.28, 0.07, 10)
        # The stove and a kettle at the back; packets of biscuits on the shelves.
        b.box('st_frame', (-d + t, -l + 0.4, 0.75), (-d + 0.5, l - 0.4, 0.85))
        b.cylinder('st_steel', -d + 0.25, -0.2, 0.85, 1.12, 0.14, 12)
        b.cylinder('st_dark', -d + 0.25, 0.3, 0.85, 0.9, 0.12, 12)
        for k, z in enumerate((1.4, 1.8)):
            shelf(z, 0.35)
            for j in range(7):
                y = -l + post + 0.1 + j * (2 * l - 0.3) / 7
                b.box(('st_pack_c', 'st_pack_a', 'st_pack_b')[(j + k) % 3], (-d + t + 0.04, y, z), (-d + 0.3, y + 0.16, z + 0.2))
    elif kind == 'juice':
        # Crates of fruit stacked on the counter, the juicer and glasses beside them.
        for j, (m, r) in enumerate((('st_orange', 0.04), ('st_lime', 0.03), ('st_orange', 0.04), ('st_pack_a', 0.045))):
            y = -l + 0.12 + j * 0.34
            b.box('st_crate', (d - 0.33, y, c), (d - 0.03, y + 0.3, c + 0.12))
            for i in range(3):
                for k in range(3):
                    b.sphere(m, (d - 0.28 + i * 0.1, y + 0.05 + k * 0.1, c + 0.12 + r * 0.6), r)
        b.cylinder('st_steel', d - 0.18, l - 0.45, c, c + 0.18, 0.1, 12)
        b.cylinder('st_glass', d - 0.18, l - 0.45, c + 0.18, c + 0.42, 0.08, 12)
        for j in range(4):
            b.cylinder(('st_juice', 'st_lime_juice')[j % 2], d - 0.24 + (j % 2) * 0.1, l - 0.22 - (j // 2) * 0.08 - 0.3, c, c + 0.12, 0.03, 8)
        # A fridge at the back, bananas hung in bunches along the front.
        fx, fy = -d + t, l - post - 0.6
        b.box('st_fridge', (fx, fy, 0), (fx + 0.6, fy + 0.6, 1.75))
        b.box('st_glass', (fx + 0.6, fy + 0.05, 0.15), (fx + 0.61, fy + 0.55, 1.55))
        for z in (0.35, 0.75, 1.15):
            b.box('st_orange', (fx + 0.45, fy + 0.08, z), (fx + 0.6, fy + 0.52, z + 0.2))
        for j in range(4):
            y = -l + 0.3 + j * 0.42
            b.box('st_frame', (d - 0.27, y - 0.005, h - 0.62), (d - 0.26, y + 0.005, h - 0.32))
            b.box('st_banana', (d - 0.32, y - 0.09, h - 0.85), (d - 0.2, y + 0.09, h - 0.62))
        for k, z in enumerate((1.35, 1.75)):
            shelf(z, 0.32)
            for j in range(6):
                b.cylinder(('st_pack_a', 'st_orange', 'st_lime')[(j + k) % 3], -d + 0.18, -l + 0.4 + j * 0.27, z, z + 0.22, 0.06, 8)
    else:  # book
        # Magazines hung across the top of the opening, papers stacked on the counter,
        # books on shelves behind.
        mags = ('st_pack_b', 'st_pack_c', 'st_pack_a', 'st_mag', 'st_atvm_blue', 'st_bin_wet')
        for r, z in enumerate((h - 0.72, h - 1.02)):
            b.box('st_frame', (d - 0.06, -l + post, z + 0.27), (d - 0.05, l - post, z + 0.28))
            for j in range(9):
                y = -l + 0.12 + j * 0.245
                b.box(mags[(j * 5 + r * 2) % 6], (d - 0.06, y, z), (d - 0.045, y + 0.21, z + 0.27))
        for j in range(4):
            y = -l + 0.15 + j * 0.55
            for k in range(4):
                b.box('st_paper' if k % 2 else 'st_plate', (d - 0.32, y, c + k * 0.03), (d - 0.04, y + 0.42, c + (k + 1) * 0.03))
        for k, z in enumerate((0.95, 1.35, 1.75)):
            shelf(z, 0.3)
            y = -l + post + 0.02
            j = 0
            while y < l - post - 0.06:
                w = 0.03 + 0.02 * ((j * 7 + k) % 3)
                b.box(mags[(j + k * 3) % 6], (-d + t + 0.03, y, z), (-d + 0.26, y + w - 0.004, z + 0.22 + 0.04 * ((j + k) % 3)))
                y += w
                j += 1
    # The board on top, both ways.
    b.box('st_frame', (-0.04, -l, h + 0.04), (0.04, l, h + S['SIGN_H'] + 0.08))
    b.sign('stall_face', 0.046, -l + 0.02, l - 0.02, h + 0.06, h + 0.06 + S['SIGN_H'])
    return b

def osop():
    """The One Station One Product kiosk, open to +x (layout.json OSOP)."""
    b = Build()
    K = L['OSOP']
    l, d, h, p = K['L'] / 2, K['D'] / 2, K['H'], K['PLINTH']
    t = 0.04
    sc, sd, sh = p + K['SHOWCASE'], K['SHOWCASE_DEPTH'], p + K['SHOWCASE'] + K['SHELVES']
    # The plinth on brass feet; the back, the sides and the roof panel.
    b.box('st_walnut', (-d + 0.02, -l + 0.02, 0.03), (d - 0.02, l - 0.02, p))
    for k in range(5):
        y = -l + 0.1 + k * (2 * l - 0.2) / 4
        b.cylinder('st_brass', d - 0.06, y, 0, 0.04, 0.03, 8)
        b.cylinder('st_brass', -d + 0.06, y, 0, 0.04, 0.03, 8)
    b.box('st_walnut', (-d, -l, p), (-d + t, l, h))
    for y in (-l, l - t):
        b.box('st_walnut', (-d, y, p), (d, y + t, h))
    b.box('st_acp', (-d, -l, h - 0.02), (d, l, h))
    # The sides' faces: the banner (top BANNER) over the Warli panel, one texture.
    bz = h - K['BANNER']
    vb = (bz - p) / (h - p)
    for sgn in (-1, 1):
        y = sgn * (l + 0.002)
        xs = (-d, d) if sgn < 0 else (d, -d)
        b.quad('osop_side', [(xs[0], y, p), (xs[1], y, p), (xs[1], y, h), (xs[0], y, h)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    # The banner across the front, in a walnut frame.
    b.box('st_walnut', (d - 0.06, -l, bz - 0.04), (d, l, h))
    b.quad('osop_face', [(d + 0.002, -l + 0.03, bz), (d + 0.002, l - 0.03, bz), (d + 0.002, l - 0.03, h - 0.03), (d + 0.002, -l + 0.03, h - 0.03)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    # The roller blind rolled up in its box under the banner.
    b.box('st_blind', (d - 0.2, -l + t, bz - 0.14), (d - 0.06, l - t, bz - 0.04))
    # The pigeonholes along the back over the showcase: shelves and uprights, goods in them.
    cols, rows = K['COLS'], K['ROWS']
    y0, y1, x0, x1 = -l + 0.35, l - 0.35, -d + t, -d + 0.42
    for r in range(rows + 1):
        z = sc + r * (sh - sc) / rows
        b.box('st_walnut_light', (x0, y0, z - 0.018), (x1, y1, z))
    for c in range(cols + 1):
        y = y0 + c * (y1 - y0) / cols
        b.box('st_walnut_light', (x0, y - 0.009, sc), (x1, y + 0.009, sh))
    goods = ('st_craft_pink', 'st_craft_teal', 'st_craft_ochre', 'st_pack_b', 'st_pack_c', 'st_pack_a')
    cw, rh = (y1 - y0) / cols, (sh - sc) / rows
    for r in range(rows):
        for c in range(cols):
            k = r * cols + c
            if k % 4 == 3:
                continue
            m = goods[(k * 5) % 6]
            yc, z = y0 + (c + 0.5) * cw, sc + r * rh
            if k % 3 == 0:   # a stack of folded cloth
                for j in range(3):
                    b.box(goods[(k + j) % 6], (x0 + 0.05, yc - cw * 0.32, z + j * 0.05), (x1 - 0.04, yc + cw * 0.32, z + (j + 1) * 0.05 - 0.005))
            elif k % 3 == 1:  # a cushion
                b.box(m, (x0 + 0.08, yc - cw * 0.3, z + 0.01), (x0 + 0.22, yc + cw * 0.3, z + rh * 0.7))
            else:             # pots
                for j in (-1, 1):
                    b.cylinder(m, (x0 + x1) / 2, yc + j * cw * 0.2, z, z + rh * 0.5, 0.07, 10)
    # Tall framed panels at the ends of the opening, a textile in each.
    for sgn in (-1, 1):
        y = sgn * (l - 0.2)
        b.box('st_walnut', (d - 0.3, y - 0.17, sc), (d - 0.26, y + 0.17, bz - 0.15))
        b.box('st_craft_pink', (d - 0.26, y - 0.13, sc + 0.08), (d - 0.25, y + 0.13, bz - 0.23))
    # The showcase: three units across the front, each a walnut base and ends,
    # its clear front sloping back to the counter top, a lit shelf inside, goods on it.
    units = K['SHOWCASE_UNITS']
    y = -l + t
    span = 2 * l - 2 * t
    xf, xt, kick = d - 0.02, d - 0.14, p + 0.22
    for i, u in enumerate(units):
        w = span * u / sum(units)
        ya, yb = y, y + w
        b.box('st_walnut', (d - sd, ya, p), (xf, yb, kick))
        b.box('st_walnut', (d - sd, ya, kick), (d - sd + t, yb, sc))                       # its back
        for yy in (ya, yb - 0.02):
            b.box('st_walnut', (d - sd, yy, kick), (xf, yy + 0.02, sc - 0.02))             # ends
        b.box('st_walnut_light', (d - sd + t, ya + 0.02, kick), (xf - 0.02, yb - 0.02, kick + 0.02))
        b.box('st_walnut_light', (d - sd + t, ya + 0.02, (kick + sc) / 2), (xt - 0.04, yb - 0.02, (kick + sc) / 2 + 0.02))
        b.box('st_led', (d - sd + t, ya + 0.05, sc - 0.05), (d - sd + t + 0.02, yb - 0.05, sc - 0.03))
        for j in range(int(w / 0.25)):
            yy = ya + 0.08 + j * 0.25
            for zz in (kick + 0.02, (kick + sc) / 2 + 0.02):
                b.box(goods[(i * 3 + j + int(zz * 10)) % 6], (d - sd + 0.12, yy, zz), (d - sd + 0.3, yy + 0.16, zz + 0.07))
        q = [(xf, ya + 0.02, kick), (xf, yb - 0.02, kick), (xt, yb - 0.02, sc - 0.02), (xt, ya + 0.02, sc - 0.02)]
        b.quad('st_case', q)
        b.quad('st_case', q[::-1])
        top = [(d - sd, ya, sc - 0.012), (xt, ya, sc - 0.012), (xt, yb, sc - 0.012), (d - sd, yb, sc - 0.012)]
        b.box('st_walnut', (xt - 0.01, ya, sc - 0.03), (xt + 0.01, yb, sc))
        b.quad('st_case', top)
        b.quad('st_case', top[::-1])
        y = yb
    # Two steel guard rails along the front, on stand-offs at the ends.
    for z in (sc + 0.02, p + 0.16):
        b.cylinder_y('st_steel', d + 0.05, -l + 0.04, l - 0.04, z, K['RAIL'] / 2)
        for yy in (-l + 0.06, 0, l - 0.06):
            b.box('st_steel', (d - 0.02, yy - 0.01, z - 0.01), (d + 0.05, yy + 0.01, z + 0.01))
    return b

def fluted(b, x, y0, y1, z0, z1, pitch=0.05):
    """A face at x (facing +x) of fluted laminate: strips of two tones, pitch apart."""
    n = max(1, round((y1 - y0) / pitch))
    for k in range(n):
        ya, yb = y0 + k * (y1 - y0) / n, y0 + (k + 1) * (y1 - y0) / n
        b.quad('st_slat_a' if k % 2 else 'st_slat_b', [(x, ya, z0), (x, yb, z0), (x, yb, z1), (x, ya, z1)])

def canteen():
    """A platform canteen stall open to +x (layout.json CANTEEN)."""
    b = Build()
    K = L['CANTEEN']
    l, d, h, c, tz = K['L'] / 2, K['D'] / 2, K['H'], K['COUNTER'], K['TOP_Z']
    t, post = 0.04, 0.08
    # The box: back and ends to the top band, the roof, end posts at the front.
    b.box('st_shelf_white', (-d, -l, 0), (-d + t, l, tz))
    for y in (-l, l - t):
        b.box('st_slat_b', (-d, y, 0), (d, y + t, h))
    b.box('st_acp', (-d, -l, h - 0.04), (d, l, h))
    for y in (-l, l - post):
        b.box('st_frame', (d - post, y, 0), (d, y + post, tz))
    # The counter across the front, fluted, a steel top over it.
    b.box('st_slat_b', (d - 0.55, -l + t, 0), (d - 0.02, l - t, c - 0.04))
    fluted(b, d - 0.019, -l + t, l - t, 0.08, c - 0.04)
    b.box('st_frame', (d - 0.55, -l + t, 0), (d - 0.01, l - t, 0.08))
    b.box('st_steel', (d - 0.6, -l + t, c - 0.04), (d + 0.05, l - t, c))
    # The top band: a fluted panel with the stall's number plate, the signboard beside it.
    b.box('st_slat_b', (d - 0.1, -l, tz), (d - 0.02, l, h - 0.04))
    sw = K['SIGN_W']
    pz0, pz1 = tz + 0.05, h - 0.1
    ys = -l + 0.05                      # the panel from the left end to the sign
    ye = l - 0.05 - sw
    fluted(b, d - 0.019, ys, ye - 0.05, tz, h - 0.04)
    sz = (tz + h) / 2
    for r, m, dx in ((0.3, 'st_fridge_red', 0.0), (0.25, 'st_shelf_white', 0.004), (0.21, 'st_fridge_red', 0.008)):
        b.cylinder_x(m, d - 0.017 + dx, (ys + ye) / 2, sz, r, 0.004, 20)
    b.quad('canteen_face', [(d - 0.018, ye, sz - K['SIGN_H'] / 2), (d - 0.018, l - 0.05, sz - K['SIGN_H'] / 2), (d - 0.018, l - 0.05, sz + K['SIGN_H'] / 2), (d - 0.018, ye, sz + K['SIGN_H'] / 2)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    # Tube lights along the band's top edge, and one inside over the counter.
    b.box('tube', (d + 0.02, -l + 0.3, h - 0.02), (d + 0.06, -l + 2.0, h + 0.02))
    b.box('tube', (d + 0.02, 1.0, h - 0.02), (d + 0.06, l - 0.3, h + 0.02))
    b.box('tube', (d - 0.7, -l + 0.5, tz - 0.06), (d - 0.66, l - 0.5, tz - 0.03))
    b.box('st_slat_b', (-d, -l, tz - 0.03), (d - 0.1, l, tz))   # the ceiling
    # The price list down the left end post, facing out.
    pw, ph = K['PRICE_W'], K['PRICE_H']
    b.quad('canteen_price', [(d + 0.002, -l + post - pw, 1.0), (d + 0.002, -l + post, 1.0), (d + 0.002, -l + post, 1.0 + ph), (d + 0.002, -l + post - pw, 1.0 + ph)], [(0, 0), (1, 0), (1, 1), (0, 1)])
    # Shelves of bottles along the back, left of the fridge; on the right, shelves and a counter of jars.
    bot = ('st_pack_c', 'st_lime', 'st_orange', 'st_dark', 'st_pack_b')
    for side, (ya, yb) in enumerate(((-l + t, -0.9), (0.2, l - t))):
        for k, z in enumerate((1.2, 1.55, 1.9)):
            b.box('st_shelf_white', (-d + t, ya, z - 0.02), (-d + 0.4, yb, z))
            j, y = 0, ya + 0.04
            while y < yb - 0.08:
                m = bot[(j + k + side) % 5]
                b.box(m, (-d + t + 0.05, y, z), (-d + t + 0.12, y + 0.07, z + 0.24 + 0.04 * (j % 2)))
                y += 0.1
                j += 1
    # The red drinks fridge, glass door, bottles behind.
    fx0, fy0, fy1 = -d + t, -0.85, 0.15
    b.box('st_fridge_red', (fx0, fy0, 0), (fx0 + 0.65, fy1, 2.05))
    b.box('st_glass', (fx0 + 0.65, fy0 + 0.06, 0.25), (fx0 + 0.66, fy1 - 0.06, 1.85))
    b.box('st_shelf_white', (fx0 + 0.65, (fy0 + fy1) / 2 - 0.015, 0.25), (fx0 + 0.67, (fy0 + fy1) / 2 + 0.015, 1.85))
    for z in (0.4, 0.75, 1.1, 1.45):
        for j in range(7):
            y = fy0 + 0.1 + j * 0.115
            b.box(bot[(j + int(z * 4)) % 5], (fx0 + 0.52, y, z), (fx0 + 0.64, y + 0.07, z + 0.25))
    # On the counter: the display case of fried snacks at the left, two juice
    # dispensers in the middle, a water jar at the end.
    x0, x1, y0, y1, zt = d - 0.55, d - 0.08, -l + 0.4, -l + 1.6, c + 0.38
    for x in (x0, x1 - 0.02):
        for y in (y0, y1 - 0.02):
            b.box('st_steel', (x, y, c), (x + 0.02, y + 0.02, zt))
    b.box('st_steel', (x0, y0, zt - 0.015), (x1, y1, zt))
    b.box('st_tray', (x0 + 0.02, y0 + 0.02, c + 0.02), (x1 - 0.02, y1 - 0.02, c + 0.035))
    for j in range(8):
        for i in range(3):
            b.sphere('st_food', (x0 + 0.08 + i * 0.15, y0 + 0.08 + j * 0.14, c + 0.07), 0.05)
    q = [(x1, y0, c), (x1, y1, c), (x1, y1, zt), (x1, y0, zt)]
    b.quad('st_case', q)
    b.quad('st_case', q[::-1])
    for y in (0.35, 0.95):
        b.box('st_steel', (d - 0.5, y, c), (d - 0.1, y + 0.45, c + 0.3))
        for k in range(4):
            b.box('st_dark', (d - 0.099, y + 0.06, c + 0.06 + k * 0.05), (d - 0.095, y + 0.39, c + 0.08 + k * 0.05))
        b.box('st_dispense', (d - 0.45, y + 0.04, c + 0.3), (d - 0.15, y + 0.41, c + 0.55))
        b.box('st_steel', (d - 0.47, y + 0.02, c + 0.55), (d - 0.13, y + 0.43, c + 0.58))
    b.cylinder('st_jar_green', d - 0.3, l - 0.35, c, c + 0.4, 0.14, 12)
    b.cylinder('st_jar_green', d - 0.3, l - 0.35, c + 0.4, c + 0.47, 0.06, 10)
    # Columns of chip packets hung at the right end, on strings from the band.
    for col in range(4):
        y = l - 1.75 + col * 0.24
        b.box('st_frame', (d + 0.08, y - 0.003, 1.0), (d + 0.085, y + 0.003, tz))
        for k in range(9):
            z = 0.7 + k * 0.17
            b.box(('st_pack_a', 'st_pack_b', 'st_lime', 'st_pack_c')[(col + k) % 4], (d + 0.05, y - 0.09, z), (d + 0.11, y + 0.09, z + 0.15))
    return b

def water_cooler():
    """A drinking water cooler, taps on +x: a stainless cabinet with a purifier on
    top, push taps over a long steel trough, on a tiled plinth with a tiled splash
    wall behind (two tones of tile)."""
    b = Build()
    w, d, h, p = C['W'] / 2, C['D'] / 2, C['H'], C['PLINTH']
    b.box('st_tile', (-d - 0.25, -w - 0.15, 0), (d + 0.45, w + 0.15, p))
    # The splash wall behind it, in tiles.
    tw = 0.2
    for i in range(int((2 * w + 0.3) / tw)):
        for j in range(int((h + 0.45) / tw)):
            y, z = -w - 0.15 + i * tw, p + j * tw
            b.quad('st_tile' if (i + j) % 2 else 'st_tile_blue', [(-d - 0.249, y, z), (-d - 0.249, y + tw, z), (-d - 0.249, y + tw, z + tw), (-d - 0.249, y, z + tw)])
    b.box('st_tile', (-d - 0.3, -w - 0.15, p), (-d - 0.25, w + 0.15, p + h + 0.45))
    b.box('st_steel', (-d, -w, p), (d, w, p + h))
    b.box('st_frame', (d, -w, p), (d + 0.004, w, p + 0.12))   # the kick strip
    # The purifier on top, and its pipe down the side.
    b.box('st_fridge', (-d + 0.05, -w + 0.15, p + h), (d - 0.15, -w + 0.55, p + h + 0.42))
    b.box('st_atvm_blue', (d - 0.15, -w + 0.2, p + h + 0.25), (d - 0.148, -w + 0.5, p + h + 0.35))
    b.cylinder('st_steel', -d + 0.1, w - 0.1, p + h, p + h + 0.35, 0.025, 8)
    # The trough along the front, and the push taps over it.
    b.box('st_steel', (d, -w + 0.02, p + 0.5), (d + 0.32, w - 0.02, p + 0.54))
    for y in (-w + 0.02, w - 0.04):
        b.box('st_steel', (d, y, p + 0.54), (d + 0.32, y + 0.02, p + 0.64))
    b.box('st_steel', (d + 0.3, -w + 0.02, p + 0.54), (d + 0.32, w - 0.02, p + 0.64))
    b.box('st_dark', (d + 0.02, -w + 0.04, p + 0.54), (d + 0.3, w - 0.04, p + 0.545))
    b.cylinder('st_steel', d + 0.16, w - 0.12, p, p + 0.5, 0.03, 8)
    for k in range(C['TAPS']):
        y = -w + (k + 0.5) * 2 * w / C['TAPS']
        b.box('st_steel', (d, y - 0.025, p + 0.84), (d + 0.06, y + 0.025, p + 0.92))
        b.cylinder('st_steel', d + 0.1, y, p + 0.8, p + 0.88, 0.018, 8)
        b.box('st_steel', (d + 0.06, y - 0.01, p + 0.86), (d + 0.1, y + 0.01, p + 0.88))
        b.box('st_frame', (d + 0.06, y - 0.02, p + 0.92), (d + 0.08, y + 0.02, p + 0.95))   # the push button
    b.box('st_atvm_blue', (d, -w + 0.1, p + 1.0), (d + 0.005, w - 0.1, p + 1.2))   # a blue plate over the taps
    return b

def dustbin():
    b = Build()
    r, h = B['R'], B['H']
    b.box('st_frame', (-0.04, -0.04, 0), (0.04, 0.04, B['POST']))
    b.box('st_frame', (-0.03, -2.4 * r, B['POST'] - 0.12), (0.03, 2.4 * r, B['POST'] - 0.06))
    for y, m in ((-1.15 * r, 'st_bin_wet'), (1.15 * r, 'st_bin_dry')):
        b.cylinder(m, 0, y, B['POST'] - h, B['POST'] - 0.02, r)
        b.cylinder(m, 0, y, B['POST'] - 0.02, B['POST'] + 0.05, r * 0.8)
    return b

def shelter():
    """A shelter beyond a platform's roof: a short gable of the roof's ribbed grey
    sheet on a row of posts, their feet painted, a gutter along each eave, and a
    slatted bench with a backrest under it."""
    b = Build()
    l, w, e = H['L'] / 2, H['W'] / 2, H['EAVES']
    rise = 0.35
    ys = [-l + 0.6 + k * (2 * l - 1.2) / max(1, H['POSTS'] - 1) for k in range(H['POSTS'])]
    for y in ys:
        b.box('st_frame', (-0.07, y - 0.07, 0), (0.07, y + 0.07, e + rise))
        b.box('st_dado', (-0.075, y - 0.075, 0), (0.075, y + 0.075, 0.6))
        b.box('st_wall', (-0.076, y - 0.076, 0.6), (0.076, y + 0.076, 0.75))
        b.box('st_frame', (-0.15, y - 0.15, 0), (0.15, y + 0.15, 0.02))
        b.box('st_frame', (-w + 0.1, y - 0.04, e - 0.08), (w - 0.1, y + 0.04, e + 0.02))
        for sgn in (-1, 1):     # the knee braces
            b.box('st_frame', (sgn * 0.07 - (0.02 if sgn < 0 else 0), y - 0.02, e - 0.5), (sgn * 0.07 + (0.02 if sgn > 0 else 0), y + 0.02, e - 0.08))
    b.box('st_frame', (-0.04, -l, e + rise - 0.06), (0.04, l, e + rise))   # the ridge beam
    for sgn in (-1, 1):
        q = [(0, -l, e + rise), (0, l, e + rise), (sgn * w, l, e), (sgn * w, -l, e)]
        b.quad('st_roof', q if sgn < 0 else q[::-1])
        b.quad('st_roof', q[::-1] if sgn < 0 else q)
        # Ribs across the sheet, every 0.25 m.
        for k in range(int(2 * l / 0.25) + 1):
            y = -l + k * 0.25
            b.quad('st_frame', [(0, y - 0.01, e + rise + 0.012), (0, y + 0.01, e + rise + 0.012), (sgn * w, y + 0.01, e + 0.012), (sgn * w, y - 0.01, e + 0.012)][::(1 if sgn > 0 else -1)])
        # The gutter along the eave.
        x = sgn * w
        b.box('st_steel', (min(x, x + sgn * 0.12), -l, e - 0.1), (max(x, x + sgn * 0.12), l, e - 0.02))
    # The bench: slatted seat and backrest on steel frames.
    for k in range(3):
        b.box('st_steel', (-0.25 + k * 0.17, -l + 0.4, 0.43), (-0.25 + k * 0.17 + 0.14, l - 0.4, 0.46))
    for k in range(2):
        b.box('st_steel', (-0.3, -l + 0.4, 0.58 + k * 0.14), (-0.27, l - 0.4, 0.68 + k * 0.14))
    for y in (-l + 0.6, 0, l - 0.6):
        b.box('st_frame', (-0.27, y - 0.025, 0), (0.25, y + 0.025, 0.43))
        b.box('st_frame', (-0.3, y - 0.02, 0.43), (-0.27, y + 0.02, 0.86))
    return b

def back_railing():
    """A bay of the low railing along a platform's back: a kerb, a square post at
    one end (the next bay's stands at the other), a top and a mid tube, and two
    sheet panels between them, one white and one blue, the bay's own way along y."""
    b = Build()
    R, l = K['RAILING'], K['BAY'] / 2
    kw, kh = R['KERB']
    b.box('bk_kerb', (-kw / 2, -l, 0), (kw / 2, l, kh))
    p = R['POST'] / 2
    b.box('bk_steel', (-p, -l, kh), (p, -l + 2 * p, R['H']))
    b.box('bk_steel', (-p * 1.6, -l - p * 0.6, R['H']), (p * 1.6, -l + 2.6 * p, R['H'] + 0.012))   # its cap
    for z in R['RAILS']:
        b.cylinder_y('bk_steel', 0, -l, l, z, R['TUBE'])
    z0, z1 = R['PANEL']
    w = R['PANEL_W']
    for k, m in ((0, 'bk_panel'), (1, 'bk_panel_blue')):
        y0 = -l + 2 * p + 0.08 + k * (w + 0.16)
        b.box(m, (-0.006, y0, z0), (0.006, y0 + w, z1))
        # Its frame: two uprights tying it to the tubes.
        for y in (y0 - 0.02, y0 + w + 0.005):
            b.box('bk_steel', (-0.01, y, R['RAILS'][0]), (0.01, y + 0.015, R['RAILS'][1]))
    # Upright bars below the mid tube, every 0.12 m.
    n = int((2 * l - 2 * p) / 0.12)
    for k in range(1, n):
        y = -l + 2 * p + k * (2 * l - 2 * p) / n
        b.box('bk_steel', (-0.006, y - 0.006, kh), (0.006, y + 0.006, R['RAILS'][0]))
    return b

def back_sheet():
    """A bay of corrugated sheeting along a platform's back: galvanised sheets on
    rails between square posts, the corrugation a zigzag along the bay, both faces,
    rusting along the foot."""
    b = Build()
    S2, l = K['SHEET'], K['BAY'] / 2
    h, pitch, d = S2['H'], S2['PITCH'], S2['DEPTH']
    n = max(2, round(2 * l / pitch))
    ys = [-l + k * 2 * l / n for k in range(n + 1)]
    xs = [(d / 2 if k % 2 else -d / 2) + 0.03 for k in range(n + 1)]
    rust = 0.22
    for z0, z1, m in ((0.0, rust, 'bk_rust'), (rust, h, 'bk_tin')):
        for k in range(n):
            a, c = (xs[k], ys[k]), (xs[k + 1], ys[k + 1])
            b.quad(m, [(a[0], a[1], z0), (c[0], c[1], z0), (c[0], c[1], z1), (a[0], a[1], z1)])
            e = 0.002   # the back face just behind, so the two are not merged
            b.quad(m, [(c[0] - e, c[1], z0), (a[0] - e, a[1], z0), (a[0] - e, a[1], z1), (c[0] - e, c[1], z1)])
    p = S2['POST'] / 2
    b.box('bk_steel', (-0.06 - p, -l, 0), (-0.06 + p, -l + 2 * p, h + 0.05))
    for z in S2['RAILS']:
        b.box('bk_steel', (-0.075, -l, z - 0.02), (-0.035, l, z + 0.02))
    return b

def beam(b, m, a, c, w):
    """A square member w thick from a to c."""
    bm = b.get(m)
    a, c = Vector(a), Vector(c)
    d = (c - a).normalized()
    ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized() * (w / 2)
    v = d.cross(u).normalized() * (w / 2)
    ring = lambda p: [bm.verts.new(p + s_ * u + t_ * v) for s_, t_ in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    r0, r1 = ring(a), ring(c)
    bm.faces.new(r0[::-1]); bm.faces.new(r1)
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

def wheel(b, x, y, r):
    """A spoked steel cart wheel in the plane x, its hub at (y, r)."""
    n = 14
    pts = [(x, y + r * math.cos(2 * math.pi * k / n), r + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
    for k in range(n):
        beam(b, 'hk_steel', pts[k], pts[(k + 1) % n], 0.035)
    for k in range(0, n, 2):
        beam(b, 'hk_steel', (x, y, r), pts[k], 0.014)
    b.cylinder_x('hk_steel', x - 0.05, y, r, 0.05, 0.1, 8)

def heap(b, m, x0, x1, y0, y1, z, r, tiers=3):
    """Fruit heaped from z over the rectangle: stepped blocks of it, balls r across on the top tier only."""
    inset, top = 0.0, z
    for t in range(tiers):
        inset = t * r * 1.6
        if x1 - x0 - 2 * inset < 2 * r or y1 - y0 - 2 * inset < 2 * r:
            break
        if t < tiers - 1:
            b.box(m, (x0 + inset, y0 + inset, z + t * r * 1.4), (x1 - inset, y1 - inset, z + (t + 1) * r * 1.4))
        top = (t, inset)
    t, inset = top
    nx, ny = max(1, int((x1 - x0 - 2 * inset) / (2 * r))), max(1, int((y1 - y0 - 2 * inset) / (2 * r)))
    for i in range(nx):
        for j in range(ny):
            cx = x0 + inset + (i + 0.5) * (x1 - x0 - 2 * inset) / nx
            cy = y0 + inset + (j + 0.5) * (y1 - y0 - 2 * inset) / ny
            b.sphere(m, (cx, cy, z + t * r * 1.4 + r * 0.7), r, 5, 3)

def cart_base(b):
    """The cart: wheels, axles, the tray with its lip under a cloth, the push handles at -y."""
    C = HK['CART']
    l, w, h, r = C['L'] / 2, C['W'] / 2, C['H'], C['WHEEL'] / 2
    for y in (-l + 0.38, l - 0.38):
        for x in (-w - 0.03, w + 0.03):
            wheel(b, x, y, r)
        b.cylinder_x('hk_steel', -w - 0.03, y, r, 0.022, 2 * w + 0.06, 8)
        # The frame's legs from the axle up to the tray.
        for x in (-w + 0.08, w - 0.08):
            beam(b, 'hk_steel', (x, y, r), (x, y, h - 0.06), 0.04)
    b.box('hk_wood', (-w, -l, h - 0.07), (w, l, h - 0.02))
    b.box('hk_cloth', (-w - 0.03, -l - 0.03, h - 0.02), (w + 0.03, l + 0.03, h))
    for x in (-w - 0.03, w + 0.01):     # the cloth hanging over the long sides
        b.box('hk_cloth', (x, -l - 0.03, h - 0.16), (x + 0.02, l + 0.03, h))
    for x in (-w + 0.12, w - 0.12):
        beam(b, 'hk_steel', (x, -l, h - 0.05), (x, -l - C['HANDLE'], h + 0.05), 0.035)
    return l, w, h

def handcart_banana():
    b = Build()
    l, w, h = cart_base(b)
    # Bunches in tiers along the tray, curving up: slim boxes, each tier inset.
    for t in range(4):
        inset = 0.08 + t * 0.12
        for k in range(int((2 * l - 2 * inset) / 0.2)):
            y = -l + inset + k * 0.2
            b.box('st_banana', (-w + inset, y, h + t * 0.07), (w - inset, y + 0.17, h + t * 0.07 + 0.08))
            b.box('st_lime', (-w + inset - 0.02, y + 0.06, h + t * 0.07 + 0.02), (-w + inset, y + 0.11, h + t * 0.07 + 0.06))
    return b

def handcart_fruit():
    b = Build()
    l, w, h = cart_base(b)
    third = 2 * l / 3
    for k, m in enumerate(('st_orange', 'hk_apple', 'st_lime')):
        heap(b, m, -w + 0.04, w - 0.04, -l + k * third + 0.03, -l + (k + 1) * third - 0.03, h, 0.06)
    # A scale and its weights at the back corner.
    b.box('st_steel', (w - 0.3, -l + 0.02, h), (w - 0.04, -l + 0.25, h + 0.1))
    return b

def handcart_snack():
    b = Build()
    l, w, h = cart_base(b)
    # A steel box with a glass case on it: snacks inside; a stove and its pan at the front end.
    b.box('st_steel', (-w + 0.05, -l + 0.05, h), (w - 0.05, 0.2, h + 0.35))
    b.box('st_case', (-w + 0.08, -l + 0.08, h + 0.35), (w - 0.08, 0.15, h + 0.75))
    for t in range(2):
        b.box('st_food', (-w + 0.12, -l + 0.12, h + 0.37 + t * 0.18), (w - 0.12, 0.1, h + 0.43 + t * 0.18))
    b.cylinder('st_steel', 0.0, l - 0.35, h, h + 0.12, 0.2, 10)
    b.cylinder('hk_steel', 0.0, l - 0.35, h + 0.12, h + 0.2, 0.26, 12)
    b.cylinder('st_dark', 0.0, l - 0.35, h + 0.19, h + 0.2, 0.22, 12)
    # The umbrella on a pole at the back corner, eight panels.
    U = HK['UMBRELLA']
    px, py = -w + 0.1, -l + 0.1
    b.cylinder('hk_steel', px, py, h, U['H'] + 0.25, 0.018, 6)
    cx, cy = 0.0, -0.1
    n = 8
    rim = [(cx + U['R'] * math.cos(2 * math.pi * k / n), cy + U['R'] * math.sin(2 * math.pi * k / n), U['H']) for k in range(n)]
    tip = (cx, cy, U['H'] + 0.35)
    for k in range(n):
        tri = [tip, rim[k], rim[(k + 1) % n]]
        b.quad('hk_tarp', tri[::-1]); b.quad('hk_tarp', tri)
    beam(b, 'hk_steel', (px, py, U['H'] + 0.25), (cx, cy, U['H'] + 0.33), 0.02)
    return b

def hawker_spread():
    b = Build()
    S_ = HK['SPREAD']
    l, w = S_['L'] / 2, S_['W'] / 2
    b.box('hk_cloth', (-w, -l, 0), (w, l, 0.01))
    for k, (m, y) in enumerate((('st_orange', -l + 0.4), ('hk_apple', -0.05), ('st_lime', l - 0.5))):
        x = 0.25 if k % 2 == 0 else -0.15
        b.cylinder('hk_basket', x, y, 0.01, 0.22, 0.3, 12)
        b.cylinder('hk_basket', x, y, 0.2, 0.24, 0.33, 12)
        heap(b, m, x - 0.22, x + 0.22, y - 0.22, y + 0.22, 0.2, 0.06, 2)
    # A crate of bananas at the back, a stool.
    b.box('st_crate', (-w + 0.1, l - 0.95, 0.01), (-w + 0.5, l - 0.4, 0.3))
    for t in range(2):
        b.box('st_banana', (-w + 0.14, l - 0.9 + t * 0.1, 0.3), (-w + 0.46, l - 0.83 + t * 0.1, 0.38))
    b.cylinder('st_atvm_blue', -w - 0.25, -l + 0.4, 0.0, 0.3, 0.15, 8)
    return b

def hawker_stall():
    b = Build()
    S_ = HK['STALL']
    l, w, hf = S_['L'] / 2, S_['W'] / 2, S_['H']
    hb = hf - 0.25
    # Bamboo poles at the corners, lashed to rails along the top.
    corners = [(w, -l, hf), (w, l, hf), (-w, -l, hb), (-w, l, hb)]
    for x, y, z in corners:
        b.cylinder('hk_bamboo', x, y, 0.0, z + 0.05, 0.035, 6)
    beam(b, 'hk_bamboo', (w, -l, hf), (w, l, hf), 0.05)
    beam(b, 'hk_bamboo', (-w, -l, hb), (-w, l, hb), 0.05)
    # The tarp, sagging along the middle, both sides drawn.
    o, sag = 0.25, 0.12
    mid = (hf + hb) / 2 - sag
    rows = [[(w + o, -l - o, hf + 0.04), (w + o, l + o, hf + 0.04)], [(0, -l - o, mid), (0, l + o, mid)], [(-w - o, -l - o, hb + 0.04), (-w - o, l + o, hb + 0.04)]]
    for r0, r1 in zip(rows, rows[1:]):
        q = [r0[0], r0[1], r1[1], r1[0]]
        b.quad('hk_tarp', q); b.quad('hk_tarp', q[::-1])
    # A table across the front, a cloth over its front, goods on it; crates behind.
    tz = 0.75
    b.box('hk_wood', (w - 0.7, -l + 0.15, tz - 0.04), (w - 0.05, l - 0.15, tz))
    for y in (-l + 0.2, l - 0.25):
        for x in (w - 0.65, w - 0.12):
            b.box('hk_wood', (x, y, 0), (x + 0.05, y + 0.05, tz - 0.04))
    b.box('hk_cloth', (w - 0.05, -l + 0.15, 0.25), (w - 0.03, l - 0.15, tz))
    heap(b, 'st_orange', w - 0.65, w - 0.1, -l + 0.2, -0.1, tz, 0.06, 2)
    heap(b, 'st_lime', w - 0.65, w - 0.1, 0.1, l - 0.2, tz, 0.06, 2)
    for k in range(3):
        b.box('st_crate', (-w + 0.2, -l + 0.3 + k * 0.6, 0), (-w + 0.75, -l + 0.8 + k * 0.6, 0.3 + 0.3 * (k % 2)))
    return b

PIECES = [
    ('booking-office', booking_office),
    ('atvm', atvm),
    ('entrance-indicator', entrance_indicator),
    ('stall-snack', lambda: stall('snack')),
    ('stall-chai', lambda: stall('chai')),
    ('stall-juice', lambda: stall('juice')),
    ('stall-book', lambda: stall('book')),
    ('osop', osop),
    ('stall-canteen', canteen),
    ('water-cooler', water_cooler),
    ('dustbin', dustbin),
    ('shelter', shelter),
    ('back-railing', back_railing),
    ('back-sheet', back_sheet),
    ('handcart-banana', handcart_banana),
    ('handcart-fruit', handcart_fruit),
    ('handcart-snack', handcart_snack),
    ('hawker-spread', hawker_spread),
    ('hawker-stall', hawker_stall),
]

# ---------------------------------------------------------------- faces

def painted(m, tile=0):
    """The face material with its atlas on it, a tile chosen, for the renders."""
    atlas = {'office_face': 'office', 'entrance_face': 'entrance', 'stall_face': 'stalls', 'osop_face': 'osop', 'osop_side': 'osop-side', 'canteen_face': 'canteen', 'canteen_price': 'canteen-price'}.get(m)
    info = json.load(open(os.path.join(SIM, 'faces.json')))
    if not atlas or atlas not in info:
        return None
    key = f'{m}:{tile}'
    if key in bpy.data.materials:
        return bpy.data.materials[key]
    a = info[atlas]
    mt = MATS[m].copy()
    mt.name = key
    nt = mt.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(SIM, f'{atlas}.png'), check_existing=True)
    uv = nt.nodes.new('ShaderNodeUVMap')
    mp = nt.nodes.new('ShaderNodeMapping')
    col, row = tile % a['cols'], tile // a['cols']
    # The tile's corner, from the bottom left, as Blender reads an image.
    mp.inputs['Scale'].default_value = (1 / a['cols'], 1 / a['rows'], 1)
    mp.inputs['Location'].default_value = (col / a['cols'], 1 - (row + 1) / a['rows'], 0)
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector'])
    nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
    nt.links.new(tex.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
    return mt

def paint(objs, tile=0):
    for o in objs:
        m = o.data.materials[0].name
        p = painted(m, tile)
        if p:
            o.data.materials[0] = p

# ---------------------------------------------------------------- write

def camera_on(lo, hi, view):
    mid = (lo + hi) / 2
    size = max(hi - lo)
    scene = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    cam.data.lens = 35
    cam.location = mid + Vector(view) * size
    cam.rotation_euler = (mid - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sun = bpy.data.objects.get('sun') or bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    if sun.name not in scene.collection.objects:
        scene.collection.objects.link(sun)
    sun.rotation_euler = (0.7, 0.2, 0.6)
    sun.data.energy = 3.5
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x, scene.render.resolution_y = 1200, 800
    world = scene.world or bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.66, 0.7, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 85

def render(name, objs, view=(1.3, -0.9, 0.55)):
    lo = Vector([min((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    hi = Vector([max((o.matrix_world @ Vector(v))[i] for o in objs for v in o.bound_box) for i in range(3)])
    lo.z = max(lo.z, -0.2)
    camera_on(lo, hi, view)
    ground = bpy.data.objects.get('ground')
    if not ground:
        me = bpy.data.meshes.new('ground')
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=1)
        bm.to_mesh(me)
        ground = bpy.data.objects.new('ground', me)
        me.materials.append(mat('ground', '8f8a84', 0.9))
    if ground.name not in bpy.context.scene.collection.objects:
        bpy.context.scene.collection.objects.link(ground)
    size = max(hi - lo)
    ground.location = ((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, 0.0)
    ground.scale = (size * 3, size * 3, 1)
    bpy.context.scene.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)

def export(name, build):
    for o in list(bpy.context.scene.collection.objects):
        bpy.data.objects.remove(o)
    objs = build.write(name)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    for path in (os.path.join(SIM, f'{name}.glb'),):
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                                  export_apply=True, export_yup=True, export_materials='EXPORT')
    print('PIECE', name, 'TRIS', sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons))
    paint(objs)
    render(name, objs)

only = argv[2:] if len(argv) > 2 else None
for name, make in PIECES:
    if only and name not in only:
        continue
    export(name, make())

# Every piece side by side, painted, to open and look around.
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
x = 0.0
everything = []
for i, (name, make) in enumerate(PIECES):
    objs = make().write(name)
    kinds = json.load(open(os.path.join(SIM, 'faces.json')))['stallKinds']
    paint(objs, kinds.index(name[6:]) if name[6:] in kinds else 0)
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    ys = [(o.matrix_world @ Vector(v)).y for o in objs for v in o.bound_box]
    for o in objs:
        bpy.context.scene.collection.objects.unlink(o)
        col.objects.link(o)
        o.location.y = x - min(ys)
    x += max(ys) - min(ys) + 1.5
    everything += objs
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
render('all', everything, (1.1, -0.15, 0.3))

FACES_INFO = json.load(open(os.path.join(SIM, 'faces.json')))
kit = {
    '_': 'Written by pnpm bake:station from scripts/station/layout.json: what the sim places the pieces by. Frame: x across (a piece faces +x), y along, z up (glTF: x, y up, -z along).',
    'office': {'l': O['L'], 'd': O['D'], 'over': O['OVER']},
    'atvm': {'w': A['W'], 'd': A['D']},
    'entrance': {'w': E['W']},
    'stall': {'l': S['L'], 'd': S['D'] + S['AWNING']},
    'canteen': {'l': L['CANTEEN']['L'], 'd': L['CANTEEN']['D'] + 0.15, 'names': len(FACES_INFO['canteenNames'])},
    'osop': {'l': L['OSOP']['L'], 'd': L['OSOP']['D'] + 0.08, 'products': len(FACES_INFO['osopProducts'])},
    'cooler': {'w': C['W'], 'd': C['D'] + 0.35},
    'shelter': {'l': H['L'], 'w': H['W']},
    'back': {'bay': K['BAY']},
    'hawkers': {
        'pieces': {'handcart-banana': [HK['CART']['L'] + HK['CART']['HANDLE'], HK['CART']['W'] + 0.1], 'handcart-fruit': [HK['CART']['L'] + HK['CART']['HANDLE'], HK['CART']['W'] + 0.1],
                   'handcart-snack': [2 * HK['UMBRELLA']['R'], 2 * HK['UMBRELLA']['R']], 'hawker-spread': [HK['SPREAD']['L'], HK['SPREAD']['W'] + 0.5], 'hawker-stall': [HK['STALL']['L'] + 0.5, HK['STALL']['W'] + 0.5]},
        'tarps': HK['TARPS'], 'cloths': HK['CLOTHS'],
    },
    'stalls': len(FACES_INFO['stallKinds']),
    'stallKinds': FACES_INFO['stallKinds'],
    'stallBodies': FACES_INFO['stallBodies'],
    'place': {k: v for k, v in L['PLACE'].items() if not k.startswith('_')},
}
json.dump(kit, open(os.path.join(SIM, 'kit.json'), 'w'), indent=1)
json.dump(kit, open(os.path.join(OUT, 'kit.json'), 'w'), indent=1)
