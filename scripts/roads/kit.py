# Our own road surfaces (#116), built in Blender: a patch of a cement concrete road and a
# patch of a footpath's paver blocks, each rendered straight down by the sky alone (no sun:
# the sim lights them from its own), to tile along the city's roads. Modelled after the look
# of Mumbai's streets, most of them now concrete, not copied from any photo: pale grey
# concrete with its fine aggregate showing and grooves brushed across it, worn smooth in
# places, hairline cracks and oil stains (the slabs' joints the sim draws along each road);
# grey concrete pavers laid in stretcher bond with here and there a darker or a red one,
# grime in the joints.
#
# Usage: blender -b --factory-startup -P kit.py -- <out dir> <sim dir>
#
# The concrete tile is mirrored as it repeats (the sim samples it so), so its edges need not
# match; the paving's blocks are laid so the tile repeats exactly.
#
# Writes <out>/concrete.png, paving.png and kit.blend, and <sim>/concrete.png, paving.png
# and surfaces.json (each tile's size in metres).
import bpy, json, math, os, random, shutil, sys

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
SIM = os.path.abspath(argv[1])
HERE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(HERE, 'layout.json')))
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
os.makedirs(OUT, exist_ok=True)
os.makedirs(SIM, exist_ok=True)
random.seed(116)

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1,)

def node(tree, kind, **inputs):
    n = tree.nodes.new(kind)
    for k, v in inputs.items():
        if k in n.inputs:
            n.inputs[k].default_value = v
        else:
            setattr(n, k, v)
    return n

def ramp(tree, stops):
    r = tree.nodes.new('ShaderNodeValToRGB')
    els = r.color_ramp.elements
    while len(els) > len(stops):
        els.remove(els[-1])
    while len(els) < len(stops):
        els.new(0.5)
    for e, (pos, col) in zip(els, stops):
        e.position = pos
        e.color = srgb(col) if isinstance(col, str) else col
    return r

