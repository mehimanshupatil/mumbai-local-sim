# The sim's copy of the coach: run last by coach.py, after coach.blend is saved, so
# nothing here touches the editable model. Every object carries the part it belongs
# to ('part', set by coach.py as each script runs); here each part becomes one mesh
# (one primitive per material), named after the part, so the sim gets a dozen nodes,
# not ~1,800, and shows or hides parts per coach:
#
#   shell       the body, doors, windows, gangways: always drawn near
#   interior    the saloon fit-out: only for coaches near the camera
#   roof        roof gear and the exhaust box
#   underframe  bogies, wheels, couplers, ladders
#   pantograph  motor coach only
#   cab         an end cab coach's nose and cab (C only, not C-plain)
#   cab_door    its door leaf
#   end_open_pos, end_open_neg, end_shut_pos, end_shut_neg   an AC coach's ends that can
#               face another, open through bellows or shut (drawn per coach by its neighbour)
#   ads         the poster panels (optional, per Rake)
#   display_left, display_right   destination displays (images swapped per Service)
#   far         everything outside in one light mesh, for coaches beyond ~150 m
#
# Images are left out of the model: the sim draws the livery from the texture layers
# itself (src/scene/coach-livery.ts), written beside it to public/models/coach-<TYPE>/:
# mask, doors, areas (the livery's masks, as drawn), signs (one tile per door style),
# ads, livery.json (where things are in the atlas), and shade.jpg, the detail layer times
# the baked AO at half size, which the livery, roof and grille materials all multiply by.
# The model is public/models/coach-<TYPE>.glb.
# The far version: the shell and roof whole, the underframe's big shapes only (squeezing
# springs, cables and brake gear into a budget shatters them into spikes), and the
# pantograph and cab thinned to a fixed share.
FAR_WHOLE = ('shell', 'roof', 'end_open_pos', 'end_open_neg')   # an AC coach far off: its ends as bellows
FAR_UNDERFRAME = ('wheel', 'axle', 'side_frame', 'solebar', 'equipment', 'transom', 'bolster', 'end_beam',
                  'traction_motor', 'gear_case', 'coupler')
FAR_UNDERFRAME_SKIP = ('wheel_hub', 'wheel_flange', 'axlebox_wing', 'equipment_latch', 'equipment_seam',
                       'equipment_louvre', 'equipment_hanger', 'side_frame_end')
FAR_ROOF_SKIP = ('rmpu_grille', 'rmpu_frame', 'rmpu_eye', 'rmpu_jbox')   # the AC unit far off: its body and block
# The shell's small parts far off: the bellows' folds, the junction box's ledge and the jumpers go.
FAR_SHELL_SKIP = ('gangway_fold', 'junction_ledge', 'jumper', 'end_conduit')
FAR_THINNED = {'pantograph': 1200, 'cab': 2500}   # triangles each may keep

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SIM_GLB = os.path.join(ROOT, 'public', 'models', f'coach-{TYPE}.glb')
SIM_TEX = os.path.join(ROOT, 'public', 'models', f'coach-{TYPE}')

import shutil, numpy as np
os.makedirs(SIM_TEX, exist_ok=True)
for name in ('mask.png', 'doors.png', 'areas.png', 'signs.png', 'ads.png', 'inside.png', 'tv.png', 'livery.json') + (('display-left.png', 'display-right.png') if CAB else ()):
    shutil.copyfile(os.path.join(OUT, 'textures', name), os.path.join(SIM_TEX, name))
def pixels(img):
    a = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32); img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)
shade = pixels(IMG['detail'])[:, :, :3] * pixels(ao_img)[:, :, :3]
shade = shade.reshape(shade.shape[0] // 2, 2, shade.shape[1] // 2, 2, 3).mean(axis=(1, 3))   # half size
out = bpy.data.images.new('shade', shade.shape[1], shade.shape[0])
out.pixels.foreach_set(np.concatenate([shade, np.ones(shade.shape[:2] + (1,), np.float32)], axis=2).ravel())
out.filepath_raw = os.path.join(SIM_TEX, 'shade.jpg'); out.file_format = 'JPEG'
scene.render.image_settings.quality = 85
out.save()

for name in ('ground', 'sun', 'cam'):               # the preview's stage, not the coach
    o = bpy.data.objects.get(name)
    if o: bpy.data.objects.remove(o)

def select(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

# Real meshes with their modifiers applied, none sharing data, so they can be joined.
meshes = [o for o in scene.objects if o.type in ('MESH', 'CURVE')]
select(meshes)
bpy.ops.object.make_single_user(object=True, obdata=True)
bpy.ops.object.convert(target='MESH')
meshes = [o for o in scene.objects if o.type == 'MESH']

def tris(o):
    o.data.calc_loop_triangles(); return len(o.data.loop_triangles)

def join(objs, name):
    select(objs)
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name; o.data.name = name
    return o

parts = {}
for o in meshes:
    parts.setdefault(o.get('part', 'shell'), []).append(o)

# The far version first, from copies of the outside parts.
def base(name): return name.split('.')[0]
def copy(objs):
    select(objs); bpy.ops.object.duplicate(); return list(bpy.context.selected_objects)
pieces = copy([o for p in FAR_WHOLE for o in parts.get(p, []) if not base(o.name).startswith(FAR_ROOF_SKIP + FAR_SHELL_SKIP)])
big = [o for o in parts.get('underframe', [])
       if base(o.name).startswith(FAR_UNDERFRAME) and not base(o.name).startswith(FAR_UNDERFRAME_SKIP)]
if big: pieces += copy(big)
# Windows read dark from afar: the grille panes, in one plain dark material.
panes = [o for o in parts.get('interior', []) if base(o.name) == 'winmesh']
if panes:
    dark = bpy.data.materials.new('far_window'); dark.use_nodes = True
    dark.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.02, 0.02, 0.022, 1)
    dark.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.6
    for o in copy(panes):
        o.data.materials.clear(); o.data.materials.append(dark); pieces.append(o)
for part, keep in FAR_THINNED.items():
    if not parts.get(part): continue
    thin = join(copy(parts[part]), f'far_{part}')
    if tris(thin) > keep:
        d = thin.modifiers.new('decimate', 'DECIMATE'); d.ratio = keep / tris(thin)
        select([thin]); bpy.ops.object.modifier_apply(modifier=d.name)
    pieces.append(thin)
far = join(pieces, 'far')
far['part'] = 'far'

for part, objs in parts.items():
    join(objs, part)

counts = {o.name: tris(o) for o in scene.objects if o.type == 'MESH'}
print('SIM_PARTS', json.dumps(counts, sort_keys=True))
os.makedirs(os.path.dirname(SIM_GLB), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=SIM_GLB, export_format='GLB', export_apply=True, export_cameras=True,
                          export_image_format='NONE', export_extras=False)
print('SIM_GLB', SIM_GLB)
# The cab's live controls: each one's pivot and axis in the model's frame (glTF: x, z, -y).
live_path = os.path.join(SIM_TEX, 'cab-live.json')
if globals().get('CAB_LIVE'):
    gl = lambda v: [round(v.x, 5), round(v.z, 5), round(-v.y, 5)]
    with open(live_path, 'w') as f:
        json.dump({k: {'pivot': gl(p), 'axis': gl(a)} for k, (p, a) in sorted(CAB_LIVE.items())}, f, indent=1)
        f.write('\n')
elif os.path.exists(live_path):
    os.remove(live_path)
