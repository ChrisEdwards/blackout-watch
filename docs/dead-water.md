# Mission 02 · DEAD WATER — design and build log

> **Working doc. If you are picking this up after a context compaction, read this first**, then "Status" at the bottom.
> Keep Status current: tick things off as they are verified, not as they are written.

## The brief
A second mission in a different setting, more ambitious than the first and just as carefully detailed. Mission 01 must play
exactly as before. Recording voices costs credits: ask first.

## Premise
The Karasu Basin (fictional): an inland sea drained when its rivers were diverted. A fishing fleet and one freighter, the
MV *Meridian Star*, lie stranded on the salt. The data Wraith pulled in Mission 01 points here: the mercenaries run their
network from the freighter's bridge. A sandstorm is an hour out. It grounds their aircraft and hides ours.

**Signature idea:** the storm wall is on the horizon from the first second and really does arrive. Golden hour →
the wall swallows the sun → 25 m of amber dark → you find your way back by the harbour lighthouse, dead for forty years,
that Saber gets turning again.

## Coordinates (x east, z south, north is -z; playable ±200)
| Place | Where | Notes |
|---|---|---|
| Lighthouse, insertion | (64, 166), bluff y≈15 | overlook of the whole seabed, looking north |
| Quay wall and harbour | bluff edge z≈128, x -60..100 | portal crane (-14,146), bollards, slipway down at x≈34 |
| Shipping channel | (30,112) → (14,60) → (8,10) → (11,-40) → through the break | 3 m deep trench, tilted buoys, covered route |
| Trawler line (west) | around (-72, 62) | wrecks to fight through |
| Dunes and radar site (east) | radar (112, 0) | optional objective |
| Freighter, stern half | x -58..4, z -79..-61 (centre z=-70), axis-aligned | the whole interior is here |
| Freighter, bow half | centre ≈(40,-66), yawed, pitched, listing | scenery and collision only |
| LZ | hard salt pan under the quay (4, 104) | extraction, under the lighthouse beam |

Ship heights: hold/engine-room floor (tank top) y=1.0 · tween deck y=5 · main deck y=9 · B deck y=12.2 · bridge y=15.4 ·
wheelhouse roof y=18.4. Hull walls are 1 m thick (outer z -79/-61, inner -78/-62) so 1 m terrain cells can ramp up
against the outside without poking inside. Lee drift: a dune on the SOUTH side reaching main deck near x -10..2.

## Rooms along the ship (x from bow end to stern)
Break (x 4..18, open air, torn plates) → Hold 2 (x -15..4) → bulkhead doorway x=-15 → Hold 3 (x -34..-15, the server farm)
→ bulkhead doorway x=-34 → engine room (x -50..-34) → stairs y1→5→9 → A deck → B deck → bridge (x -56..-36).
Main deck hatches are open to the sky over both holds; stairs from the deck go down into Hold 3 (second way in, via the drift).
The outside ladder to the wing is caged and chained at its foot until the wing door is blown (hold, 11 s): one switch, `doors.wing.set`.

## Beats, intensity 0–5, what is new
| Phase | Beat | Int. | New |
|---|---|---|---|
| insertion | Lighthouse overlook; storm on the horizon | 0 | the vista |
| insertion | Cross the seabed: channel / trawlers / dunes | 2 | three approaches |
| insertion | OPTIONAL radar truck in the dunes | 3 | payoff: no technical at the LZ, heli arrives sooner |
| insertion | Break → Hold 2 → Hold 3 | 4 | vertical interior, sun shafts through rust holes |
| insertion | Engine room, stairwell | 2 | dark, tight |
| insertion | Bridge: plant the spike | 1 | you see the wall about to hit |
| hold | 60 s upload as the storm hits; attacks up the stairwell and over the deck/wing | 5 | two ways in |
| escape | They scuttle her: 75 s countdown, stairwell on fire, out on deck, down the drift | 4 | timed run |
| extract | Follow the buoys and the lighthouse beam home through the storm | 3 | navigation by light |
| lz / board | Green smoke, 20 s, technical with headlights in the dust, Shadow 2-1 | 5 → 0 | |

Checkpoints: hold, escape, extract. The storm's position is mission time driven, and always far enough out to reach the bridge.

## Architecture
- `src/levels/index.js` mission list; `src/levels/<id>/index.js` descriptor (world, weather, mission, briefing, strings).
  `src/game.js` is level-agnostic. `?level=drysea` picks a level; switching reloads the page.
- `src/levels/drysea/`: `layout.js` (coordinates), `terrain.js`, `ground.js` (terrain material), `recipes.js` (textures),
  `ship.js`, `harbour.js` (quay, lighthouse), `crane.js`, `steelwork.js` (struts, lattices, painted marks), `fleet.js` (trawlers, buoys, wreckage, containers), `hulks.js` (far ships), `radar.js`,
  `storm.js` (weather table, wall, sand, sun path), `mission.js`, `comms.js`, `briefing.js`, `playtest.json`.
- AI additions (`src/ai/ai.js`): `post: true` (holds position and peeks) and `path: [Vector3…]` (follows waypoints through
  the ship's decks, stopping to shoot). The straight-line AI can't use stairs otherwise.
- Playtest: `npm run -s playtest -- drysea …` (`.claude/skills/playtest/SKILL.md`).

## Status
- [x] Engine level-driven; Mission 01 in `src/levels/timberline/`; title mission select seen on screen; both boot normally
- [x] Playtest harness and skills (playtest, level-design, voice-dialogue, aaa-implement, storm-and-sand)
- [x] World: terrain, ship, harbour, fleet, radar, storm
- [x] All eight routes walked (there, back, off-centre, strafing)
- [x] Every phase and all four checkpoints scripted through; boarders reach the bridge
- [x] Mission 01 replayed by script after the shared changes; `npm run build`
- [x] Frame time at 1080p: 11-13 ms, against 22-25 ms for Mission 01
- [ ] A person plays it: difficulty, pacing, sound, feel
- [x] 40 voice lines recorded and checked by transcript
- [x] Realism pass: layered paint and rust, real timber, hull frames, ambient occlusion, lamps blocked by steel, rooms fitted out
