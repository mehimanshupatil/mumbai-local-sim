# Mumbai Local Sim

A 3D simulation of the Mumbai suburban railway, driven by the real Western
Railway timetable over real geography. This glossary fixes the vocabulary
shared by the simulation core, the baked datasets, and the rendering layer —
so that additional routes can arrive as data without the words shifting
underneath them.

## Language

### Geography

**Route**:
One suburban railway corridor that arrives as a single baked dataset — Western,
Central, Harbour.
_Avoid_: line (means something narrower here), network

**Corridor**:
The geographic alignment a Route follows on the ground, from its origin station
to its far terminus.
_Avoid_: alignment, path

**Section**:
A span of Corridor between two points along which the Track count does not
change.
_Avoid_: segment, stretch

**Chainage**:
Distance along a Route measured from its origin, where Churchgate is zero on
the Western Route.
_Avoid_: distance, mileage, offset

**Down**:
The direction of increasing Chainage — away from Churchgate.
_Avoid_: northbound, outbound

**Up**:
The direction of decreasing Chainage — toward Churchgate.
_Avoid_: southbound, inbound

### Track and Line

**Track**:
One physical pair of rails, counted per Section and drawn as a single polyline.
_Avoid_: line, rail, lane

**Line**:
The operational role a Track carries — Slow, Fast, or Through — paired with a
direction, as in "the Down Fast line". What a Service is booked to run on.
_Avoid_: lane, track (means something narrower here), path

**Turnout**:
Where a Track diverges or converges at a Section boundary.
_Avoid_: switch, points, junction

**Yard**:
An EMU car shed or holding siding off the running Lines, where a Rake stands
between Services.
_Avoid_: depot, shed, siding

### Stations

**Station**:
A stopping place on a Route, identified by a stable id and located at a
Chainage.

**Platform Face**:
The boarding edge alongside one Track at a Station. An island platform has two
Faces.
_Avoid_: platform (ambiguous — one platform may serve two Tracks)

**Halt**:
A Station where a given Service is scheduled to stop. Stations a Service passes
without stopping are skipped, not halted.
_Avoid_: stop, call

**Dwell**:
How long a Rake stands at a Halt. It is not bounded by doors: a Mumbai local
runs with its doorways open throughout, so a Dwell begins and ends with the
brakes, and there is no door Cue anywhere in the sim.
_Avoid_: wait, hold (means something different here)

**Turnback**:
A Station where a Service terminates short of its Route's far terminus, and the
Rake reverses direction.
_Avoid_: short-terminate, reversal

### Services

**Service**:
One scheduled run along a Route, from origin to terminus, with a fixed sequence
of Halts. The unit the timetable is made of.
_Avoid_: train, trip, run

**Rake**:
The physical train set that works a Service — the thing rendered on the Track.
_Avoid_: train, consist, formation

**Stock**:
The class of Rake — which generation of EMU it is. Distinct from Service Type:
two Slow Services are the same Service Type and may still be worked by
different Stock, and it shows.
_Avoid_: rolling stock (right in prose, too broad here), class, model, unit

**Unit**:
Three Coaches that always run together and share one number: an A (trailer), a
B (motor Coach, with the pantograph and an equipment room behind one closed
door) and a C (cab Coach). A 12-coach Rake is four Units, a 15-coach Rake five.
Only the two C Coaches at the Rake's ends have a driving cab; an inner C is the
same Coach with a plain end.
_Avoid_: set, block

**Coach**:
One vehicle of a Rake, numbered by its Unit and its letter (5183B). Its type is
the letter: A, B or C.
_Avoid_: car (except in "12-car"), bogie, carriage, compartment

**Compartment**:
A part of a Coach set aside for one kind of traveller (general, first class,
ladies, senior citizens, divyangjan, luggage), reached by its own doors and
divided from its neighbours by a grille, or by a solid wall for luggage.
_Avoid_: section, bay (a bay is the seating between two doorways)

**Rake Plan**:
Which Coach stands where in a Rake of a given length, and the Compartments each
holds, from the Churchgate end (`src/data/western-rake-plan.json`). Each Unit
runs C B A from Churchgate except the Virar-end one, which is turned round, so
the Rake has a cab at both ends and none inside it: each inner C, plain-ended,
couples to the trailer of the Unit before it.
_Avoid_: formation, consist, layout

**Livery**:
The painted scheme a Rake wears — body colour and bands. Decided by Service
Type and Stock together, never by the Line a Service runs on.
Our coach (ADR 0006) wears two: the non-AC Livery (cream body, purple band)
on Slow, Fast and Express Services, and the AC Livery (steel-grey body, deep
blue band, #57) on AC Services, chosen per coach in one material
(`src/scene/coach-livery.ts`). An AC Service also runs its own Stock: the
AC coach (`A-ac` … `C-plain-ac`), closed sliding doors, sealed windows and an
AC unit on the roof at each end. Express keeps the non-AC one until its own
stock is modelled.
_Avoid_: paint, colours, skin, texture

**Service Type**:
What kind of Service it is — Slow, Fast, AC, or Express — which decides the
Line it runs on and which Stations it Halts at.
_Avoid_: class, category

**Timetable**:
The built schedule the simulation runs, derived from the baked dataset. Both
real and synthetic sources produce the same shape.
_Avoid_: schedule, diagram

**Headway**:
The time separation between consecutive Services on the same Line.
_Avoid_: gap, spacing, interval

**Hold**:
Time added to a Service against its published schedule so that a minimum
Headway is preserved.
_Avoid_: delay (reserved for unscheduled lateness), wait

**Crowding**:
How full a Service is, as a function of the hour and its direction. A property
of the Service, not of the Rake working it — the same Rake is crushed Up at
08:00 and empty Down an hour later.
_Avoid_: load, occupancy, capacity, rush

**Rider**:
A person standing in a Rake's open doorway. The doorway is open by definition
(see Dwell), so Riders are what fills it.
_Avoid_: passenger (means anyone aboard), hanger, commuter

### Sound

**Cue**:
A single audio event the Timetable calls for, decided in the simulation core
from clock time alone.
_Avoid_: trigger, sfx, event

**Bed**:
The continuous ambient layer under everything, belonging to the hour and the
Route rather than to any place in it.
_Avoid_: ambience, background, loop

**Announcement**:
Speech heard on a Platform Face, naming a Service calling there.
_Avoid_: PA, broadcast, tannoy

**Callout**:
Speech heard inside a Rake, naming the Halt it is running toward.
_Avoid_: onboard announcement, in-train announcement

**Phrase Bank**:
The baked fragments — Station names, times, Service Types, connecting
words — that Announcements and Callouts are assembled from.
_Avoid_: voice pack, samples, clips
