---
name: coach-model
description: Changing our own Blender coach (scripts/coach/, assets/coach/): its shape, livery, signs, roof, interior or a Coach type. Use before editing layout.json, textures.mjs or the Blender scripts, or when a coach render looks wrong.
---

# Changing the coach model

The coach is generated, never hand-edited: `pnpm bake:coach [A B C C-plain A-ac …]` rebuilds everything under `assets/coach/<type>/` from `scripts/coach/`, and the sim's copy `public/models/coach-<type>.glb`. A fix made in Blender's window is lost on the next bake; put it in the scripts. The one exception is a part (`assets/coach/parts/`, e.g. the AC roof unit): modelled in Blender and saved there, copied in by the scripts. Edit the part's `.blend` itself, then its size in `layout.json` (the bake checks the two agree), then bake.

## Steps

1. **Find the reference.** Every shape, position and colour comes from a reference photo or clip frame (git-ignored `data/photo-reference/`; frames extracted to the scratchpad). Measure against something of known size: the 1.4 m doorway, the 0.96 m window, the 20.7 m coach. Done when you can name the frame each number came from.
2. **Edit the right file** (see Where things live). Measurements go in `layout.json`, never as numbers buried in code.
3. **Bake only the type you changed**: `pnpm bake:coach B`. Done when it prints `TRIS`.
4. **Render the check views** and look at them beside the reference:
   `blender -b assets/coach/B/coach.blend -P scripts/coach/views.py -- <scratch dir> sides at:-7.6 close:-9.7:r` (`front` and `cab` for the cab coach, `bogie:<y>` for running gear)
   Both sides, always: the two sides are drawn separately, so a fix can land on one only. Done when every view matches the reference, on both sides.
5. **Bake every type** (`pnpm bake:coach`) before committing, since the scripts are shared, then `pnpm test` (`src/scene/coach-model.test.ts` pins the sim's copies). Commit the scripts, `assets/coach/` and `public/models/coach-*.glb` together.

## Where things live

- `layout.json`: the trailer's measurements at the top; `TYPES` overrides them per Coach type (B: doors, windows, equipment room, pantograph; C: its own length `L`, `CAB`, `NOSE`, and `SHIFT`, which moves the trailer's lettering with its doors; C-plain, a C inside the Rake, is C's layout with no cab, its crew door kept shut, not a `TYPES` entry of its own; every type: `EXHAUST`, `NUMBER`, `DOOR_STYLES`, which also sets each door's compartment kind in `interior.py`: 8 luggage and 2 divyangjan are short compartments, closed at their own doorway by a wall and a grille). `AC` lays the AC coach over any type (`A-ac`, `B-ac`, `C-ac`, `C-plain-ac`: a type's suffixes are read as parts, `plain` and `ac`): its own windows per type as `[centre, width]`, bands, stripe, closed doors (`DOOR`), roof units (`RMPU`) and gangway; no posters, no compartment panels.
- `textures.mjs`: everything painted (livery, lettering, signs, dirt, door outlines, roof ribs and dark plate), as SVG in metres. The atlas is right side, left side, roof; `view(m)` lays a side out as seen from that side, mirroring positions but never lettering.
- `coach.py`: body, cuts, doors, windows, underframe, UVs, the livery material. `interior.py`: the saloon. `roof.py`: every coach's roof fittings, plus `roof_z()` and `disc()`. `pantograph.py`: the motor coach only. `underframe.py`: solebars, equipment boxes, bogies, jumper cables, steps. `cab.py`: the cab coach's nose and front fittings (its own materials, coloured by face height, not the atlas). `assets/coach/parts/*.blend`: parts modelled by hand, after the photos (the AC roof unit, placed by `roof.py`; its far version keeps the body only, `FAR_ROOF_SKIP`). `sim_export.py`: the sim's copy, one mesh per part plus a light `far` version; each object's part is the script that built it (`tag()` in `coach.py`), so a new object lands in the right part by being built in the right script, and one the sim shows or hides on its own needs a name rule there.

## Gotchas

- A Blender material built from nodes reaches the sim only by name: the GLB carries a flat colour. The livery, `roof_textured`, `ads` and the saloon's procedural ones (`interior` lining, `window_mesh`, `bench_perforated`) are rebuilt in `src/scene/coach-livery.ts`; a new procedural material needs its three.js twin there, or it shows as the flat colour.
- A new sign or panel drawn per door style lands in the sim only if it sits inside that door's area (`areas` in `textures.mjs`): the sim draws signs from one tile per style, cut to the area.

- A boolean `cut()` gives the new faces the cutter's material (`dark`). Faces that should stay body colour must be set back to slot 0 afterwards (see the equipment door in `coach.py`).
- Build a part at the origin, then set its location and rotation: `box()` bakes its coordinates into the mesh, so rotating it afterwards swings it about the world origin.
- Id masks (`doors`, `areas`) are rendered with crisp edges and read with 'Closest'; an antialiased edge reads as another door's id and shows as a coloured line.
- Blender node names are capped at 63 characters.
- All Blender scripts share one namespace (`exec`): a later module-level name overwrites an earlier one. `ring` is reused, which is why the body's outer section is kept as `SECTION`.
- The equipment room and the cab are solid body (the hollow starts at `SALOON0`), so cuts there make recesses, not holes.