# --- Concrete: one plane, its colour all from noise. ---
C = L['CONCRETE']
def concrete_material():
    m = bpy.data.materials.new('concrete')
    m.use_nodes = True
    t = m.node_tree
    co = t.nodes.new('ShaderNodeTexCoord')
    L_ = t.links.new
    def mix(fac, a, b, blend='MIX'):
        n = t.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = blend
        if isinstance(fac, float):
            n.inputs['Factor'].default_value = fac
        else:
            L_(fac, n.inputs['Factor'])
        for k, v in (('A', a), ('B', b)):
            if isinstance(v, tuple):
                n.inputs[k].default_value = v
            else:
                L_(v, n.inputs[k])
        return n.outputs['Result']
    # The slab's broad tone, a little cloudy as concrete cures.
    broad = node(t, 'ShaderNodeTexNoise', Scale=0.7, Detail=4.0, Roughness=0.5)
    L_(co.outputs['Object'], broad.inputs['Vector'])
    base = ramp(t, [(0.3, C['dark']), (0.7, C['light'])])
    L_(broad.outputs['Fac'], base.inputs['Fac'])
    # Fine aggregate showing at the worn surface: small darker and paler grains.
    grains = node(t, 'ShaderNodeTexVoronoi', Scale=90.0, Randomness=1.0)
    L_(co.outputs['Object'], grains.inputs['Vector'])
    pick = node(t, 'ShaderNodeTexWhiteNoise')
    L_(grains.outputs['Position'], pick.inputs['Vector'])
    grain = ramp(t, [(0.0, (0.86, 0.86, 0.86, 1)), (0.2, (1, 1, 1, 1)), (0.85, (1, 1, 1, 1)), (1.0, (1.1, 1.1, 1.1, 1))])
    L_(pick.outputs['Value'], grain.inputs['Fac'])
    c = mix(1.0, base.outputs['Color'], grain.outputs['Color'], 'MULTIPLY')
    fine = node(t, 'ShaderNodeTexNoise', Scale=500.0, Detail=2.0)
    L_(co.outputs['Object'], fine.inputs['Vector'])
    fr = ramp(t, [(0.35, (0.9, 0.9, 0.9, 1)), (0.65, (1.06, 1.06, 1.06, 1))])
    L_(fine.outputs['Fac'], fr.inputs['Fac'])
    c = mix(1.0, c, fr.outputs['Color'], 'MULTIPLY')
    # Tining: grooves brushed across the road (along y here, the road's length), a little wavering.
    # Blender's bands repeat every 2π / (10 × scale) metres.
    wave = node(t, 'ShaderNodeTexWave', Scale=2 * math.pi / (10 * C['tine']), Distortion=0.6, Detail=1.0)
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'Y'
    wave.wave_profile = 'SAW'
    L_(co.outputs['Object'], wave.inputs['Vector'])
    tine = ramp(t, [(0.0, (0.72, 0.72, 0.72, 1)), (0.3, (1, 1, 1, 1))])
    L_(wave.outputs['Fac'], tine.inputs['Fac'])
    # Worn smooth here and there, where the grooves fade.
    worn = node(t, 'ShaderNodeTexNoise', Scale=1.2, Detail=2.0)
    L_(co.outputs['Object'], worn.inputs['Vector'])
    wr = ramp(t, [(0.55, (1, 1, 1, 1)), (0.7, (0.3, 0.3, 0.3, 1))])
    L_(worn.outputs['Fac'], wr.inputs['Fac'])
    tined = mix(1.0, c, tine.outputs['Color'], 'MULTIPLY')
    c = mix(wr.outputs['Color'], c, tined)
    # Hairline cracks, grey, broken up.
    crack = node(t, 'ShaderNodeTexVoronoi', Scale=0.7, Randomness=0.9)
    crack.feature = 'DISTANCE_TO_EDGE'
    warp = node(t, 'ShaderNodeTexNoise', Scale=3.0, Detail=3.0)
    L_(co.outputs['Object'], warp.inputs['Vector'])
    wv = node(t, 'ShaderNodeVectorMath', operation='MULTIPLY_ADD')
    L_(warp.outputs['Color'], wv.inputs[0]); wv.inputs[1].default_value = (0.2, 0.2, 0.2)
    L_(co.outputs['Object'], wv.inputs[2])
    L_(wv.outputs['Vector'], crack.inputs['Vector'])
    line = ramp(t, [(0.0, (0.8, 0.8, 0.8, 1)), (0.0015, (0.8, 0.8, 0.8, 1)), (0.004, (0, 0, 0, 1))])
    L_(crack.outputs['Distance'], line.inputs['Fac'])
    gaps = node(t, 'ShaderNodeTexNoise', Scale=1.5)
    L_(co.outputs['Object'], gaps.inputs['Vector'])
    gate = ramp(t, [(0.62, (0, 0, 0, 1)), (0.68, (1, 1, 1, 1))])
    L_(gaps.outputs['Fac'], gate.inputs['Fac'])
    cr = node(t, 'ShaderNodeMath', operation='MULTIPLY')
    L_(line.outputs['Color'], cr.inputs[0]); L_(gate.outputs['Color'], cr.inputs[1])
    c = mix(cr.outputs[0], c, srgb(C['crack']))
    # Stains: oil and grime, soft darker blotches.
    blot = node(t, 'ShaderNodeTexNoise', Scale=0.5, Detail=3.0)
    L_(co.outputs['Object'], blot.inputs['Vector'])
    bl = ramp(t, [(0.0, (0, 0, 0, 1)), (0.6, (0, 0, 0, 1)), (0.72, (0.5, 0.5, 0.5, 1))])
    L_(blot.outputs['Fac'], bl.inputs['Fac'])
    c = mix(bl.outputs['Color'], c, srgb(C['stain']))
    # Flat, with nothing to shade: its colour as it is, so it renders in a few samples.
    em = t.nodes.new('ShaderNodeEmission')
    L_(c, em.inputs['Color'])
    out = next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL')
    L_(em.outputs['Emission'], out.inputs['Surface'])
    return m

def plane(name, size, material):
    bpy.ops.mesh.primitive_plane_add(size=size, location=(size / 2, size / 2, 0))
    o = bpy.context.object
    o.name = name
    o.data.materials.append(material)
    return o

