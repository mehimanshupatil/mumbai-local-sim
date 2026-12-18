# The Rake is an authored model, baked to GLB

ADR 0003 chose to generate the Rake from committed constants plus a baked mask
atlas, and rejected authored models because the repo had no modelling tooling
and no licence trail for one. Both reasons have gone: a friend of the project
supplies the Rake, and the stations, platforms and props after it, as three.js
scene files, at real scale (ADR 0005), and is willing to be credited. We
decided the Rake is **that authored model**, baked by `pnpm bake:rake` into
`public/models/rake.glb`.

The originals stay byte-for-byte as supplied. Everything the
sim needs that they lack (names, a local frame per part, Y-up, normals, a
shadow that is drawn and sits on the rails) is done by the bake, never by
editing the originals, so a new version from the author drops in over the old
one and re-bakes.

**Amended 2026-12-18:** the author sells his originals, and asked that what
the sim ships not stand in for them; he asked not to be named. So the
originals left the repo (now `data/rake-source/` on the maintainer's machine,
git-ignored, like the station scenes, and scrubbed from the history), and
the bake ships a derived, lower-detail version: each body part repainted in a
16-colour palette of its own and simplified to half its triangles
(`scripts/lib/derive.ts`). The station bake does the same.

## Considered options

**Load the supplied JSON at runtime.** Rejected: 8.5 MB of text, unnamed
parts placed along a curve in someone else's world, Z-up, no normals. Every
fix would run in every browser on every load.

**Keep ADR 0003's generated Rake beside the authored one** (as a far LOD, or
for AC and Express). Rejected: two train visuals is two things to keep in step
with every pose rule; AC and Express use the same model until their own arrive.

**Hand-edit the models into shape.** Rejected for the same reason the
originals are kept: the author's next version would undo it.

## Consequences

The GLB is a binary in the tree (~2.7 MB), checked by `--check` and a test
against a fresh bake, as the mask atlas was.

What the generated Rake had and the authored one does not yet: lit windows
after dark, tail lamps and the destination board as separate lamps (#47), and
riders in the doorways. Livery colour per Service Type goes: the model carries
its own colours.

Credit is owed: `docs/attribution.md` holds the entry, with the author's name
and terms still to confirm before anything ships with the model.

Supersedes ADR 0003. Superseded by ADR 0006.
