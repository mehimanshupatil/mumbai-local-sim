# The sim is drawn at real-life scale

The network data was always true-scale, but everything drawn on it was not: the
scene enlarged it so a 124 km corridor read from a high camera — Track spacing
and the Rake's cross-section 5x, coach length 2x, a 26-unit contact wire,
620 m platforms, terrain 2.5x tall, overhead masts 400 m apart. We decided the
sim is drawn at **real-life scale**: every size in `src/scene/` is real metres,
and `config.ts` holds no exaggeration factor.

The reason is the authored assets. A friend is supplying the Rake, the
stations, platforms, overhead line, benches, stalls and people as three.js
models at real scale and true geographic position. Kept enlarged, every one of
them would have to be stretched by a different amount on each axis to sit on an
enlarged Track beside an enlarged platform; at real scale they drop in as
supplied.

## Considered options

**Keep the exaggeration and stretch the assets.** Rejected: the stretch is not
one factor (5x across, 2x along, 4.6x up), so a person, a bench and a coach
would each be distorted differently, and every new asset would need its own
fitting.

**Real scale for near views, the enlarged world for far ones.** Rejected: two
scales means two sets of geometry that must agree wherever they meet, which is
the class of bug (rake off its platform, eye inside its own roof) this repo
already spent tickets on.

## Consequences

From a few kilometres out a 3.66 m-wide Rake is under a pixel. Trains stay
visible as **screen-space markers** (`rake-markers.ts`): a dot of fixed pixel
size per Rake past `MARKER_FROM_M`, picked by screen distance, so it is still a
click target for follow mode.

Cameras, the station boards' hand-over distances and the LOD distances were
retuned to the smaller world. Terrain is drawn 1x, so the Sahyadri foothills
read as gentle relief rather than ridges.

Two things the uniform Track spacing cannot do at real scale, both left for the
Tracks drawn from OSM (#51): island platforms get only the gap between two
Tracks 5 m apart, a sliver, where real Tracks spread apart around them; and the
rails ride a 3.5 m embankment, the least that clears the decimated terrain mesh,
where real Mumbai Tracks sit near street level.

Supersedes the render-time exaggeration described in `CLAUDE.md` and
`config.ts`; ADR 0003's atlas is unaffected.
