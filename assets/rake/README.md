# Authored Rake models: originals

The Rake models as supplied, byte for byte. Nothing in the app reads these
files directly: `pnpm bake:rake` (#44) will bake them into
`public/models/rake.glb`, and #45 swaps the Fleet over to that file. Until
then the generated Rake (ADR 0003) is still what the sim draws.

Credit and licence: see `docs/attribution.md`.

| File | What | Notes |
| --- | --- | --- |
| `local.json` | 12-car WR EMU rake: front cab with headlight glow, 10 coaches, rear cab, 3 pantographs | three.js `Object3D.toJSON` (format 4.7). Z-up, metres, true scale (3.66 m wide, 23.52 m car pitch, centre to centre). Cars are placed along a curve at world coordinates, not at the origin. Meshes are unnamed, have no normals, and carry their colours as vertex colours on `MeshBasicMaterial`. Index 0 is the front cab, 1 to 10 the coaches, 11 the rear cab; the pantographs hang off cars 2, 6 and 10. |
| `coach-shadow.json` | Blob shadow for one coach | A 4.37 × 23.04 m plane, `#111827` at 39% opacity, hard edges. Supplied on layer 1 only (a default camera never draws it), 0.15 m below the ground, at an arbitrary world position. The bake places one under every coach and fixes the layer and height. |

Keep these unchanged: fixes belong in the bake, so a new version from the
author can be dropped in over the old one and re-baked.