# --- Paving: each block a bevelled box, in stretcher bond, the tile repeating exactly. ---
P = L['PAVING']
def paving(x0):
    bw, bh, gap, h = P['block'][0], P['block'][1], P['joint'], P['height']
    cols, rows = P['cols'], P['rows']
    size = cols * bw
    assert abs(rows * bh - size) < 1e-6, 'the paving tile must be square'
    joint = bpy.data.materials.new('joint')
    joint.use_nodes = True
    jb = next(n for n in joint.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    jb.inputs['Base Color'].default_value = srgb(P['joint_colour'])
    jb.inputs['Roughness'].default_value = 1.0
    bed = plane('paving bed', size, joint)
    bed.location.x += x0
    mats = []
    for name, hex_, share in P['colours']:
        m = bpy.data.materials.new('paver_' + name)
        m.use_nodes = True
        t = m.node_tree
        b = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
        b.inputs['Roughness'].default_value = 0.9
        # Each block's grain: concrete, a little speckled.
        co = t.nodes.new('ShaderNodeTexCoord')
        nz = node(t, 'ShaderNodeTexNoise', Scale=90.0, Detail=3.0)
        t.links.new(co.outputs['Object'], nz.inputs['Vector'])
        c = srgb(hex_)
        r = ramp(t, [(0.3, tuple(v * 0.88 for v in c[:3]) + (1,)), (0.7, tuple(min(1, v * 1.08) for v in c[:3]) + (1,))])
        t.links.new(nz.outputs['Fac'], r.inputs['Fac'])
        t.links.new(r.outputs['Color'], b.inputs['Base Color'])
        mats.append((m, share))
    def choose():
        u = random.random()
        for m, share in mats:
            u -= share
            if u <= 0:
                return m
        return mats[0][0]
    blocks = []
    for row in range(rows):
        shift = (bw / 2) if row % 2 else 0.0
        for col in range(cols):
            x = col * bw + shift
            m = choose()
            # A block over the tile's edge is laid twice, a piece at each side, in one colour.
            pieces = [(x, min(x + bw, size), True, x + bw <= size)]
            if x + bw > size:
                pieces.append((0.0, x + bw - size, False, True))
            # Half a joint at each of the block's true ends; none where the tile's edge cuts it.
            for a, b, start, end in pieces:
                bpy.ops.mesh.primitive_cube_add(size=1)
                o = bpy.context.object
                left = gap / 2 if start else 0.0
                right = gap / 2 if end else 0.0
                o.scale = (b - a - left - right, bh - gap, h)
                o.location = (x0 + (a + left + b - right) / 2, row * bh + bh / 2, h / 2)
                bpy.ops.object.transform_apply(scale=True)
                bev = o.modifiers.new('bevel', 'BEVEL')
                bev.width = P['bevel']
                bev.segments = 3
                o.data.materials.append(m)
                # A worn block sits a hair lower, its edges catching less light.
                o.location.z -= random.random() * P['settle']
                blocks.append(o)
    return size

# --- Render setup: straight down, orthographic, the sky alone. ---
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = L['SAMPLES']
scene.cycles.use_denoising = True
scene.render.film_transparent = False
scene.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
bg.inputs['Color'].default_value = (1, 1, 1, 1)
bg.inputs['Strength'].default_value = L['SKY']
# The GPU where there is one.
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('METAL', 'OPTIX', 'CUDA', 'HIP'):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = True
                scene.cycles.device = 'GPU'
                break
        except TypeError:
            continue
except KeyError:
    pass
cam_data = bpy.data.cameras.new('cam')
cam_data.type = 'ORTHO'
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
scene.camera = cam

def render(name, x0, size, px, samples):
    cam_data.ortho_scale = size
    cam.location = (x0 + size / 2, size / 2, 5)
    cam.rotation_euler = (0, 0, 0)
    scene.render.resolution_x = scene.render.resolution_y = px
    scene.render.image_settings.file_format = 'PNG'
    scene.cycles.samples = samples
    scene.render.filepath = os.path.join(OUT, name + '.png')
    bpy.ops.render.render(write_still=True)
    shutil.copyfile(scene.render.filepath, os.path.join(SIM, name + '.png'))

plane('concrete', C['size'], concrete_material())
render('concrete', 0.0, C['size'], C['px'], 4)
x0 = C['size'] + 1.0
size = paving(x0)
render('paving', x0, size, P['px'], L['SAMPLES'])
json.dump({
    '_': 'Our own road surfaces (pnpm bake:roads): each tile straight down, lit by the sky alone; size is the metres a tile covers. The concrete is mirrored as it repeats (its slab joints the sim draws itself), the paving repeats as it is.',
    'concrete': {'size': C['size']},
    'paving': {'size': size},
}, open(os.path.join(SIM, 'surfaces.json'), 'w'), indent=2)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'kit.blend'))
print('ROADS', C['size'], size)
