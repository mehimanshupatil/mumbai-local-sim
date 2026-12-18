# mumbai-local-sim

3D simulation of the Mumbai local (Western Route v1), React + react-three-fiber + TypeScript strict + pnpm. Spec is GitHub issue #1; work is ticketed in issues #2–12, one commit per ticket on main with `Closes #N`.

## Vocabulary

`CONTEXT.md` pins the terms; the short version, because one word used to do
three jobs here: a **Route** is a whole corridor arriving as one baked dataset
(Western, Central, Harbour). A **Line** is what a Service is booked on — Slow /
Fast / Through by Up / Down, real WR usage, `LINE_*` in `src/sim/types.ts`. A
**Track** is one physical pair of rails, counted per Section and drawn as one
polyline; `trackForLine` (`src/sim/lines.ts`) says which Track a Line runs on
where a Section has fewer Tracks than Lines. "lane" is not a word here.

## Architecture (spec-mandated seams)

- `src/sim/` — pure simulation core: `(network, services, simTime) → TrainState[]`. **No React or three.js imports here, ever.** Deterministic: same inputs, same output.
- `src/data/` — baked network JSON (`western.json`) + line-agnostic types. True-scale WGS84/chainage data, and the scene draws it at the same real-life scale: every size in `src/scene/` is real metres, with trains kept visible from afar by screen-space markers (`rake-markers.ts`), not by drawing them bigger (ADR 0005).
- `src/scene/` — rendering layer; consumes sim output. The train visual is swappable: it is the authored model `public/models/rake.glb` (baked by `pnpm bake:rake`, ADR 0004), and `Fleet.tsx` only loads, instances and poses its parts.
- Future Routes (Central, Harbour, Metro) must arrive as new baked datasets, not new code paths.

## Testing (two seams only)

- Sim core: unit tests on `trainStates` output — tests read like operations facts (headways, dwell ~30 s, stop sequences, deterministic replay).
- Baked data: invariant tests over the committed JSON (`src/data/western.test.ts`).
- Rendering has **no component tests by design** — verify visually: `pnpm dev`, then in the browser console use `window.simClock` (`.t` = seconds since midnight IST, `.speed = 0` to freeze) and `window.setFocus` (DEV only — `{mode: 'station', stationId}` / `{mode: 'follow', trainId}` / `{mode: 'free'}`) to park trains and cameras for screenshots. `window.setCamera({position, target})` (DEV, free mode only) parks the camera at an exact pose, so a bug reported at one can be reproduced at that one; `window.cameraPose()` reads back where it actually ended up, since MapControls has the last word (its `maxPolarAngle` will lift a camera aimed at a distant low target). `window.labelBoxes()` returns every visible Station board's screen box, for checking overlap by arithmetic rather than by eye. If the chrome-devtools MCP is unavailable, a one-off Playwright script against the cached Chromium at `~/Library/Caches/ms-playwright/` (find the actual binary path — it moves between `chrome-mac`/`chrome-mac-arm64` and product names across versions) works as a drop-in substitute for navigate/screenshot/console-error checks.

## Commands

