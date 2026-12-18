# The Rake is our own coaches, put together from the Rake Plan

ADR 0004 drew every Rake as one authored model supplied by a friend of the
project, shipped as a derived copy because he sells his originals. We decided
the sim draws **our own coaches** instead (`pnpm bake:coach`, modelled in
Blender from measurements and reference clips), and puts each Rake together
from them at runtime, coach by coach, as the Rake Plan
(`src/data/western-rake-plan.json`) says a Western Rake stands.

A Coach is one of four models: A trailer, B motor coach, C cab coach, and
C-plain, a C with a plain end for the C coaches inside the Rake (only the two
end coaches have a driving cab). `src/scene/rake-coaches.ts` turns the plan
into a 12- or 15-coach Rake: which model, whether it stands turned round (the
Virar-end Unit), the style of each doorway, and where it stands. The Service
says how many coaches it has: the real timetable books 12 or 15
(`TrainState.cars`).

Each coach model carries its livery as layers, not as painted textures:
`src/scene/coach-livery.ts` paints it in the shader from masks, with each
coach's door styles per instance. So one material and one draw call per piece
serves every coach of a type, whatever its compartments.

Coaches are drawn in three tiers by distance (`src/scene/coach-fleet.ts`):
within 90 m the saloon too, within 450 m the whole outside, beyond that a
light version under 13k triangles; past 2.5 km the screen-space marker of
ADR 0005 joins it.

## Considered options

**One model per Rake, like ADR 0004's.** Rejected: a 12- and a 15-coach Rake,
and each Rake's own compartments, would each be a model to bake and ship.

**A texture per door style.** Rejected: nine full liveries per type, ~6 MB
each, where the masks and a tile per style are under 1 MB.

**Interiors on every coach.** Rejected: the saloon is 50–70k triangles a
coach, and 840 coaches run at peak; it is only seen through the windows from
close by.

## Consequences

`public/models/rake.glb`, `pnpm bake:rake`, its derivation (`scripts/lib/derive.ts`),
`rake-material.ts` and their test are removed; the friend's originals stay
off the repo, on the maintainer's machine.

What the old Rake had and ours does not yet: riders in the doorways. The
saloon is lit after dark (`saloonLight` in `coach-livery.ts`). Not there yet either: AC liveries, and ads that
change from Rake to Rake (every coach of a type carries the same posters; a
switch hides them all). The cab's destination displays are set per Service
(`coach-displays.ts`).

Supersedes ADR 0004.
