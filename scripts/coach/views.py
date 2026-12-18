# Check renders of a baked coach, for comparing against the reference photos.
# Usage: blender -b assets/coach/<type>/coach.blend -P scripts/coach/views.py -- <out dir> [view ...]
#   sides           both sides square-on (orthographic), side-right.png and side-left.png
#   at:<y>          a three-quarter view from above, aimed at y metres along the coach
#   close:<y>:<s>   a close-up of side s (r or l) at y, at window height
#   front           three-quarter view of the -y end (a cab coach's cab), from low down
#   bogie:<y>       low three-quarter view of the running gear at y (a bogie centre)
#   in:<y>:<dir>    inside, standing at y in the aisle, looking along the coach (dir + or -)
#                   or at the right-hand bench (dir r)
#   cab             what the sim's cab view sees: through the cab coach's cab_camera
# y runs from -L/2 to +L/2 (the motor coach's equipment room is at the -y end).
import bpy, sys, math, os
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
out, views = args[0], args[1:] or ['sides']
sc = bpy.context.scene; cam = sc.camera
# The coach's own extent along y: the body, and a cab coach's nose.
ys = [(o.matrix_world @ Vector(c)).y for o in bpy.data.objects if o.name in ('body', 'cab_nose') for c in o.bound_box]
Y_MIN, Y_MAX = min(ys), max(ys)

def shoot(name, loc, target=None, rot=None, ortho=None, res=(1600, 600)):
    sc.render.resolution_x, sc.render.resolution_y = res
    cam.data.type = 'ORTHO' if ortho else 'PERSP'
    if ortho: cam.data.ortho_scale = ortho
    elif cam.data.lens != 16: cam.data.lens = 40
    cam.location = loc
    cam.rotation_euler = rot if rot else (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.join(out, name + '.png')
    bpy.ops.render.render(write_still=True)

for v in views:
    kind, *p = v.split(':')
    if kind == 'sides':
        shoot('side-right', (30, (Y_MIN + Y_MAX) / 2, 2.4), rot=(math.radians(90), 0, math.radians(90)), ortho=Y_MAX - Y_MIN + 2)
        shoot('side-left', (-30, (Y_MIN + Y_MAX) / 2, 2.4), rot=(math.radians(90), 0, math.radians(-90)), ortho=Y_MAX - Y_MIN + 2)
    elif kind == 'at':
        y = float(p[0])
        shoot(f'at{y:+.1f}', (3.2, y + 4.6, 6.4), (0, y - 0.6, 4.0), res=(1200, 700))
    elif kind == 'front':
        shoot('front', (3.4, Y_MIN - 6.0, 2.5), (0, Y_MIN + 0.3, 2.0), res=(1200, 900))
    elif kind == 'bogie':
        y = float(p[0])
        shoot(f'bogie{y:+.1f}', (3.6, y - 3.4, 1.0), (0.9, y, 0.6), res=(1400, 800))
    elif kind == 'in':
        y, d = float(p[0]), p[1]
        eye = (0.15, y, 1.05 + 1.6)
        tgt = (1.6, y + 0.2, 1.6) if d == 'r' else (0.0, y + (8 if d == '+' else -8), 2.2)
        cam.data.lens = 16
        shoot(f'in{y:+.1f}{d}', eye, tgt, res=(1600, 900))
    elif kind == 'cab':
        sc.camera = bpy.data.objects['cab_camera']
        sc.render.resolution_x, sc.render.resolution_y = 1600, 900
        sc.render.filepath = os.path.join(out, 'cab.png'); bpy.ops.render.render(write_still=True)
        sc.camera = cam
    elif kind == 'close':
        y, sx = float(p[0]), (1 if p[1] == 'r' else -1)
        shoot(f'close{y:+.1f}{p[1]}', (sx * 4.5, y - 2.3, 2.4), (sx * 1.8, y, 2.1), res=(1000, 800))