- `pnpm test` / `pnpm build` (tsc -b + vite) / `pnpm dev`
- `pnpm bake` — re-bake network JSON from OSM Overpass. Responses cached in `scripts/.cache/` (gitignored); `--refresh` refetches. Bake validates station order, chainage monotonicity, and per-section track counts against known reality and fails loudly on drift.
- `pnpm bake:announcements` — re-bake the Phrase Bank (`public/audio/speech/*.m4a` + `src/data/phrase-bank.json`) with Piper TTS. Needs `pip install -r scripts/requirements-announcements.txt` and `ffmpeg`; voices download themselves into `scripts/.cache/`. Deterministic — noise scales pinned to zero, so a re-bake is byte-identical. Marathi and English only, and that is a licensing fact, not an oversight: see `docs/adr/0002-announcements-are-baked-synthetic-speech.md`.
- `pnpm bake:context` — bake the railway's surroundings from OSM: everything within 1 km of the corridor, each physical track, platforms, bridges, water and coastline, green areas, roads and buildings, as one geobuf file per layer in `public/context/` (GeoJSON in WGS84, decoded by `decodeContext` in `src/data/context.ts`) plus `meta.json`. Fetched in 15 km slices so the public Overpass servers don't time out; responses cached in `scripts/.cache/context-*` like `pnpm bake` (`--refresh` refetches). Deterministic: only whitelisted tags, features sorted by OSM id, so `--check` asserts the committed files match a fresh bake. It needs the cache, so it is not part of `pnpm test`; `src/data/context.test.ts` pins the invariants instead (track under the whole corridor, a platform at every Station, the five river crossings). The Overpass fetch helper both bakes share is `scripts/lib/overpass.ts`.
- `pnpm bake:rake [--source <dir>]` — bake the authored Rake (three.js scene JSON as supplied, in `data/rake-source/` on the maintainer's machine: git-ignored, never committed, because its author sells the originals) into `public/models/rake.glb` with `@gltf-transform/core`: one named mesh per part (`cab_front`, `coach`, `cab_rear`, `pantograph`, `light_glow`, `coach_shadow`), each in its own frame, Y-up, nose along +Z, rail level at y 0, normals computed; the coach pitch rides in the scene's extras. What ships is derived, never the supplied model: every body part is repainted in a 16-colour palette of its own and simplified to half its triangles (`scripts/lib/derive.ts`). Fixes to the supplied models belong in the bake, never in the originals, so a new version from the author drops in and re-bakes. Deterministic: `--check`, and `src/scene/rake-model.test.ts` compares the committed GLB with a fresh bake where the originals are present, and pins that it is derived. See ADR 0004.
- `pnpm bake:coach` — bake our own coach, modelled from measurements and the maintainer's reference clips (the clips and photos stay in git-ignored `data/photo-reference/`; nothing from them ships). Two stages: `scripts/coach/textures.mjs` draws the texture layers as SVG in metres (livery mask, dirt and detail, door-panel masks, one sign layer per door style) and renders them with Chromium via `playwright-core` (Devanagari shaped with macOS's Kohinoor Devanagari); then Blender (`BLENDER=`, default the macOS app) runs `scripts/coach/coach.py` + `interior.py` + `roof.py` + `underframe.py` (+ `pantograph.py` on a motor coach, `cab.py` on a cab coach), once per Coach type (`pnpm bake:coach [A B C]`; A trailer, B motor coach, C cab coach, which `layout.json`'s `TYPES` derive from the one body). Changing it: the `coach-model` skill: body section extruded and hollowed, doors and windows cut through, saloon fitted out, AO baked, livery as a node material whose colours and per-door styles (`Door k style`, 0–8) are plain inputs. All measurements live in `scripts/coach/layout.json`. Everything it writes is committed under `assets/coach/<type>/` so the raw pieces can be reused: `textures/*.svg|png` (atlas: right side, left side, roof — each side drawn as seen from that side), `ao.png`, `coach.blend` (relative texture paths; open it to look around), `coach.glb` (not yet used by the sim), `preview.png`. Optional parts are their own objects for the sim to show or hide per coach: `ads` (made-up posters, material `ads`, layout in `textures/ads.json`), `display_left`/`display_right` (images swapped per service), `cab_door`. Not part of `pnpm test`.
- `./scripts/fetch-beds.sh` — re-fetch the ambient Beds from Freesound, take the horns and bicycle bells down and re-encode them (needs `curl`, `ffmpeg` and `pip install -r scripts/requirements-beds.txt`; outputs in `public/audio/beds/` are committed, so a clone needs none of it). Deterministic — a re-bake is byte-identical. The de-honk (`scripts/dehonk-beds.py`) notches horns at their own harmonic partials rather than ducking the band they sit in, because a band duck trades the blast for a dip: measured, it reached −5 dB and left the street pumping, where the notch reaches −7.6 dB with the bed's own level unchanged. It is opt-in per clip (a field in the script's table) because it cannot tell a horn from a voice pitched below its band — on `dusk-garden` it was notching the chanting. `--bells` does the same to bicycle bells (several inharmonic 2.5–10 kHz partials struck at once), opt-in on the four street clips for the same reason. Every clip must be credited in `docs/attribution.md` — that file is the CC-BY obligation, the script is only how the bytes arrived, and the de-honk is a change the licence asks be declared.
- `pnpm bake:realtimetable` — re-bake `src/data/western-real-timetable.json` from official WR Public Time Tables. Two-stage pipeline: `pip install -r scripts/requirements-timetable.txt && python3 scripts/extract-timetable-pdfs.py` globs every PDF in `data/timetable/` and does position-based grid extraction (direction/AC-ness read from each PDF's own header text, not its filename), writing `scripts/.cache/timetable-raw.json`; then `pnpm bake:realtimetable` (TS) maps station names to network ids, repairs known extraction noise, splits round-trip diagrams, classifies each service, and validates before committing. Re-run both whenever WR publishes a new PTT — just drop the new PDF(s) into `data/timetable/`, any filename.

## Quirks

- pnpm 11: build-script approvals live in `pnpm-workspace.yaml` (`allowBuilds`), not package.json.
- Track counts genuinely differ per section (4 / 5–6 / 4 / 2 along the corridor); two 4-Track gaps inside Mumbai Central–Borivali are real (the Harbour Route is a separate excluded service; a 6th Track is under construction) and are pinned by tests — don't "fix" them.
- Real WR fast trains run several distinct calling patterns, not the one idealized skip-list the v1 spec assumed (confirmed baking `western-real-timetable.json`: only ~37% of real fast services match that exact pattern south of Borivali). What holds universally is that every major interchange stays served — see `src/data/western-real-timetable.test.ts`.

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues in `mehimanshupatil/mumbai-local-sim`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
