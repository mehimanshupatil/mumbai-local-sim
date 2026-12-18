# Attribution

Everything in this repo that came from somewhere else, and what its licence
asks of anyone who uses it. The README lists the same sources in one line each;
this is the long form, kept because some of these licences have obligations
that a one-liner cannot discharge.

## Data

| What | Source | Licence |
| --- | --- | --- |
| Track geometry, stations, yards; surroundings within 1 km of the line (tracks, platforms, bridges, water, green areas, roads, buildings — `public/context/`) | [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | ODbL |
| Terrain heightfield | [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (terrarium) | Public domain / per-source, see registry |
| Timetable | Western Railway Public Time Tables, PTT 79, W.E.F. 01.09.2026 | Published by Indian Railways; used as factual schedule data |
| Fonts | Noto Sans, Noto Sans Devanagari | [OFL](../public/fonts/OFL.txt) |

## Ambient Beds

`public/audio/beds/` holds the ambience the sim plays under everything else.
Every clip is a **CC-BY 4.0** field recording from [Freesound](https://freesound.org/),
and most were recorded in India — the Bed is the one place where a real
recording of the actual country beats anything synthetic.

Each is used as a one-minute excerpt, loudness-matched and re-encoded to AAC,
and five of them have horns or bicycle bells turned down
(`scripts/fetch-beds.sh`). CC-BY 4.0 permits that, and asks for credit and an
indication of changes in return; this table is both.

| File | Recording | Author | Source |
| --- | --- | --- | --- |
| `dawn-birds.m4a` | Sweet Bird Morning Ambience | tanweraman | [770080](https://freesound.org/people/tanweraman/sounds/770080/) |
| `dawn-suburb.m4a` | Ambient_Padmanabhanagar_Morning | Bheemasena | [430998](https://freesound.org/people/Bheemasena/sounds/430998/) |
| `day-street.m4a` | BR_056_India_Street | kevp888 | [578755](https://freesound.org/people/kevp888/sounds/578755/) |
| `day-traffic.m4a` | Chennai (India) Traffic Ambience 01 | Nielsvdb | [465712](https://freesound.org/people/Nielsvdb/sounds/465712/) |
| `dusk-garden.m4a` | MVI_6965_IN_MahabodhiGarden | kevp888 | [466262](https://freesound.org/people/kevp888/sounds/466262/) |
| `dusk-turning.m4a` | Birds to Crickets | deadmanswill | [568216](https://freesound.org/people/deadmanswill/sounds/568216/) |
| `night-crickets.m4a` | Night Crickets on a Quiet Road – Goa Ambience | Rico_Casazza | [803557](https://freesound.org/people/Rico_Casazza/sounds/803557/) |
| `night-alley.m4a` | Night Crickets in Alleyway – Nature Ambience | Rico_Casazza | [803556](https://freesound.org/people/Rico_Casazza/sounds/803556/) |
| `crowd-kharghar.m4a` | Ambience near Kharghar station Mumbai | sankalp | [181118](https://freesound.org/people/sankalp/sounds/181118/) |
| `crowd-kanpur.m4a` | Kanpur railway station | sankalp | [180428](https://freesound.org/people/sankalp/sounds/180428/) |
| `traffic-jam.m4a` | BR_002_India_TrafficJam | kevp888 | [578743](https://freesound.org/people/kevp888/sounds/578743/) |

All eleven: **CC BY 4.0**, <https://creativecommons.org/licenses/by/4.0/>.
Changes made: trimmed to a one-minute excerpt; in `day-street`,
`dawn-suburb`, `traffic-jam`, `crowd-kharghar` and `day-traffic` only, car and
motorcycle horns attenuated by notching their own harmonic partials
(`scripts/dehonk-beds.py`, −20 dB on up to six partials, nothing between them
touched); in `day-street`, `dawn-suburb`, `traffic-jam` and `day-traffic`,
bicycle bells attenuated the same way, −20 dB on each struck partial between
2.5 and 10 kHz; loudness-normalised to −23 LUFS; two-second fades added at both
ends; re-encoded to 128 kbps AAC.

The de-honk is the one change that alters what the recording says rather than
how loud or long it is, so it is worth being plain about: these are real
Indian streets with the horns and bells turned down, not quiet streets. A horn sounded
in `day-street` sixty times a minute, which is faithful to the pavement and
unbearable under a sim that runs for an hour.

## Speech

`public/audio/speech/` holds the Phrase Bank — every fragment the PA can say,
synthesised offline with [Piper](https://github.com/OHF-Voice/piper1-gpl)
(`scripts/bake-announcements.py`). It is synthetic rather than recorded, and
has no Hindi, for reasons worth reading before changing either:
[ADR 0002](adr/0002-announcements-are-baked-synthetic-speech.md).

| Sprite | Voice | Trained on | Licence |
| --- | --- | --- | --- |
| `mr.m4a` | `mr_IN-google-medium` | [OpenSLR-64](https://openslr.org/64/) | **CC BY-SA 4.0** |
| `en.m4a` | `en_GB-cori-high` | [LibriVox](https://librivox.org) recordings | Public domain |

**The Marathi sprite is CC BY-SA 4.0**, inherited from its voice's training
data. That obligation attaches to the generated audio, not to this repo's
source code: anyone redistributing `mr.m4a` or audio derived from it owes
attribution to OpenSLR-64 and must share alike. The English sprite carries no
such condition, its training data being public domain.

Piper itself is GPL-3.0, but it is a build-time tool like any compiler — it is
not shipped, and it does not reach into the output.

## Rake models

The Rake (a 12-car WR EMU and its per-coach shadow) was modelled by a friend
of the project, who supplied it as three.js scene files for use here. He
asked not to be named, and he sells the originals, so they are not in this
repo: `pnpm bake:rake` (#44) reads them from the maintainer's machine and
ships only a derived version, `public/models/rake.glb`. The bake names the
parts, converts the axes, adds normals, rebuilds the shadow as one quad per
coach on the rail plane, repaints each part in a palette of its own and
simplifies it to half its triangles. Those are changes to the supplied
files, recorded here.

| Files | Author | Licence |
| --- | --- | --- |
| `public/models/rake.glb` (derived) | a friend of the project, not named at his request | used here with his permission; the originals are his and are not redistributed |
