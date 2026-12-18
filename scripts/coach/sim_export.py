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
#   ads         the poster panels (optional, per Rake)
#   display_left, display_right   destination displays (images swapped per Service)
#   far         everything outside in one light mesh, for coaches beyond ~150 m
#
# Images are left out: the sim draws the livery and the ads from the texture layers in
# assets/coach/<type>/ itself (the livery shader), so the model is geometry only.
# Written to public/models/coach-<TYPE>.glb.
FAR_TRIS = 6000            # the far version's budget, the shell kept whole within it
FAR_PARTS = ('shell', 'roof', 'underframe', 'pantograph', 'cab')

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SIM_GLB = os.path.join(ROOT, 'public', 'models', f'coach-{TYPE}.glb')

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
far_src = [o for p in FAR_PARTS for o in parts.get(p, [])]
select(far_src)
bpy.ops.object.duplicate()
copies = list(bpy.context.selected_objects)
shell_copies = [o for o in copies if o.get('part', 'shell') == 'shell']
rest = [o for o in copies if o not in shell_copies]
rest_obj = join(rest, 'far_rest') if rest else None
shell_obj = join(shell_copies, 'far')
if rest_obj:
    budget = max(FAR_TRIS - tris(shell_obj), 500)
    have = tris(rest_obj)
    if have > budget:
        d = rest_obj.modifiers.new('decimate', 'DECIMATE'); d.ratio = budget / have
        select([rest_obj]); bpy.ops.object.modifier_apply(modifier=d.name)
    join([shell_obj, rest_obj], 'far')
far = bpy.data.objects['far']
far['part'] = 'far'

for part, objs in parts.items():
    join(objs, part)

counts = {o.name: tris(o) for o in scene.objects if o.type == 'MESH'}
print('SIM_PARTS', json.dumps(counts, sort_keys=True))
os.makedirs(os.path.dirname(SIM_GLB), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=SIM_GLB, export_format='GLB', export_apply=True, export_cameras=True,
                          export_image_format='NONE', export_extras=False)
print('SIM_GLB', SIM_GLB)
